/**
 * Reconcile canonical lease Document records with the Lease.documents mirror.
 *
 * Dry run:
 *   pnpm run db:reconcile-lease-documents
 *
 * Apply deterministic repairs after a snapshot is stored:
 *   RECONCILE_APPLY=1 RECONCILE_CONFIRM=LEASE_DOCUMENTS \
 *     pnpm run db:reconcile-lease-documents
 */

import dotenv from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";
import mongoose, { Types } from "mongoose";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const APPLY = process.env.RECONCILE_APPLY === "1";
const CONFIRMED = process.env.RECONCILE_CONFIRM === "LEASE_DOCUMENTS";

type LeaseDocumentAction =
  | {
      kind: "soft_delete_document";
      documentId: Types.ObjectId;
      leaseId: Types.ObjectId;
      reason: string;
    }
  | {
      kind: "normalize_document_url";
      documentId: Types.ObjectId;
      leaseId: Types.ObjectId;
      fileUrl: string;
      reason: string;
    }
  | {
      kind: "sync_lease_mirror";
      leaseId: Types.ObjectId;
      documents: string[];
      reason: string;
    }
  | {
      kind: "manual_review";
      documentId: Types.ObjectId;
      leaseId: Types.ObjectId;
      reason: string;
    };

function sameStringArray(left: unknown, right: string[]): boolean {
  return (
    Array.isArray(left) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function localDocumentExists(fileUrl: string): boolean {
  if (!fileUrl.startsWith("/")) return false;
  const publicRoot = path.resolve(process.cwd(), "public");
  const candidate = path.resolve(publicRoot, fileUrl.slice(1));
  return candidate.startsWith(`${publicRoot}${path.sep}`) && existsSync(candidate);
}

async function inspect() {
  const db = mongoose.connection.db!;
  const documents = await db
    .collection("documents")
    .find({ leaseId: { $exists: true, $ne: null }, deletedAt: null })
    .toArray();
  const leaseIds = [
    ...new Set(documents.map((document) => String(document.leaseId))),
  ].map((id) => new Types.ObjectId(id));
  const leases = await db
    .collection("leases")
    .find({ _id: { $in: leaseIds } })
    .toArray();
  const leaseById = new Map(leases.map((lease) => [String(lease._id), lease]));
  const actions: LeaseDocumentAction[] = [];
  const effectiveUrls = new Map<string, string>();
  const removedDocumentIds = new Set<string>();

  for (const document of documents) {
    const documentId = document._id as Types.ObjectId;
    const leaseId = document.leaseId as Types.ObjectId;
    const lease = leaseById.get(String(leaseId));

    if (!lease || lease.deletedAt) {
      removedDocumentIds.add(String(documentId));
      actions.push({
        kind: "soft_delete_document",
        documentId,
        leaseId,
        reason: "Document is linked to a missing or deleted lease",
      });
      continue;
    }

    const proxyUrl = `/api/tenant/documents/${documentId}/download`;
    if (document.r2ObjectKey) {
      effectiveUrls.set(String(documentId), proxyUrl);
      if (document.fileUrl !== proxyUrl) {
        actions.push({
          kind: "normalize_document_url",
          documentId,
          leaseId,
          fileUrl: proxyUrl,
          reason: "Private R2 document still exposes a legacy direct URL",
        });
      }
      continue;
    }

    if (
      typeof document.fileUrl === "string" &&
      document.fileUrl.startsWith("/") &&
      document.fileUrl !== proxyUrl
    ) {
      if (localDocumentExists(document.fileUrl)) {
        effectiveUrls.set(String(documentId), document.fileUrl);
      } else {
        removedDocumentIds.add(String(documentId));
        actions.push({
          kind: "soft_delete_document",
          documentId,
          leaseId,
          reason: "Legacy local document file is missing",
        });
      }
      continue;
    }

    effectiveUrls.set(String(documentId), document.fileUrl);
    if (document.fileUrl === proxyUrl) {
      actions.push({
        kind: "manual_review",
        documentId,
        leaseId,
        reason: "Proxy document has no R2 object key or recoverable local source",
      });
    }
  }

  for (const lease of leases.filter((item) => !item.deletedAt)) {
    const desired = documents
      .filter(
        (document) =>
          String(document.leaseId) === String(lease._id) &&
          !removedDocumentIds.has(String(document._id))
      )
      .sort(
        (left, right) =>
          new Date(left.createdAt || 0).getTime() -
          new Date(right.createdAt || 0).getTime()
      )
      .map((document) => effectiveUrls.get(String(document._id)))
      .filter((value): value is string => Boolean(value));

    if (!sameStringArray(lease.documents || [], desired)) {
      actions.push({
        kind: "sync_lease_mirror",
        leaseId: lease._id as Types.ObjectId,
        documents: desired,
        reason: "Lease document mirror differs from canonical live documents",
      });
    }
  }

  return {
    generatedAt: new Date(),
    summary: {
      liveLeaseDocuments: documents.length,
      deterministicRepairs: actions.filter(
        (action) => action.kind !== "manual_review"
      ).length,
      manualReviewRequired: actions.filter(
        (action) => action.kind === "manual_review"
      ).length,
    },
    actions,
  };
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  if (APPLY && !CONFIRMED) {
    throw new Error("Apply requires RECONCILE_CONFIRM=LEASE_DOCUMENTS");
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    bufferCommands: false,
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 30000,
  });

  try {
    const inspection = await inspect();
    if (!APPLY) {
      console.log(JSON.stringify({ mode: "dry-run", ...inspection }, null, 2));
      return;
    }

    const db = mongoose.connection.db!;
    const deterministic = inspection.actions.filter(
      (action) => action.kind !== "manual_review"
    );
    const documentIds = deterministic
      .filter(
        (action): action is Extract<
          LeaseDocumentAction,
          { kind: "soft_delete_document" | "normalize_document_url" }
        > =>
          action.kind === "soft_delete_document" ||
          action.kind === "normalize_document_url"
      )
      .map((action) => action.documentId);
    const affectedLeaseIds = [
      ...new Set(deterministic.map((action) => String(action.leaseId))),
    ].map((id) => new Types.ObjectId(id));
    const runId = new Types.ObjectId().toString();
    const snapshotId = new Types.ObjectId();
    const snapshots = db.collection("reconciliation_snapshots");
    await snapshots.insertOne({
      _id: snapshotId,
      runId,
      section: "lease-documents",
      createdAt: new Date(),
      plannedActions: inspection.actions,
      documents: await db
        .collection("documents")
        .find({ _id: { $in: documentIds } })
        .toArray(),
      leases: await db
        .collection("leases")
        .find({ _id: { $in: affectedLeaseIds } })
        .toArray(),
    });

    try {
      for (const action of deterministic) {
        if (action.kind === "soft_delete_document") {
          await db.collection("documents").updateOne(
            { _id: action.documentId, deletedAt: null },
            { $set: { deletedAt: new Date(), updatedAt: new Date() } }
          );
        } else if (action.kind === "normalize_document_url") {
          await db.collection("documents").updateOne(
            { _id: action.documentId, deletedAt: null },
            { $set: { fileUrl: action.fileUrl, updatedAt: new Date() } }
          );
        } else if (action.kind === "sync_lease_mirror") {
          await db.collection("leases").updateOne(
            { _id: action.leaseId, deletedAt: null },
            { $set: { documents: action.documents, updatedAt: new Date() } }
          );
        }
      }
      await snapshots.updateOne(
        { _id: snapshotId },
        { $set: { completedAt: new Date(), result: inspection.summary } }
      );
      console.log(
        JSON.stringify(
          { mode: "apply", runId, ...inspection.summary },
          null,
          2
        )
      );
    } catch (error) {
      await snapshots.updateOne(
        { _id: snapshotId },
        {
          $set: {
            failedAt: new Date(),
            failureReason:
              error instanceof Error ? error.message : String(error),
          },
        }
      );
      throw error;
    }
  } finally {
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    "Lease-document reconciliation failed:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
});
