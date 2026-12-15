/**
 * PropertyPro - Data Integrity Reconciliation
 *
 * The synchronization fixes in the models/services are forward-looking: they
 * keep data consistent on new writes. This one-off script repairs EXISTING
 * records that drifted while the old (dead-hook) logic was in place.
 *
 * It is idempotent and safe to run repeatedly. It only derives values from
 * source-of-truth data (active leases, line items, linked payments); it never
 * deletes anything.
 *
 * Usage:
 *   # Dry run (default) — reports what WOULD change, writes nothing:
 *   pnpm tsx src/scripts/reconcile-data-integrity.ts
 *
 *   # Apply the changes:
 *   RECONCILE_APPLY=1 pnpm tsx src/scripts/reconcile-data-integrity.ts
 *
 * Sections can be limited with
 *   RECONCILE_ONLY=leasenumbers,archiveleases,unitids,lifecycle,occupancy,invoices,orphans,tenants,payments,doublebill,rentinvoices,recurring
 * Recommended order for a first repair run: lease numbers, then unit ids.
 *
 * Note: the `doublebill` section only auto-fixes the SAFE case — cancelling an
 * unpaid ($0-collected) duplicate standalone payment and keeping the invoice.
 * Anything with money attached (PAID/PARTIAL) is reported, never auto-changed.
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";
import "@/models";
import { ensureLeaseIndexes } from "@/models/Lease";
import {
  LeaseStatus,
  InvoiceStatus,
  PaymentStatus,
  PaymentType,
  InvoiceType,
} from "@/types";
import { isTenantAccessRole } from "@/lib/model-access";
import { deriveTenantResidency } from "@/lib/tenants/identity-algorithms";
import {
  ensureLeaseNumberCounterAtLeast,
  formatLeaseNumber,
  getLeaseNumberCounter,
  leaseNumberYear,
  parseLeaseNumber,
  reserveLeaseNumberRange,
} from "@/lib/leases/lease-number";

const APPLY = process.env.RECONCILE_APPLY === "1";
const ONLY = (process.env.RECONCILE_ONLY || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const EXPLICIT_UNIT_MAP = new Map<string, string>(
  Object.entries(
    process.env.RECONCILE_UNIT_MAP
      ? (JSON.parse(process.env.RECONCILE_UNIT_MAP) as Record<string, string>)
      : {}
  )
);
if (
  APPLY &&
  EXPLICIT_UNIT_MAP.size > 0 &&
  process.env.RECONCILE_CONFIRM_UNIT_MAP !== "1"
) {
  throw new Error(
    "Explicit unit mapping requires RECONCILE_CONFIRM_UNIT_MAP=1"
  );
}

const shouldRun = (section: string) =>
  ONLY.length === 0 || ONLY.includes(section);

const round2 = (n: number) => Math.round(n * 100) / 100;

function log(section: string, message: string) {
  console.log(`[${section}] ${message}`);
}

// ---------------------------------------------------------------------------
// Lease-number backfill: preserve valid unique numbers, repair invalid or
// duplicate values, and assign every legacy lease an immutable LSE-YYYY-NNNNNN
// identifier. Raw collection writes intentionally include soft-deleted leases.
// ---------------------------------------------------------------------------
async function reconcileLeaseNumbers() {
  const leases = mongoose.connection.collection<{
    _id: mongoose.Types.ObjectId;
    leaseNumber?: unknown;
    createdAt?: Date;
  }>("leases");
  const rows = await leases
    .find({}, { projection: { _id: 1, leaseNumber: 1, createdAt: 1 } })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();

  const seen = new Set<string>();
  const maxExistingByYear = new Map<number, number>();
  const candidates: typeof rows = [];
  let duplicates = 0;
  let invalid = 0;

  for (const row of rows) {
    const parsed = parseLeaseNumber(row.leaseNumber);
    const normalized =
      typeof row.leaseNumber === "string"
        ? row.leaseNumber.trim().toUpperCase()
        : "";

    if (parsed && !seen.has(normalized)) {
      seen.add(normalized);
      maxExistingByYear.set(
        parsed.year,
        Math.max(maxExistingByYear.get(parsed.year) ?? 0, parsed.sequence)
      );
      continue;
    }

    if (parsed) duplicates += 1;
    else if (row.leaseNumber != null && row.leaseNumber !== "") invalid += 1;
    candidates.push(row);
  }

  const grouped = new Map<number, typeof rows>();
  for (const row of candidates) {
    const year = leaseNumberYear(row.createdAt ?? new Date());
    const group = grouped.get(year) ?? [];
    group.push(row);
    grouped.set(year, group);
  }

  let planned = 0;
  let changed = 0;
  for (const [year, group] of [...grouped.entries()].sort(
    ([left], [right]) => left - right
  )) {
    const existingMax = maxExistingByYear.get(year) ?? 0;
    const counter = await getLeaseNumberCounter(year);
    let start = Math.max(existingMax, counter) + 1;

    if (APPLY) {
      await ensureLeaseNumberCounterAtLeast(year, existingMax);
      start = (await reserveLeaseNumberRange(year, group.length)).start;
    }

    const operations = group.map((row, index) => {
      const leaseNumber = formatLeaseNumber(year, start + index);
      log(
        "leasenumbers",
        `lease ${row._id}: ${String(row.leaseNumber ?? "missing")} -> ${leaseNumber}`
      );
      const currentValueFilter =
        typeof row.leaseNumber === "string" && row.leaseNumber.length > 0
          ? { leaseNumber: row.leaseNumber }
          : {
              $or: [
                { leaseNumber: { $exists: false } },
                { leaseNumber: null },
                { leaseNumber: "" },
              ],
            };
      return {
        updateOne: {
          filter: { _id: row._id, ...currentValueFilter },
          update: { $set: { leaseNumber } },
        },
      };
    });

    planned += operations.length;
    if (APPLY && operations.length > 0) {
      const result = await leases.bulkWrite(operations, { ordered: false });
      changed += result.modifiedCount;
    }
  }

  if (APPLY) {
    await leases.createIndex(
      { leaseNumber: 1 },
      {
        unique: true,
        name: "unique_lease_number",
        partialFilterExpression: { leaseNumber: { $type: "string" } },
      }
    );
  }

  log(
    "leasenumbers",
    `${rows.length} lease(s) checked; ${planned} ${
      APPLY ? "planned, " + changed + " updated" : "would be numbered"
    }; ${duplicates} duplicate and ${invalid} invalid existing number(s)`
  );
}

// ---------------------------------------------------------------------------
// Non-draft leases are legal/financial history and must be archived, never
// soft-deleted. Restore legacy deleted records into the archived scope so
// linked invoices, payments, and deposits keep an auditable parent while the
// normal lease list remains unchanged.
// ---------------------------------------------------------------------------
async function reconcileDeletedLeaseHistory() {
  const Lease = mongoose.model("Lease");
  const rows = await Lease.collection
    .find({
      deletedAt: { $ne: null },
      status: { $ne: LeaseStatus.DRAFT },
    })
    .toArray();

  if (rows.length === 0) {
    log("archiveleases", "no non-draft soft-deleted leases found");
    return;
  }
  for (const lease of rows) {
    log(
      "archiveleases",
      `lease ${lease._id} (${lease.status}): deleted -> archived`
    );
  }
  if (!APPLY) {
    log(
      "archiveleases",
      `${rows.length} historical lease(s) would be restored into the archive`
    );
    return;
  }

  const runId = new mongoose.Types.ObjectId().toString();
  await mongoose.connection.collection("reconciliation_snapshots").insertOne({
    _id: new mongoose.Types.ObjectId(),
    runId,
    section: "archiveleases",
    collection: Lease.collection.collectionName,
    createdAt: new Date(),
    documents: rows,
  });
  for (const lease of rows) {
    await Lease.collection.updateOne(
      { _id: lease._id, deletedAt: lease.deletedAt },
      {
        $set: {
          deletedAt: null,
          archivedAt: lease.archivedAt || lease.deletedAt,
          updatedAt: new Date(),
        },
      }
    );
  }
  log(
    "archiveleases",
    `${rows.length} historical lease(s) restored into archive; rollback snapshot ${runId}`
  );
}

// ---------------------------------------------------------------------------
// 1. Unit-id drift repair: re-point active leases whose unitId no longer exists
//    in the property's embedded units array (drift caused by an older property
//    edit that regenerated every unit._id and orphaned lease->unit references).
//
//    A lease stores only unitId (no unit number), so it is repaired using three
//    signals, safest first:
//      Pass A (authoritative): a unit whose currentLeaseId points back at the
//        drifted lease. That unit explicitly claims the lease, so the mapping is
//        certain even on a multi-unit property.
//      Pass B (strong): a mutual-unique rent match — the lease's rent equals
//        exactly one free unit's rent AND that rent is unique among the
//        remaining drifted leases. Matched both ways so two same-rent leases
//        never get assigned by a coin toss.
//      Pass C (fallback): if exactly one drifted lease and one free unit remain,
//        they must pair up. This covers every single-unit property.
//    Anything still ambiguous (several free units to choose from, or more
//    drifted leases than free units — e.g. seed data with over-subscription) is
//    reported for manual repair rather than guessed. Runs before occupancy so
//    repaired leases reconcile in the same pass.
// ---------------------------------------------------------------------------
async function reconcileUnitIdDrift() {
  const Property = mongoose.model("Property");
  const Lease = mongoose.model("Lease");
  const Invoice = mongoose.model("Invoice");
  const Payment = mongoose.model("Payment");
  const SecurityDeposit = mongoose.model("SecurityDeposit");

  const properties = await Property.find({ deletedAt: null });
  let leasesRepointed = 0;
  let invoicesRepointed = 0;
  let paymentsRepointed = 0;
  let depositsRepointed = 0;
  let ambiguousLeases = 0;
  let propertyErrors = 0;
  const repairRunId = APPLY ? new mongoose.Types.ObjectId().toString() : null;

  for (const property of properties) {
    try {
    const units: any[] = Array.isArray(property.units) ? property.units : [];
    if (units.length === 0) continue;

    const unitIdSet = new Set(
      units.map((u: any) => u?._id?.toString()).filter(Boolean)
    );

    const activeLeases: any[] = await Lease.find({
      propertyId: property._id,
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .select("_id unitId tenantId terms.rentAmount")
      .lean();
    const pendingReservations: any[] = await Lease.find({
      propertyId: property._id,
      status: { $in: [LeaseStatus.PENDING, LeaseStatus.PENDING_SIGNATURE] },
      deletedAt: null,
    })
      .select("unitId")
      .lean();

    // Active leases pointing at a unit id that no longer exists in the array.
    const driftedLeases: any[] = activeLeases.filter(
      (l: any) => !l.unitId || !unitIdSet.has(l.unitId.toString())
    );
    if (driftedLeases.length === 0) continue;

    // Units already correctly claimed by a valid (non-drifted) active lease —
    // never re-point a lease onto one of these.
    const claimedUnitIds = new Set(
      activeLeases
        .filter((l: any) => l.unitId && unitIdSet.has(l.unitId.toString()))
        .map((l: any) => l.unitId.toString())
    );
    const pendingReservedUnitIds = new Set(
      pendingReservations
        .map((lease: any) => lease.unitId?.toString())
        .filter(Boolean)
    );
    let freePool = units.filter(
      (u: any) =>
        !claimedUnitIds.has(u?._id?.toString()) &&
        !pendingReservedUnitIds.has(u?._id?.toString()) &&
        u?.status !== "maintenance" &&
        u?.status !== "unavailable"
    );

    let propertyDirty = false;

    // Re-point one lease onto one unit, updating every lease-linked record that
    // carries a unitId plus the unit occupancy back-references.
    const repoint = async (lease: any, targetUnit: any, via: string) => {
      const oldUnitId = lease.unitId ? lease.unitId.toString() : "(none)";
      log(
        "unitids",
        `property ${property._id}: repoint lease ${lease._id} unitId ${oldUnitId} -> ${targetUnit._id} (unit ${targetUnit.unitNumber}, via ${via})`
      );
      leasesRepointed++;

      if (APPLY) {
        const [leaseBefore, invoicesBefore, paymentsBefore, depositsBefore, propertyBefore] =
          await Promise.all([
            Lease.collection.findOne({ _id: lease._id }),
            Invoice.collection
              .find({ leaseId: lease._id, deletedAt: null })
              .toArray(),
            Payment.collection
              .find({ leaseId: lease._id, deletedAt: null })
              .toArray(),
            SecurityDeposit.collection
              .find({ leaseId: lease._id, deletedAt: null })
              .toArray(),
            Property.collection.findOne({ _id: property._id }),
          ]);
        await mongoose.connection
          .collection("reconciliation_snapshots")
          .insertOne({
            _id: new mongoose.Types.ObjectId(),
            runId: repairRunId,
            section: "unitids",
            createdAt: new Date(),
            propertyId: property._id,
            leaseId: lease._id,
            targetUnitId: targetUnit._id,
            reason: via,
            documents: {
              lease: leaseBefore,
              invoices: invoicesBefore,
              payments: paymentsBefore,
              securityDeposits: depositsBefore,
              property: propertyBefore,
            },
          });

        await Lease.updateOne(
          { _id: lease._id },
          { $set: { unitId: targetUnit._id } }
        );
        // All invoices for a lease belong to the same unit.
        const invRes = await Invoice.updateMany(
          { leaseId: lease._id, deletedAt: null },
          { $set: { unitId: targetUnit._id } }
        );
        invoicesRepointed += invRes.modifiedCount || 0;
        const paymentRes = await Payment.updateMany(
          { leaseId: lease._id, deletedAt: null },
          { $set: { unitId: targetUnit._id } }
        );
        paymentsRepointed += paymentRes.modifiedCount || 0;
        const depositRes = await SecurityDeposit.updateMany(
          { leaseId: lease._id, deletedAt: null },
          { $set: { unitId: targetUnit._id } }
        );
        depositsRepointed += depositRes.modifiedCount || 0;

        // Reflect occupancy on the target unit so the chain is consistent even
        // before the occupancy pass runs.
        targetUnit.status = "occupied";
        targetUnit.currentTenantId = lease.tenantId;
        targetUnit.currentLeaseId = lease._id;
        propertyDirty = true;
      }
    };

    // Pass A: an operator-confirmed mapping backed by external/history
    // evidence. The target must still be a valid free unit in this property;
    // an explicit ID cannot bypass occupancy or pending-reservation guards.
    let remaining: any[] = [];
    for (const lease of driftedLeases) {
      const explicitTargetId = EXPLICIT_UNIT_MAP.get(String(lease._id));
      if (explicitTargetId) {
        const explicitTarget = freePool.find(
          (unit: any) => String(unit._id) === explicitTargetId
        );
        if (explicitTarget) {
          await repoint(lease, explicitTarget, "confirmed explicit mapping");
          freePool = freePool.filter(
            (unit: any) => String(unit._id) !== explicitTargetId
          );
          continue;
        }
        log(
          "unitids",
          `SKIP explicit mapping for lease ${lease._id}: target ${explicitTargetId} is not a valid free unit in property ${property._id}`
        );
      }

      // Pass B: authoritative back-reference match.
      const backRefUnits = freePool.filter(
        (u: any) => u?.currentLeaseId?.toString() === lease._id.toString()
      );
      if (backRefUnits.length === 1) {
        await repoint(lease, backRefUnits[0], "back-reference");
        freePool = freePool.filter(
          (u: any) => u._id.toString() !== backRefUnits[0]._id.toString()
        );
      } else {
        remaining.push(lease);
      }
    }

    // Pass C: mutual-unique rent match. Repeat until a pass makes no progress so
    // that resolving one pair can unlock another. A match is only taken when the
    // rent is unique on BOTH sides (one free unit at that rent, one remaining
    // lease at that rent), so two same-rent leases are never assigned blindly.
    let progress = true;
    while (progress && remaining.length > 0) {
      progress = false;
      const stillRemaining: any[] = [];
      for (const lease of remaining) {
        const rent = lease.terms?.rentAmount;
        const unitsAtRent =
          rent != null
            ? freePool.filter((u: any) => u.rentAmount === rent)
            : [];
        const leasesAtRent =
          rent != null
            ? remaining.filter((l: any) => l.terms?.rentAmount === rent)
            : [];
        if (unitsAtRent.length === 1 && leasesAtRent.length === 1) {
          await repoint(lease, unitsAtRent[0], "rent match");
          freePool = freePool.filter(
            (u: any) => u._id.toString() !== unitsAtRent[0]._id.toString()
          );
          progress = true;
        } else {
          stillRemaining.push(lease);
        }
      }
      remaining = stillRemaining;
    }

    // Pass D: unambiguous 1:1 pairing of what's left.
    if (remaining.length === 1 && freePool.length === 1) {
      await repoint(remaining[0], freePool[0], "sole free unit");
    } else if (remaining.length > 0) {
      ambiguousLeases += remaining.length;
      const candidateUnits = freePool
        .map((u: any) => `${u.unitNumber}=${u._id}`)
        .join(", ");
      log(
        "unitids",
        `SKIP property ${property._id}: ${remaining.length} drifted active lease(s) but ${freePool.length} free unit(s) after back-reference matching — ambiguous, needs manual repair`
      );
      // Emit the specifics so a human can pick the correct mapping.
      for (const lease of remaining) {
        log(
          "unitids",
          `  manual: lease ${lease._id} (tenant ${lease.tenantId}) -> one of [${candidateUnits || "none"}]`
        );
      }
    }

    if (propertyDirty && APPLY) {
      await property.save();
    }
    } catch (error) {
      propertyErrors++;
      log(
        "unitids",
        `ERROR property ${property._id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  log(
    "unitids",
    `${leasesRepointed} lease(s) re-pointed, ${invoicesRepointed} invoice(s), ${paymentsRepointed} payment(s), and ${depositsRepointed} deposit tracker(s) re-pointed, ${ambiguousLeases} lease(s) left for manual repair, ${propertyErrors} property error(s)`
  );
  if (repairRunId && leasesRepointed > 0) {
    log("unitids", `rollback snapshot run: ${repairRunId}`);
  }
}

// ---------------------------------------------------------------------------
// Future-start ACTIVE leases: an unsigned lease cannot be legally activated,
// and it must not occupy the unit before its start date. Repair only the
// deterministic no-finance case; anything with billing/cash evidence remains
// manual. Signed future leases belong in PENDING, unsigned ones in
// PENDING_SIGNATURE.
// ---------------------------------------------------------------------------
async function reconcileFutureActiveLeases() {
  const Lease = mongoose.model("Lease");
  const Property = mongoose.model("Property");
  const Invoice = mongoose.model("Invoice");
  const Payment = mongoose.model("Payment");
  const SecurityDeposit = mongoose.model("SecurityDeposit");
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const futureActive = await Lease.find({
    status: LeaseStatus.ACTIVE,
    startDate: { $gt: startOfToday },
    deletedAt: null,
  }).lean();
  let repaired = 0;
  let manual = 0;
  const runId = APPLY ? new mongoose.Types.ObjectId().toString() : null;

  for (const lease of futureActive) {
    const [invoiceCount, paymentCount, depositCount] = await Promise.all([
      Invoice.countDocuments({ leaseId: lease._id, deletedAt: null }),
      Payment.countDocuments({ leaseId: lease._id, deletedAt: null }),
      SecurityDeposit.countDocuments({ leaseId: lease._id, deletedAt: null }),
    ]);
    if (invoiceCount > 0 || paymentCount > 0 || depositCount > 0) {
      manual++;
      log(
        "lifecycle",
        `MANUAL lease ${lease._id}: future-start ACTIVE lease already has finance records`
      );
      continue;
    }

    const targetStatus = lease.signedDate
      ? LeaseStatus.PENDING
      : LeaseStatus.PENDING_SIGNATURE;
    log(
      "lifecycle",
      `lease ${lease._id}: ${LeaseStatus.ACTIVE} -> ${targetStatus}; release pre-start unit occupancy`
    );
    repaired++;
    if (!APPLY) continue;

    const leaseId = new mongoose.Types.ObjectId(String(lease._id));
    const propertyId = new mongoose.Types.ObjectId(String(lease.propertyId));
    const propertyBefore = await Property.collection.findOne({
      _id: propertyId,
    });
    await mongoose.connection.collection("reconciliation_snapshots").insertOne({
      _id: new mongoose.Types.ObjectId(),
      runId,
      section: "lease-lifecycle",
      createdAt: new Date(),
      leaseId,
      documents: {
        lease: await Lease.collection.findOne({ _id: leaseId }),
        property: propertyBefore,
      },
    });
    await Lease.updateOne(
      { _id: lease._id, status: LeaseStatus.ACTIVE, deletedAt: null },
      { $set: { status: targetStatus, updatedAt: new Date() } }
    );

    const property = await Property.findById(propertyId);
    const unit = property?.units?.find(
      (candidate: any) => String(candidate?._id) === String(lease.unitId)
    ) as any;
    if (
      property &&
      unit &&
      String(unit.currentLeaseId || "") === String(lease._id)
    ) {
      unit.status = "available";
      unit.currentLeaseId = undefined;
      unit.currentTenantId = undefined;
      if (typeof (property as any).calculatePropertyStatus === "function") {
        property.status = (property as any).calculatePropertyStatus();
      }
      await property.save();
    }
  }

  log(
    "lifecycle",
    `${repaired} future-start lease(s) ${
      APPLY ? "repaired" : "would be repaired"
    }, ${manual} left for manual review${
      runId && repaired > 0 ? `; rollback snapshot ${runId}` : ""
    }`
  );
}

// ---------------------------------------------------------------------------
// 1. Occupancy: recompute unit.status + property.status from active leases
// ---------------------------------------------------------------------------
async function reconcileOccupancy() {
  const Property = mongoose.model("Property");
  const Lease = mongoose.model("Lease");

  const properties = await Property.find({ deletedAt: null });
  let unitChanges = 0;
  let propertyChanges = 0;
  let skippedProps = 0;
  let conflictProps = 0;
  let propertyErrors = 0;

  for (const property of properties) {
    try {
    const activeLeases = await Lease.find({
      propertyId: property._id,
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .select("_id unitId tenantId")
      .lean();

    const unitIdSet = new Set(
      (property.units || [])
        .map((u: any) => u?._id?.toString())
        .filter(Boolean)
    );

    const leaseByUnit = new Map<string, any>();
    let unmatchedActiveLeases = 0;
    const duplicateActiveUnitIds = new Set<string>();
    for (const lease of activeLeases) {
      const uid = lease.unitId?.toString();
      if (uid && unitIdSet.has(uid)) {
        if (leaseByUnit.has(uid)) duplicateActiveUnitIds.add(uid);
        else leaseByUnit.set(uid, lease);
      }
      else unmatchedActiveLeases++;
    }

    if (duplicateActiveUnitIds.size > 0) {
      log(
        "occupancy",
        `SKIP property ${property._id}: multiple ACTIVE leases claim unit(s) ${[
          ...duplicateActiveUnitIds,
        ].join(", ")} — manual conflict resolution required`
      );
      conflictProps++;
      continue;
    }

    // Safety guard: if any active lease references a unit id that is not in this
    // property's units array, the per-unit occupancy cannot be derived reliably
    // — this happens when a property edit regenerated the embedded units' _ids
    // and orphaned the lease->unit references. Skip (never vacate a truly
    // occupied unit) and flag the property for unit-id repair.
    if (unmatchedActiveLeases > 0) {
      log(
        "occupancy",
        `SKIP property ${property._id}: ${unmatchedActiveLeases} active lease(s) reference unit ids missing from the property's units array (unit-id drift — needs repair)`
      );
      skippedProps++;
      continue;
    }

    let propertyDirty = false;

    if (Array.isArray(property.units)) {
      for (const unit of property.units) {
        const unitId = unit?._id?.toString();
        const lease = unitId ? leaseByUnit.get(unitId) : undefined;
        const desiredStatus = lease ? "occupied" : "available";

        // Only touch units the reconcile is confident about: leave manually-set
        // maintenance/unavailable units alone (they aren't lease-driven).
        if (
          unit.status !== "maintenance" &&
          unit.status !== "unavailable"
        ) {
          const wantTenant = lease ? String(lease.tenantId) : null;
          const wantLease = lease ? String(lease._id) : null;
          const curTenant = unit.currentTenantId
            ? String(unit.currentTenantId)
            : null;
          const curLease = unit.currentLeaseId
            ? String(unit.currentLeaseId)
            : null;

          const statusDrift = unit.status !== desiredStatus;
          // Back-references can be stale even when the status already matches
          // (e.g. the unit stayed "occupied" but still points at a replaced
          // lease/tenant). Fix those too, not just the status.
          const refDrift = curTenant !== wantTenant || curLease !== wantLease;

          if (statusDrift || refDrift) {
            log(
              "occupancy",
              `property ${property._id} unit ${unitId}: status ${unit.status} -> ${desiredStatus}, lease ${curLease ?? "-"} -> ${wantLease ?? "-"}`
            );
            unit.status = desiredStatus;
            unit.currentTenantId = lease ? lease.tenantId : undefined;
            unit.currentLeaseId = lease ? lease._id : undefined;
            unitChanges++;
            propertyDirty = true;
          }
        }
      }
    }

    // Recompute the property-level rollup status
    if (
      typeof (property as any).calculatePropertyStatus === "function" &&
      Array.isArray(property.units) &&
      property.units.length > 0
    ) {
      const calculated = (property as any).calculatePropertyStatus();
      if (property.status !== calculated) {
        log(
          "occupancy",
          `property ${property._id} status: ${property.status} -> ${calculated}`
        );
        property.status = calculated;
        propertyChanges++;
        propertyDirty = true;
      }
    }

    if (propertyDirty && APPLY) {
      await property.save();
    }
    } catch (error) {
      propertyErrors++;
      log(
        "occupancy",
        `ERROR property ${property._id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  log(
    "occupancy",
    `${unitChanges} unit status change(s), ${propertyChanges} property status change(s), ${skippedProps} property(ies) skipped for unit-id drift, ${conflictProps} duplicate-active conflict(s), ${propertyErrors} property error(s)`
  );
}

// ---------------------------------------------------------------------------
// 2. Invoice balances: zero cancelled balances; recompute balanceRemaining
// ---------------------------------------------------------------------------
async function reconcileInvoiceBalances() {
  const Invoice = mongoose.model("Invoice");

  const invoices = await Invoice.find({ deletedAt: null })
    .select("status totalAmount amountPaid balanceRemaining")
    .lean();

  let cancelledZeroed = 0;
  let balanceFixed = 0;

  for (const inv of invoices) {
    const amountPaid = inv.amountPaid || 0;
    const totalAmount = inv.totalAmount || 0;

    let desiredBalance: number;
    if (inv.status === InvoiceStatus.CANCELLED) {
      desiredBalance = 0;
    } else {
      desiredBalance = round2(Math.max(0, totalAmount - amountPaid));
    }

    if (round2(inv.balanceRemaining || 0) !== desiredBalance) {
      if (inv.status === InvoiceStatus.CANCELLED) cancelledZeroed++;
      else balanceFixed++;
      log(
        "invoices",
        `invoice ${inv._id} (${inv.status}) balanceRemaining ${inv.balanceRemaining} -> ${desiredBalance}`
      );
      if (APPLY) {
        await Invoice.updateOne(
          { _id: inv._id },
          { $set: { balanceRemaining: desiredBalance } }
        );
      }
    }
  }

  log(
    "invoices",
    `${cancelledZeroed} cancelled invoice(s) zeroed, ${balanceFixed} balance(s) recomputed`
  );
}

// ---------------------------------------------------------------------------
// 3. Orphaned future invoices: cancel upcoming unpaid invoices whose lease
//    is already terminated/expired (the old dead hook never did this)
// ---------------------------------------------------------------------------
async function reconcileOrphanedInvoices() {
  const Invoice = mongoose.model("Invoice");
  const Lease = mongoose.model("Lease");

  const endedLeases = await Lease.find({
    status: { $in: [LeaseStatus.TERMINATED, LeaseStatus.EXPIRED] },
    deletedAt: null,
  })
    .select("_id status terminatedDate endDate")
    .lean();

  let cancelled = 0;

  for (const lease of endedLeases) {
    let cutoff = lease.terminatedDate || lease.endDate || new Date();

    // A TERMINATED lease with no terminatedDate is a data anomaly: falling back
    // to its (usually future) endDate would leave post-termination invoices
    // un-cancelled. Cap the cutoff at now so future charges are still voided.
    // EXPIRED leases end naturally at endDate, so that fallback stays correct.
    if (lease.status === LeaseStatus.TERMINATED && !lease.terminatedDate) {
      const now = new Date();
      const end = lease.endDate ? new Date(lease.endDate) : now;
      cutoff = end < now ? end : now;
    }

    const matching = await Invoice.find({
      leaseId: lease._id,
      // Include OVERDUE: a post-lease-end charge may have flipped to OVERDUE
      // before a late expiry ran, and it must still be voided (matches the
      // Lease termination/expiry hook).
      status: {
        $in: [
          InvoiceStatus.SCHEDULED,
          InvoiceStatus.ISSUED,
          InvoiceStatus.OVERDUE,
        ],
      },
      balanceRemaining: { $gt: 0 },
      dueDate: { $gt: cutoff },
      deletedAt: null,
    })
      .select("_id")
      .lean();

    if (matching.length > 0) {
      log(
        "orphans",
        `lease ${lease._id} (${lease.status}): cancelling ${matching.length} future invoice(s)`
      );
      cancelled += matching.length;
      if (APPLY) {
        await Invoice.updateMany(
          { _id: { $in: matching.map((m) => m._id) } },
          { $set: { status: InvoiceStatus.CANCELLED, balanceRemaining: 0 } }
        );
      }
    }
  }

  log("orphans", `${cancelled} future invoice(s) cancelled for ended leases`);
}

// ---------------------------------------------------------------------------
// 4. Tenant identity/residency: User is canonical; Tenant move dates are a
//    compatibility mirror. Rebuild all lease-derived fields together.
// ---------------------------------------------------------------------------
async function reconcileTenantStatus() {
  const User = mongoose.model("User");
  const Lease = mongoose.model("Lease");
  const Tenant = mongoose.model("Tenant");
  const users = await User.find({ deletedAt: null })
    .select(
      "_id role tenantStatus currentLeaseId moveInDate moveOutDate leaseHistory applicationDate"
    )
    .lean();

  if (APPLY) {
    const tenantUsers = [];
    for (const user of users) {
      if (await isTenantAccessRole(user.role)) tenantUsers.push(user);
    }
    const userIds = tenantUsers.map(
      (user) => new mongoose.Types.ObjectId(String(user._id))
    );
    const profiles = await Tenant.collection
      .find({ userId: { $in: userIds } })
      .toArray();
    const profileIds = profiles.map((profile) => profile._id);
    const runId = new mongoose.Types.ObjectId().toString();
    const snapshots: Array<Record<string, unknown>> = [
      {
        runId,
        section: "tenants",
        collection: User.collection.collectionName,
        createdAt: new Date(),
        documents: await User.collection
          .find({ _id: { $in: userIds } })
          .toArray(),
      },
      {
        runId,
        section: "tenants",
        collection: Tenant.collection.collectionName,
        createdAt: new Date(),
        documents: profiles,
      },
    ];

    for (const modelName of [
      "Lease",
      "Invoice",
      "Payment",
      "MaintenanceRequest",
      "RecurringPayment",
      "SecurityDeposit",
      "PaymentNotification",
      "PaymentReceipt",
      "Ticket",
      "Inspection",
      "Document",
      "Event",
    ]) {
      const Model = mongoose.model(modelName);
      const documents = await Model.collection
        .find({ tenantId: { $in: profileIds } })
        .toArray();
      if (documents.length > 0) {
        snapshots.push({
          runId,
          section: "tenants",
          collection: Model.collection.collectionName,
          createdAt: new Date(),
          documents,
        });
      }
    }

    const Announcement = mongoose.model("Announcement");
    const announcements = await Announcement.collection
      .find({ "targetAudience.tenantIds": { $in: profileIds } })
      .toArray();
    if (announcements.length > 0) {
      snapshots.push({
        runId,
        section: "tenants",
        collection: Announcement.collection.collectionName,
        createdAt: new Date(),
        documents: announcements,
      });
    }

    await mongoose.connection.db!
      .collection("reconciliation_snapshots")
      .insertMany(snapshots);
    log(
      "tenants",
      `rollback snapshot ${runId} saved (${snapshots.length} collection bundle(s))`
    );
  }

  let checked = 0;
  let drifted = 0;
  let profileMirrors = 0;
  let foreignKeyRepairs = 0;
  const tenantReferenceModels = [
    "Lease",
    "Invoice",
    "Payment",
    "MaintenanceRequest",
    "RecurringPayment",
    "SecurityDeposit",
    "PaymentNotification",
    "PaymentReceipt",
    "Ticket",
    "Inspection",
    "Document",
    "Event",
  ];
  const same = (left: unknown, right: unknown) => {
    const normalize = (value: unknown) =>
      JSON.stringify(value, (_key, item) =>
        item instanceof mongoose.Types.ObjectId ? item.toString() : item
      );
    return normalize(left) === normalize(right);
  };
  const withoutHistoryMetadata = (history: unknown) =>
    Array.isArray(history)
      ? history.map((entry: Record<string, unknown>) => ({
          leaseId: entry.leaseId,
          startDate: entry.startDate,
          ...(entry.endDate ? { endDate: entry.endDate } : {}),
          status: entry.status,
        }))
      : [];

  for (const tenant of users) {
    if (!(await isTenantAccessRole(tenant.role))) continue;
    checked++;

    const profile = (await Tenant.findOne({ userId: tenant._id })
      .select("_id moveInDate moveOutDate")
      .lean()) as {
      _id: mongoose.Types.ObjectId;
      moveInDate?: Date;
      moveOutDate?: Date;
    } | null;
    const identityIds = profile?._id
      ? [tenant._id, profile._id]
      : [tenant._id];

    if (profile?._id) {
      for (const modelName of tenantReferenceModels) {
        const Model = mongoose.model(modelName);
        const count = await Model.countDocuments({ tenantId: profile._id });
        if (count === 0) continue;
        foreignKeyRepairs += count;
        log(
          "tenants",
          `${modelName}: ${count} tenantId reference(s) ${profile._id} -> ${tenant._id}`
        );
        if (APPLY) {
          await Model.updateMany(
            { tenantId: profile._id },
            { $set: { tenantId: tenant._id } }
          );
        }
      }

      const Announcement = mongoose.model("Announcement");
      const announcementCount = await Announcement.countDocuments({
        "targetAudience.tenantIds": profile._id,
      });
      if (announcementCount > 0) {
        foreignKeyRepairs += announcementCount;
        log(
          "tenants",
          `Announcement: ${announcementCount} target tenant reference(s) ${profile._id} -> ${tenant._id}`
        );
        if (APPLY) {
          await Announcement.updateMany(
            { "targetAudience.tenantIds": profile._id },
            {
              $set: {
                "targetAudience.tenantIds.$[tenant]": tenant._id,
              },
            },
            { arrayFilters: [{ tenant: profile._id }] }
          );
        }
      }
    }

    const leases = (await Lease.find({
      tenantId: { $in: identityIds },
      deletedAt: null,
    })
      .select("_id status startDate endDate terminatedDate")
      .lean()) as any[];
    const derived = deriveTenantResidency(leases);
    if (derived.tenantStatus === null) continue;

    const userDrift =
      tenant.tenantStatus !== derived.tenantStatus ||
      String(tenant.currentLeaseId ?? "") !==
        String(derived.currentLeaseId ?? "") ||
      !same(tenant.moveInDate ?? null, derived.moveInDate) ||
      !same(tenant.moveOutDate ?? null, derived.moveOutDate) ||
      !same(
        withoutHistoryMetadata(tenant.leaseHistory),
        withoutHistoryMetadata(derived.leaseHistory)
      );

    const profileDrift =
      !same(profile?.moveInDate ?? null, derived.moveInDate) ||
      !same(profile?.moveOutDate ?? null, derived.moveOutDate);

    if (!userDrift && !profileDrift) continue;
    drifted++;
    if (profileDrift) profileMirrors++;
    log(
      "tenants",
      `tenant ${tenant._id}: user=${userDrift ? "drifted" : "ok"}, profile-mirror=${profileDrift ? "drifted" : "ok"}, status=${tenant.tenantStatus} -> ${derived.tenantStatus}, currentLease=${tenant.currentLeaseId ?? "none"} -> ${derived.currentLeaseId ?? "none"}`
    );

    if (!APPLY) continue;

    const userSet: Record<string, unknown> = {
      tenantStatus: derived.tenantStatus,
      leaseHistory: derived.leaseHistory,
    };
    const userUnset: Record<string, 1> = {};
    if (derived.currentLeaseId) userSet.currentLeaseId = derived.currentLeaseId;
    else userUnset.currentLeaseId = 1;
    if (derived.moveInDate) userSet.moveInDate = derived.moveInDate;
    else userUnset.moveInDate = 1;
    if (derived.moveOutDate) userSet.moveOutDate = derived.moveOutDate;
    else userUnset.moveOutDate = 1;
    await User.updateOne(
      { _id: tenant._id },
      { $set: userSet, ...(Object.keys(userUnset).length ? { $unset: userUnset } : {}) }
    );

    const mirrorSet: Record<string, unknown> = { deletedAt: null };
    const mirrorUnset: Record<string, 1> = {};
    if (derived.moveInDate) mirrorSet.moveInDate = derived.moveInDate;
    else mirrorUnset.moveInDate = 1;
    if (derived.moveOutDate) mirrorSet.moveOutDate = derived.moveOutDate;
    else mirrorUnset.moveOutDate = 1;
    await Tenant.updateOne(
      { userId: tenant._id },
      {
        $set: mirrorSet,
        ...(Object.keys(mirrorUnset).length ? { $unset: mirrorUnset } : {}),
        $setOnInsert: {
          userId: tenant._id,
          applicationDate: tenant.applicationDate ?? new Date(),
        },
      },
      { upsert: true }
    );
  }

  log(
    "tenants",
    `${checked} tenant identity record(s) checked, ${drifted} residency record(s) ${APPLY ? "reconciled" : "would be reconciled"}, ${profileMirrors} compatibility mirror(s) ${APPLY ? "synchronized" : "would be synchronized"}, ${foreignKeyRepairs} legacy tenant foreign key(s) ${APPLY ? "canonicalized" : "would be canonicalized"}`
  );
}

// ---------------------------------------------------------------------------
// 5. Paid amounts: backfill amountPaid on legacy PAID payments
//
//    The retired mock processor wrote the wrong field (`paidAmount` instead of
//    `amountPaid`), and markAsPaid() never set amountPaid, so historical PAID
//    payments can have amountPaid = 0. The tenant ledger now credits amountPaid
//    (not amount), so those payments would credit nothing. A PAID payment is
//    fully paid by definition, so the correct value is amountPaid = amount.
//    Only PAID is touched: PARTIAL keeps its real partial amount, and
//    REFUNDED/CANCELLED/FAILED credit nothing regardless.
// ---------------------------------------------------------------------------
async function reconcilePaidAmounts() {
  const Payment = mongoose.model("Payment");

  const paidPayments = await Payment.find({
    status: PaymentStatus.PAID,
    deletedAt: null,
  })
    .select("amount amountPaid")
    .lean();

  let fixed = 0;

  for (const p of paidPayments) {
    const amount = round2(p.amount || 0);
    const current = round2(p.amountPaid || 0);

    if (current !== amount) {
      log(
        "payments",
        `payment ${p._id}: amountPaid ${p.amountPaid ?? 0} -> ${amount}`
      );
      fixed++;
      if (APPLY) {
        await Payment.updateOne(
          { _id: p._id },
          { $set: { amountPaid: amount } }
        );
      }
    }
  }

  log("payments", `${fixed} paid payment(s) amountPaid backfilled`);
}

// ---------------------------------------------------------------------------
// 6. Double-billed leases: a lease billed for the same charge via BOTH a
//    standalone Payment obligation (no invoiceId — the payment-schedule
//    paradigm) AND an Invoice doc. The forward guard now prevents new cases;
//    this resolves pre-existing ones.
//
//    Safe auto-fix: when the duplicate standalone payment is still unpaid
//    (PENDING/OVERDUE with $0 collected), cancel it and keep the Invoice as the
//    canonical charge — no money is lost and the duplicate obligation is voided.
//    When money is involved (PAID/PARTIAL, or amountPaid > 0) it is only
//    reported: which record to keep, and how to reconcile the payment, is a
//    human decision that must never silently drop received funds.
// ---------------------------------------------------------------------------
async function reconcileDoubleBilled() {
  const Lease = mongoose.model("Lease");
  const Payment = mongoose.model("Payment");
  const Invoice = mongoose.model("Invoice");

  const leases: any[] = await Lease.find({ deletedAt: null })
    .select("_id status")
    .lean();

  const charges: Array<[string, string, string]> = [
    ["rent", PaymentType.RENT, InvoiceType.RENT],
    [
      "security-deposit",
      PaymentType.SECURITY_DEPOSIT,
      InvoiceType.SECURITY_DEPOSIT,
    ],
  ];

  let cancelled = 0;
  let flaggedManual = 0;

  for (const lease of leases) {
    for (const [label, paymentType, invoiceType] of charges) {
      // Only live obligations count as duplicate charges. Exclude already-voided
      // statuses (CANCELLED/FAILED/REFUNDED) so this stays idempotent — a
      // duplicate cancelled on a prior run is not re-flagged.
      // Only live obligations count as duplicate charges.
      const standalonePayments: any[] = await Payment.find({
        leaseId: lease._id,
        type: paymentType,
        invoiceId: null,
        status: {
          $nin: [
            PaymentStatus.CANCELLED,
            PaymentStatus.FAILED,
            PaymentStatus.REFUNDED,
          ],
        },
        deletedAt: null,
      })
        .select("_id status amount amountPaid dueDate")
        .lean();

      if (standalonePayments.length === 0) continue;

      // Fetch the invoice billing periods (not just a count). A standalone
      // payment is only a duplicate of an invoice for the SAME billing month —
      // matching by count alone would wrongly cancel an entire payment schedule
      // when a single stray invoice exists for one month.
      const invoices: any[] = await Invoice.find({
        leaseId: lease._id,
        category: invoiceType,
        status: { $ne: InvoiceStatus.CANCELLED },
        deletedAt: null,
      })
        .select("dueDate")
        .lean();

      if (invoices.length === 0) continue;

      const monthKey = (d: any): string | null => {
        if (!d) return null;
        const dt = new Date(d);
        return Number.isNaN(dt.getTime())
          ? null
          : `${dt.getUTCFullYear()}-${dt.getUTCMonth()}`;
      };
      const invoiceMonths = new Set(
        invoices.map((i) => monthKey(i.dueDate)).filter(Boolean)
      );

      for (const p of standalonePayments) {
        const paid = p.amountPaid || 0;
        const pMonth = monthKey(p.dueDate);
        const samePeriodAsInvoice = pMonth != null && invoiceMonths.has(pMonth);

        // Not a per-period duplicate: this standalone payment bills a month that
        // no invoice covers, so cancelling it would leave that month unbilled.
        // Leave it and report the mixed billing for manual review.
        if (!samePeriodAsInvoice) {
          flaggedManual++;
          log(
            "doublebill",
            `lease ${lease._id} (${lease.status}) ${label}: MANUAL — standalone payment ${p._id} (${p.status}, due ${pMonth ?? "?"}) has no invoice for that month; left in place (mixed billing — reconcile manually)`
          );
          continue;
        }

        const safeToCancel =
          paid === 0 &&
          (p.status === PaymentStatus.PENDING ||
            p.status === PaymentStatus.OVERDUE);

        if (safeToCancel) {
          cancelled++;
          log(
            "doublebill",
            `lease ${lease._id} (${lease.status}) ${label}: cancel duplicate standalone payment ${p._id} (${p.status}, $0 collected, due ${pMonth}) — invoice for the same month kept as canonical charge`
          );
          if (APPLY) {
            await Payment.updateOne(
              { _id: p._id },
              {
                $set: {
                  status: PaymentStatus.CANCELLED,
                  notes:
                    "Cancelled by reconcile: duplicate of same-month invoice (double-billing cleanup)",
                  lastSyncedAt: new Date(),
                  syncStatus: "synced",
                },
              }
            );
          }
        } else {
          flaggedManual++;
          log(
            "doublebill",
            `lease ${lease._id} (${lease.status}) ${label}: MANUAL — standalone payment ${p._id} (${p.status}, $${paid}/${p.amount}) duplicates a same-month invoice but has money attached; decide manually`
          );
        }
      }
    }
  }

  log(
    "doublebill",
    `${cancelled} duplicate standalone payment(s) ${
      APPLY ? "cancelled" : "would be cancelled"
    }, ${flaggedManual} flagged for manual decision`
  );
}

// ---------------------------------------------------------------------------
// 8. Missing rent invoices are handled only by the controlled lease-billing
//    reconciler. The older implementation here looked merely for a lease with
//    zero rent invoices, so it could bill future-start leases or leases whose
//    embedded unit reference was already known to be ambiguous.
async function reconcileMissingRentInvoices() {
  log(
    "rentinvoices",
    "disabled in this general reconciler; use db:reconcile-lease-billing for lifecycle-, unit-, cash-, and period-safe backfill"
  );
}

// ---------------------------------------------------------------------------
// Section: retired recurring-payment schedules
// ---------------------------------------------------------------------------
// The recurring-payment generator/scheduler services were removed with the
// invoice-based billing paradigm (rent schedules are pre-created as invoices
// at lease activation), so nothing processes RecurringPayment docs anymore.
// A still-active schedule silently does nothing — deactivate it with an
// explanatory marker instead of leaving it looking operational.
async function reconcileRecurringSchedules() {
  const { RecurringPayment } = await import("@/models");

  const activeSchedules = await RecurringPayment.find({ isActive: true }).lean();
  if (activeSchedules.length === 0) {
    log("recurring", "no active recurring-payment schedules found");
    return;
  }

  if (!APPLY) {
    log(
      "recurring",
      `would deactivate ${activeSchedules.length} schedule(s) orphaned by the invoice-based billing paradigm`
    );
    return;
  }

  const runId = new mongoose.Types.ObjectId().toString();
  await mongoose.connection.collection("reconciliation_snapshots").insertOne({
    _id: new mongoose.Types.ObjectId(),
    runId,
    section: "recurring",
    collection: RecurringPayment.collection.collectionName,
    createdAt: new Date(),
    documents: await RecurringPayment.collection
      .find({ _id: { $in: activeSchedules.map((schedule) => schedule._id) } })
      .toArray(),
  });

  const res = await RecurringPayment.updateMany(
    { _id: { $in: activeSchedules.map((schedule) => schedule._id) }, isActive: true },
    {
      $set: {
        isActive: false,
        "metadata.retiredReason":
          "Deactivated by reconcile: recurring-payment processing was replaced by invoice-based rent schedules (v2.3 billing paradigm)",
        "metadata.retiredAt": new Date(),
      },
    }
  );
  log(
    "recurring",
    `deactivated ${res.modifiedCount} retired schedule(s); rollback snapshot ${runId}`
  );
}

async function main() {
  console.log(
    `\nPropertyPro data reconciliation — mode: ${
      APPLY ? "APPLY (writing changes)" : "DRY RUN (no writes)"
    }${ONLY.length ? ` — sections: ${ONLY.join(", ")}` : ""}\n`
  );

  const { default: connectDB } = await import("@/lib/mongodb");
  await connectDB();
  if (shouldRun("leasenumbers")) {
    await ensureLeaseIndexes();
  }

  try {
    if (shouldRun("leasenumbers")) await reconcileLeaseNumbers();
    if (shouldRun("archiveleases")) await reconcileDeletedLeaseHistory();
    // unitids first: repairing drifted lease->unit references lets the
    // occupancy pass reconcile properties it would otherwise skip.
    if (shouldRun("unitids")) await reconcileUnitIdDrift();
    if (shouldRun("lifecycle")) await reconcileFutureActiveLeases();
    if (shouldRun("occupancy")) await reconcileOccupancy();
    if (shouldRun("invoices")) await reconcileInvoiceBalances();
    if (shouldRun("orphans")) await reconcileOrphanedInvoices();
    if (shouldRun("tenants")) await reconcileTenantStatus();
    if (shouldRun("payments")) await reconcilePaidAmounts();
    if (shouldRun("doublebill")) await reconcileDoubleBilled();
    // After doublebill so freshly-cancelled duplicate obligations no longer
    // trip the double-billing guard during regeneration.
    if (shouldRun("rentinvoices")) await reconcileMissingRentInvoices();
    if (shouldRun("recurring")) await reconcileRecurringSchedules();

    console.log(
      `\nReconciliation ${APPLY ? "applied" : "preview"} complete.${
        APPLY ? "" : " Re-run with RECONCILE_APPLY=1 to write these changes."
      }\n`
    );
  } finally {
    await (await import("@/lib/mongodb")).waitForDatabaseIndexes();
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("Reconciliation failed:", error);
  process.exit(1);
});
