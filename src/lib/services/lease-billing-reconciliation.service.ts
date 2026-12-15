import mongoose, { Types } from "mongoose";
import {
  Invoice,
  Lease,
  Payment,
  Property,
  SecurityDeposit,
  User,
} from "@/models";
import {
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  PaymentStatus,
  PaymentType,
  SecurityDepositStatus,
} from "@/types";
import {
  calculateProratedMonthlyRent,
  getLeaseRentDueDates,
} from "@/lib/billing/date-algorithms";
import { autoInvoiceGenerationService } from "@/lib/services/auto-invoice-generation.service";

interface ExpectedRentInvoice {
  dueDate: string;
  amount: number;
}

export type LeaseBillingReconciliationAction =
  | {
      kind: "generate_rent_schedule";
      leaseId: string;
      expectedInvoices: ExpectedRentInvoice[];
      reason: string;
    }
  | {
      kind: "generate_security_deposit";
      leaseId: string;
      expectedAmount: number;
      reason: string;
    }
  | {
      kind: "manual_review";
      leaseId: string;
      scope: "lifecycle" | "rent" | "security_deposit";
      reason: string;
    }
  | {
      kind: "skipped_by_configuration";
      leaseId: string;
      scope: "rent" | "security_deposit";
      reason: string;
    };

export interface LeaseBillingReconciliationInspection {
  generatedAt: Date;
  summary: {
    activeLeases: number;
    expectedRentInvoices: number;
    liveRentInvoices: number;
    missingRentInvoices: number;
    safeRentLeases: number;
    safeRentInvoices: number;
    requiredSecurityDeposits: number;
    liveSecurityDepositInvoices: number;
    safeSecurityDepositInvoices: number;
    manualReviewRequired: number;
    skippedByConfiguration: number;
  };
  actions: LeaseBillingReconciliationAction[];
}

interface LeaseBillingSnapshot {
  _id: Types.ObjectId;
  runId: string;
  section: "lease-billing";
  createdAt: Date;
  completedAt?: Date;
  failedAt?: Date;
  failureReason?: string;
  rolledBackAt?: Date;
  plannedActions: LeaseBillingReconciliationAction[];
  beforeSecurityDeposits: Array<
    Record<string, unknown> & { _id: Types.ObjectId }
  >;
  createdInvoiceIds: Types.ObjectId[];
  createdSecurityDepositIds: Types.ObjectId[];
  result?: unknown;
}

function sameId(left: unknown, right: unknown): boolean {
  return Boolean(left && right && String(left) === String(right));
}

