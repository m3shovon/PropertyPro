export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 1800;

import type { NextRequest } from "next/server";
import mongoose from "mongoose";
import type { Db } from "mongodb";

import {
  createErrorResponse,
  createSuccessResponse,
  type AuthenticatedAccessUser,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { auditService } from "@/lib/audit-service";
import { getBackupSecret } from "@/lib/backups/backup-policy";
import {
  DatabaseRestoreError,
  restoreDatabaseBackup,
} from "@/lib/backups/database-restore";
import {
  getMaxRestoreUploadBytes,
  verifyRestoreTicket,
} from "@/lib/backups/database-restore-policy";
import {
  beginBackupOperation,
  getActiveBackupOperation,
} from "@/lib/backups/operation-lock";
import { clearCachesAfterDatabaseRestore } from "@/lib/backups/post-restore";
import { AuditAction, AuditCategory, AuditSeverity } from "@/models/AuditLog";

const consumedTickets = new Map<string, number>();

function consumeTicket(ticket: string): boolean {
  const now = Date.now();
  for (const [value, expiresAt] of consumedTickets) {
    if (expiresAt <= now) consumedTickets.delete(value);
  }
  if (consumedTickets.has(ticket)) return false;
  consumedTickets.set(ticket, now + 5 * 60 * 1000);
  return true;
}

export const PUT = withPermissionAndDB("backup_restore")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return createErrorResponse("Cross-site restore requests are not allowed", 403);
    }
    if (!request.body) return createErrorResponse("A backup ZIP is required", 400);

    const contentType = request.headers.get("content-type")?.split(";")[0].trim();
    if (
      contentType !== "application/zip" &&
      contentType !== "application/x-zip-compressed" &&
      contentType !== "application/octet-stream"
    ) {
      return createErrorResponse("The restore upload must be a ZIP file", 415);
    }

    const declaredSize = Number(request.headers.get("x-restore-size"));
    const contentLengthHeader = request.headers.get("content-length");
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : null;
    const maxUploadBytes = getMaxRestoreUploadBytes();
    if (
      !Number.isSafeInteger(declaredSize) ||
      declaredSize <= 0 ||
      declaredSize > maxUploadBytes ||
      (contentLength !== null && contentLength !== declaredSize)
    ) {
      return createErrorResponse("The backup upload size is missing or exceeds the limit", 413);
    }

    const ticket = request.headers.get("x-restore-ticket") || "";
    let validTicket = false;
    try {
      validTicket = verifyRestoreTicket(
        ticket,
        user.id,
        declaredSize,
        getBackupSecret(),
      );
    } catch {
      validTicket = false;
    }
    if (!validTicket || !consumeTicket(ticket)) {
      return createErrorResponse("This restore ticket is invalid, expired, or already used", 403);
    }

    const releaseOperation = beginBackupOperation({
      kind: "restore",
      userId: user.id,
    });
    if (!releaseOperation) {
      const active = getActiveBackupOperation();
      return createErrorResponse(
        active?.kind === "restore"
          ? "A database restore is already in progress"
          : "Wait for the active backup download to finish before restoring",
        409,
      );
    }

    const db = mongoose.connection.db as unknown as Db | undefined;
    if (!db) {
      releaseOperation();
      return createErrorResponse("Database connection is not ready", 503);
    }

    const auditContext = auditService.extractContextFromRequest(request, user);
    try {
      await auditService
        .logEvent(
          {
            category: AuditCategory.DATA_IMPORT,
            action: AuditAction.RESTORE,
            severity: AuditSeverity.CRITICAL,
            description: "Database restore upload started",
            resourceType: "database_backup",
            details: { compressedBytes: declaredSize },
            tags: ["backup", "restore", "database"],
            complianceFlags: ["database_replacement"],
          },
          auditContext,
        )
        .catch((error) => console.error("Failed to audit restore start:", error));

      const summary = await restoreDatabaseBackup({
        db,
        body: request.body,
        expectedCompressedBytes: declaredSize,
        maxCompressedBytes: maxUploadBytes,
        signal: request.signal,
      });
      clearCachesAfterDatabaseRestore();

      await auditService
        .logEvent(
          {
            category: AuditCategory.DATA_IMPORT,
            action: AuditAction.RESTORE,
            severity: AuditSeverity.CRITICAL,
            description: "Database restore completed successfully",
            resourceType: "database_backup",
            details: summary,
            tags: ["backup", "restore", "database", "completed"],
            complianceFlags: ["database_replacement"],
          },
          auditContext,
        )
        .catch((error) => console.error("Failed to audit restore completion:", error));

      return createSuccessResponse(
        summary,
        "Database restored. Sign in again using an account from the restored backup.",
      );
    } catch (error) {
      const status =
        error instanceof DatabaseRestoreError ? error.statusCode : 500;
      const message =
        error instanceof Error ? error.message : "Database restore failed";
      await auditService
        .logEvent(
          {
            category: AuditCategory.DATA_IMPORT,
            action: AuditAction.RESTORE,
            severity: AuditSeverity.CRITICAL,
            description: "Database restore failed",
            resourceType: "database_backup",
            details: { error: message },
            tags: ["backup", "restore", "database", "failed"],
            complianceFlags: ["database_replacement"],
          },
          auditContext,
        )
        .catch((auditError) =>
          console.error("Failed to audit restore failure:", auditError),
        );
      return createErrorResponse(message, status);
    } finally {
      releaseOperation();
    }
  },
);
