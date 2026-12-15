import type { NextRequest } from "next/server";
import mongoose from "mongoose";
import type { Db } from "mongodb";

import type { AuthenticatedAccessUser } from "@/lib/api-utils";
import { createBackupArchive } from "./backup-stream";
import { getBackupFilename, type BackupType } from "./backup-policy";
import { auditService } from "@/lib/audit-service";
import {
  AuditAction,
  AuditCategory,
  AuditSeverity,
} from "@/models/AuditLog";
import {
  beginBackupOperation,
  getActiveBackupOperation,
} from "./operation-lock";

export function getActiveBackup(): { userId: string; type: BackupType } | null {
  const operation = getActiveBackupOperation();
  return operation?.kind === "backup"
    ? { userId: operation.userId, type: operation.type }
    : null;
}

export async function createBackupDownloadResponse(options: {
  type: BackupType;
  user: AuthenticatedAccessUser;
  request: NextRequest;
}): Promise<Response> {
  const { type, user, request } = options;
  const releaseOperation = beginBackupOperation({
    kind: "backup",
    userId: user.id,
    type,
  });
  if (!releaseOperation) {
    const activeOperation = getActiveBackupOperation();
    return Response.json(
      {
        success: false,
        error:
          activeOperation?.kind === "restore"
            ? "A database restore is in progress. Wait for it to finish."
            : `A ${activeOperation?.type || "database"} backup is already being generated. Wait for it to finish.`,
      },
      { status: 409 },
    );
  }

  const db = mongoose.connection.db;
  if (!db) {
    releaseOperation();
    return Response.json(
      { success: false, error: "Database connection is not ready" },
      { status: 503 },
    );
  }

  try {
    await auditService.logEvent(
      {
        category: AuditCategory.DATA_EXPORT,
        action: AuditAction.BULK_EXPORT,
        severity: AuditSeverity.HIGH,
        description: `${
          type === "database" ? "Database" : "Full application"
        } backup download started`,
        resourceType: "backup",
        details: { type, format: "zip" },
        tags: ["backup", "download", type],
        complianceFlags: ["sensitive_data_export"],
      },
      auditService.extractContextFromRequest(request, user),
    );
  } catch (error) {
    console.error("Failed to audit backup download:", error);
  }

  const { archive, body, completion } = createBackupArchive(
    type,
    db as unknown as Db,
    request.signal,
  );
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseOperation();
  };
  archive.once("end", release);
  archive.once("close", release);
  archive.once("error", release);
  void completion.catch((error) => {
    console.error(`${type} backup generation failed:`, error);
    release();
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${getBackupFilename(type)}"`,
      "Cache-Control": "private, no-store, no-cache, max-age=0, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