function money(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function dateKey(value: Date): string {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

function monthKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(
    2,
    "0"
  )}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasDepositCashEvidence(deposit: Record<string, any>): boolean {
  return Boolean(
    money(deposit.collectedAmount) > 0 ||
      deposit.collectedPaymentId ||
      (deposit.collectionPaymentIds?.length ?? 0) > 0 ||
      deposit.refundId ||
      deposit.refundPaymentId ||
      money(deposit.refundAmount) > 0 ||
      (deposit.deductions?.length ?? 0) > 0 ||
      deposit.status !== SecurityDepositStatus.PENDING
  );
}

class LeaseBillingReconciliationService {
  async inspect(): Promise<LeaseBillingReconciliationInspection> {
    const activeLeases = await Lease.find({
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .select(
        "_id tenantId propertyId unitId startDate endDate terms status"
      )
      .lean();
    const leaseIds = activeLeases.map((lease) => lease._id);

    const [invoices, standalonePayments, deposits, properties, users] =
      await Promise.all([
        Invoice.find({
          leaseId: { $in: leaseIds },
          category: {
            $in: [InvoiceType.RENT, InvoiceType.SECURITY_DEPOSIT],
          },
          status: { $ne: InvoiceStatus.CANCELLED },
          deletedAt: null,
        }).lean(),
        Payment.find({
          leaseId: { $in: leaseIds },
          invoiceId: null,
          type: { $in: [PaymentType.RENT, PaymentType.SECURITY_DEPOSIT] },
          status: {
            $nin: [
              PaymentStatus.CANCELLED,
              PaymentStatus.FAILED,
              PaymentStatus.REFUNDED,
            ],
          },
          deletedAt: null,
        })
          .select("_id leaseId type status amount amountPaid")
          .lean(),
        SecurityDeposit.find({
          leaseId: { $in: leaseIds },
          deletedAt: null,
        }).lean(),
        Property.find({
          _id: { $in: activeLeases.map((lease) => lease.propertyId) },
          deletedAt: null,
        })
          .select("_id units._id")
          .lean(),
        User.find({
          _id: { $in: activeLeases.map((lease) => lease.tenantId) },
          deletedAt: null,
        })
          .select("_id")
          .lean(),
      ]);

    const invoicesByLease = new Map<string, typeof invoices>();
    for (const invoice of invoices) {
      const leaseId = String(invoice.leaseId ?? "");
      const values = invoicesByLease.get(leaseId) ?? [];
      values.push(invoice);
      invoicesByLease.set(leaseId, values);
    }
    const paymentsByLease = new Map<string, typeof standalonePayments>();
    for (const payment of standalonePayments) {
      const leaseId = String(payment.leaseId ?? "");
      const values = paymentsByLease.get(leaseId) ?? [];
      values.push(payment);
      paymentsByLease.set(leaseId, values);
    }
    const depositsByLease = new Map<string, typeof deposits>();
    for (const deposit of deposits) {
      const leaseId = String(deposit.leaseId ?? "");
      const values = depositsByLease.get(leaseId) ?? [];
      values.push(deposit);
      depositsByLease.set(leaseId, values);
    }
    const propertiesById = new Map(
      properties.map((property) => [String(property._id), property])
    );
    const userIds = new Set(users.map((user) => String(user._id)));

    const actions: LeaseBillingReconciliationAction[] = [];
    let expectedRentInvoices = 0;
    let liveRentInvoices = 0;
    let missingRentInvoices = 0;
    let requiredSecurityDeposits = 0;
    let liveSecurityDepositInvoices = 0;

    for (const lease of activeLeases) {
      const leaseId = String(lease._id);
      const leaseInvoices = invoicesByLease.get(leaseId) ?? [];
      const rentInvoices = leaseInvoices.filter(
        (invoice) => invoice.category === InvoiceType.RENT
      );
      const depositInvoices = leaseInvoices.filter(
        (invoice) => invoice.category === InvoiceType.SECURITY_DEPOSIT
      );
      const leasePayments = paymentsByLease.get(leaseId) ?? [];
      const leaseDeposits = depositsByLease.get(leaseId) ?? [];
      liveRentInvoices += rentInvoices.length;
      liveSecurityDepositInvoices += depositInvoices.length;

      let lifecycleSafe = true;
      const property = propertiesById.get(String(lease.propertyId));
      if (!property) {
        lifecycleSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "lifecycle",
          reason: "Active lease references a missing or deleted property",
        });
      } else if (
        !property.units?.some((unit) => sameId(unit._id, lease.unitId))
      ) {
        lifecycleSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "lifecycle",
          reason: "Active lease unit does not exist in its property",
        });
      }
      if (!userIds.has(String(lease.tenantId))) {
        lifecycleSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "lifecycle",
          reason: "Active lease references a missing or deleted tenant",
        });
      }
      if (new Date(lease.startDate) > new Date()) {
        lifecycleSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "lifecycle",
          reason: "Future-start lease is already active and must be reviewed before billing",
        });
      }

      const rentDueDay = lease.terms.paymentConfig?.rentDueDay ?? 1;
      const expectedDates = getLeaseRentDueDates(
        new Date(lease.startDate),
        new Date(lease.endDate),
        rentDueDay
      );
      const expected = expectedDates.map((dueDate) => ({
        dueDate,
        amount: calculateProratedMonthlyRent(
          lease.terms.rentAmount,
          new Date(lease.startDate),
          new Date(lease.endDate),
          dueDate,
          lease.terms.paymentConfig?.prorationEnabled === true,
          lease.terms.paymentConfig?.roundingMethod ?? "round"
        ),
      }));
      expectedRentInvoices += expected.length;

      const missing: ExpectedRentInvoice[] = [];
      let rentSafe = lifecycleSafe;
      for (const item of expected) {
        const exact = rentInvoices.filter(
          (invoice) => dateKey(new Date(invoice.dueDate)) === dateKey(item.dueDate)
        );
        if (exact.length > 1) {
          rentSafe = false;
          actions.push({
            kind: "manual_review",
            leaseId,
            scope: "rent",
            reason: `Multiple rent invoices exist for ${dateKey(item.dueDate)}`,
          });
          continue;
        }
        if (exact.length === 1) {
          const invoice = exact[0];
          if (
            money(invoice.totalAmount) !== money(item.amount) ||
            !sameId(invoice.tenantId, lease.tenantId) ||
            !sameId(invoice.propertyId, lease.propertyId) ||
            !sameId(invoice.unitId, lease.unitId)
          ) {
            actions.push({
              kind: "manual_review",
              leaseId,
              scope: "rent",
              reason: `Rent invoice for ${dateKey(
                item.dueDate
              )} does not match canonical lease amount or relationships`,
            });
          }
          continue;
        }

        const sameMonth = rentInvoices.some(
          (invoice) =>
            monthKey(new Date(invoice.dueDate)) === monthKey(item.dueDate)
        );
        if (sameMonth) {
          rentSafe = false;
          actions.push({
            kind: "manual_review",
            leaseId,
            scope: "rent",
            reason: `A non-canonical rent invoice already covers ${monthKey(
              item.dueDate
            )}; automatic backfill could double-bill the month`,
          });
          continue;
        }

        missing.push({
          dueDate: dateKey(item.dueDate),
          amount: money(item.amount),
        });
      }
      missingRentInvoices += missing.length;

      if ((lease.terms.paymentConfig?.advancePaymentMonths ?? 0) > 0) {
        rentSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "rent",
          reason:
            "Advance-payment months are configured; consolidated advance billing requires a manual contract decision",
        });
      }
      if (
        leasePayments.some((payment) => payment.type === PaymentType.RENT) &&
        missing.length > 0
      ) {
        rentSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "rent",
          reason:
            "Standalone rent obligations exist; automatic invoice backfill could bill the tenant twice",
        });
      }
      if (
        lease.terms.paymentConfig?.autoGenerateInvoices === false &&
        missing.length > 0
      ) {
        rentSafe = false;
        actions.push({
          kind: "skipped_by_configuration",
          leaseId,
          scope: "rent",
          reason: "Automatic invoice generation is disabled for this lease",
        });
      }
      if (missing.length > 0 && rentSafe) {
        actions.push({
          kind: "generate_rent_schedule",
          leaseId,
          expectedInvoices: missing,
          reason: "Canonical rent periods are missing with no competing obligation evidence",
        });
      }

      const requiredDeposit = money(lease.terms.securityDeposit);
      if (requiredDeposit <= 0) {
        if (depositInvoices.length > 0 || leaseDeposits.length > 0) {
          actions.push({
            kind: "manual_review",
            leaseId,
            scope: "security_deposit",
            reason:
              "Lease terms require no deposit, but a deposit invoice or liability tracker exists",
          });
        }
        continue;
      }
      requiredSecurityDeposits += 1;

      if (depositInvoices.length > 1) {
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "security_deposit",
          reason: "Multiple live security-deposit invoices exist",
        });
        continue;
      }
      if (depositInvoices.length === 1) {
        const invoice = depositInvoices[0];
        if (
          money(invoice.totalAmount) !== requiredDeposit ||
          !sameId(invoice.tenantId, lease.tenantId) ||
          !sameId(invoice.propertyId, lease.propertyId) ||
          !sameId(invoice.unitId, lease.unitId)
        ) {
          actions.push({
            kind: "manual_review",
            leaseId,
            scope: "security_deposit",
            reason:
              "Security-deposit invoice does not match canonical lease amount or relationships",
          });
        }
        continue;
      }

      let depositSafe = lifecycleSafe;
      if (
        leasePayments.some(
          (payment) => payment.type === PaymentType.SECURITY_DEPOSIT
        )
      ) {
        depositSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "security_deposit",
          reason:
            "Standalone security-deposit obligation exists; creating an invoice could double-bill it",
        });
      }
      if (leaseDeposits.length > 1) {
        depositSafe = false;
        actions.push({
          kind: "manual_review",
          leaseId,
          scope: "security_deposit",
          reason: "Multiple live security-deposit liability trackers exist",
        });
      } else if (leaseDeposits.length === 1) {
        const deposit = leaseDeposits[0] as Record<string, any>;
        if (
          money(deposit.amount) !== requiredDeposit ||
          !sameId(deposit.tenantId, lease.tenantId) ||
          !sameId(deposit.propertyId, lease.propertyId) ||
          !sameId(deposit.unitId, lease.unitId) ||
          hasDepositCashEvidence(deposit)
        ) {
          depositSafe = false;
          actions.push({
            kind: "manual_review",
            leaseId,
            scope: "security_deposit",
            reason:
              "Legacy deposit tracker has mismatched terms or cash evidence and cannot be invoiced automatically",
          });
        }
      }
      if (lease.terms.paymentConfig?.autoGenerateInvoices === false) {
        depositSafe = false;
        actions.push({
          kind: "skipped_by_configuration",
          leaseId,
          scope: "security_deposit",
          reason: "Automatic invoice generation is disabled for this lease",
        });
      }
      if (depositSafe) {
        actions.push({
          kind: "generate_security_deposit",
          leaseId,
          expectedAmount: requiredDeposit,
          reason:
            "Required deposit invoice is missing with no competing cash or obligation evidence",
        });
      }
    }

    const safeRentActions = actions.filter(
      (action) => action.kind === "generate_rent_schedule"
    );
    const safeDepositActions = actions.filter(
      (action) => action.kind === "generate_security_deposit"
    );

    return {
      generatedAt: new Date(),
      summary: {
        activeLeases: activeLeases.length,
        expectedRentInvoices,
        liveRentInvoices,
        missingRentInvoices,
        safeRentLeases: safeRentActions.length,
        safeRentInvoices: safeRentActions.reduce(
          (sum, action) => sum + action.expectedInvoices.length,
          0
        ),
        requiredSecurityDeposits,
        liveSecurityDepositInvoices,
        safeSecurityDepositInvoices: safeDepositActions.length,
        manualReviewRequired: actions.filter(
          (action) => action.kind === "manual_review"
        ).length,
        skippedByConfiguration: actions.filter(
          (action) => action.kind === "skipped_by_configuration"
        ).length,
      },
      actions,
    };
  }

  async applyWithSnapshot(executedBy: string): Promise<{
    runId: string;
    inspection: LeaseBillingReconciliationInspection;
    results: Array<{
      kind: "generate_rent_schedule" | "generate_security_deposit";
      leaseId: string;
      success: boolean;
      createdInvoiceIds: string[];
      error?: string;
    }>;
  }> {
    const inspection = await this.inspect();
    const safeActions = inspection.actions.filter(
      (
        action
      ): action is Extract<
        LeaseBillingReconciliationAction,
        { kind: "generate_rent_schedule" | "generate_security_deposit" }
      > =>
        action.kind === "generate_rent_schedule" ||
        action.kind === "generate_security_deposit"
    );
    const depositLeaseIds = safeActions
      .filter((action) => action.kind === "generate_security_deposit")
      .map((action) => new Types.ObjectId(action.leaseId));
    const beforeSecurityDeposits = (await SecurityDeposit.collection
      .find({ leaseId: { $in: depositLeaseIds }, deletedAt: null })
      .toArray()) as LeaseBillingSnapshot["beforeSecurityDeposits"];
    const beforeDepositIds = new Set(
      beforeSecurityDeposits.map((deposit) => String(deposit._id))
    );

    const runId = new Types.ObjectId().toString();
    const snapshotId = new Types.ObjectId();
    const snapshots = mongoose.connection.db!.collection<LeaseBillingSnapshot>(
      "reconciliation_snapshots"
    );
    await snapshots.insertOne({
      _id: snapshotId,
      runId,
      section: "lease-billing",
      createdAt: new Date(),
      plannedActions: inspection.actions,
      beforeSecurityDeposits,
      createdInvoiceIds: [],
      createdSecurityDepositIds: [],
      result: { executedBy },
    });

    const createdInvoiceIds: Types.ObjectId[] = [];
    const createdSecurityDepositIds: Types.ObjectId[] = [];
    const results: Array<{
      kind: "generate_rent_schedule" | "generate_security_deposit";
      leaseId: string;
      success: boolean;
      createdInvoiceIds: string[];
      error?: string;
    }> = [];

    try {
      for (const action of safeActions) {
      let actionCreatedInvoiceIds: string[] = [];
      try {
        const lease = await Lease.findById(action.leaseId).select(
          "terms status"
        );
        if (!lease || lease.status !== LeaseStatus.ACTIVE) {
          throw new Error("Lease is no longer active");
        }
        const result = await autoInvoiceGenerationService.generateInvoicesForLease(
          action.leaseId,
          {
            generateOnLeaseCreation: true,
            generateMonthlyRent: action.kind === "generate_rent_schedule",
            generateSecurityDeposit:
              action.kind === "generate_security_deposit",
            advanceMonths: 0,
            gracePeriodDays:
              lease.terms.paymentConfig?.lateFeeConfig?.gracePeriodDays ?? 5,
            autoIssue: false,
            autoEmail: false,
          },
          { skipEmail: true }
        );
        actionCreatedInvoiceIds = result.invoiceIds;
        const actionInvoiceIds = result.invoiceIds.map(
          (id) => new Types.ObjectId(id)
        );
        createdInvoiceIds.push(...actionInvoiceIds);
        if (actionInvoiceIds.length > 0) {
          await snapshots.updateOne(
            { _id: snapshotId },
            {
              $addToSet: {
                createdInvoiceIds: { $each: actionInvoiceIds },
              },
            }
          );
        }
        if (!result.success) {
          throw new Error(result.errors.join("; "));
        }

        if (action.kind === "generate_rent_schedule") {
          const created = await Invoice.find({
            _id: { $in: actionInvoiceIds },
            category: InvoiceType.RENT,
          })
            .select("dueDate totalAmount")
            .lean();
          const createdByDate = new Map(
            created.map((invoice) => [
              dateKey(new Date(invoice.dueDate)),
              money(invoice.totalAmount),
            ])
          );
          for (const expected of action.expectedInvoices) {
            const existing = await Invoice.findOne({
              leaseId: action.leaseId,
              category: InvoiceType.RENT,
              dueDate: {
                $gte: new Date(`${expected.dueDate}T00:00:00`),
                $lte: new Date(`${expected.dueDate}T23:59:59.999`),
              },
              status: { $ne: InvoiceStatus.CANCELLED },
              deletedAt: null,
            })
              .select("totalAmount")
              .lean();
            if (!existing || money(existing.totalAmount) !== expected.amount) {
              throw new Error(
                `Expected rent invoice ${expected.dueDate} was not created correctly`
              );
            }
            if (
              createdByDate.has(expected.dueDate) &&
              createdByDate.get(expected.dueDate) !== expected.amount
            ) {
              throw new Error(
                `Created rent amount for ${expected.dueDate} did not match the dry run`
              );
            }
          }
        } else {
          const invoice = await Invoice.findOne({
            leaseId: action.leaseId,
            category: InvoiceType.SECURITY_DEPOSIT,
            status: { $ne: InvoiceStatus.CANCELLED },
            deletedAt: null,
          })
            .select("totalAmount")
            .lean();
          if (!invoice || money(invoice.totalAmount) !== action.expectedAmount) {
            throw new Error(
              "Security-deposit invoice did not match the dry run"
            );
          }
        }
        results.push({
          kind: action.kind,
          leaseId: action.leaseId,
          success: true,
          createdInvoiceIds: actionCreatedInvoiceIds,
        });
      } catch (error) {
        results.push({
          kind: action.kind,
          leaseId: action.leaseId,
          success: false,
          createdInvoiceIds: actionCreatedInvoiceIds,
          error: errorText(error),
        });
      } finally {
        if (action.kind === "generate_security_deposit") {
          const currentDeposits = await SecurityDeposit.find({
            leaseId: action.leaseId,
            deletedAt: null,
          })
            .select("_id")
            .lean();
          const newlyCreated: Types.ObjectId[] = [];
          for (const deposit of currentDeposits) {
            const id = String(deposit._id);
            if (
              !beforeDepositIds.has(id) &&
              !createdSecurityDepositIds.some((value) => String(value) === id)
            ) {
              const objectId = new Types.ObjectId(id);
              createdSecurityDepositIds.push(objectId);
              newlyCreated.push(objectId);
            }
          }
          if (newlyCreated.length > 0) {
            await snapshots.updateOne(
              { _id: snapshotId },
              {
                $addToSet: {
                  createdSecurityDepositIds: { $each: newlyCreated },
                },
              }
            );
          }
        }
      }
      }

      await snapshots.updateOne(
        { _id: snapshotId },
        {
          $set: {
            completedAt: new Date(),
            result: {
              executedBy,
              results,
              createdInvoiceIds,
              createdSecurityDepositIds,
            },
          },
        }
      );
      return { runId, inspection, results };
    } catch (error) {
      await snapshots
        .updateOne(
          { _id: snapshotId, completedAt: { $exists: false } },
          {
            $set: {
              failedAt: new Date(),
              failureReason: errorText(error),
              result: {
                executedBy,
                results,
                createdInvoiceIds,
                createdSecurityDepositIds,
              },
            },
          }
        )
        .catch(() => undefined);
      throw error;
    }
  }

  async rollbackSnapshot(
    runId: string,
    executedBy: string
  ): Promise<{
    removedInvoices: number;
    restoredSecurityDeposits: number;
    removedSecurityDeposits: number;
  }> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new Error("Invalid reconciliation run ID");
    }
    const snapshots = mongoose.connection.db!.collection<LeaseBillingSnapshot>(
      "reconciliation_snapshots"
    );
    const snapshot = await snapshots.findOne({
      runId,
      section: "lease-billing",
    });
    if (!snapshot) throw new Error("Lease-billing snapshot not found");
    if (!snapshot.completedAt) throw new Error("Reconciliation did not complete");
    if (snapshot.rolledBackAt) throw new Error("Snapshot was already rolled back");

    const completedAt = new Date(snapshot.completedAt);
    const changedInvoices = await Invoice.collection.countDocuments({
      _id: { $in: snapshot.createdInvoiceIds },
      updatedAt: { $gt: completedAt },
    });
    const trackedDepositIds = [
      ...snapshot.beforeSecurityDeposits.map((deposit) => deposit._id),
      ...snapshot.createdSecurityDepositIds,
    ];
    const changedDeposits = await SecurityDeposit.collection.countDocuments({
      _id: { $in: trackedDepositIds },
      updatedAt: { $gt: completedAt },
    });
    const linkedPayments = await Payment.countDocuments({
      invoiceId: { $in: snapshot.createdInvoiceIds },
      deletedAt: null,
    });
    if (changedInvoices > 0 || changedDeposits > 0 || linkedPayments > 0) {
      throw new Error(
        "Rollback refused because reconciled billing records changed or received money after the run"
      );
    }

    const invoiceRemoval = await Invoice.collection.deleteMany({
      _id: { $in: snapshot.createdInvoiceIds },
    });
    const depositRemoval = await SecurityDeposit.collection.deleteMany({
      _id: { $in: snapshot.createdSecurityDepositIds },
    });
    let restoredSecurityDeposits = 0;
    for (const deposit of snapshot.beforeSecurityDeposits) {
      const restored = await SecurityDeposit.collection.replaceOne(
        { _id: deposit._id },
        deposit,
        { upsert: true }
      );
      restoredSecurityDeposits += restored.modifiedCount + restored.upsertedCount;
    }

    await snapshots.updateOne(
      { _id: snapshot._id },
      {
        $set: {
          rolledBackAt: new Date(),
          result: {
            ...(snapshot.result as Record<string, unknown>),
            rollback: {
              executedBy,
              removedInvoices: invoiceRemoval.deletedCount,
              restoredSecurityDeposits,
              removedSecurityDeposits: depositRemoval.deletedCount,
            },
          },
        },
      }
    );

    return {
      removedInvoices: invoiceRemoval.deletedCount,
      restoredSecurityDeposits,
      removedSecurityDeposits: depositRemoval.deletedCount,
    };
  }
}

export const leaseBillingReconciliationService =
  new LeaseBillingReconciliationService();
