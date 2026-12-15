export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import type { NextRequest } from "next/server";

import {
  createErrorResponse,
  createSuccessResponse,
  type AuthenticatedAccessUser,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { getBackupSecret } from "@/lib/backups/backup-policy";
import {
  createRestoreTicket,
  getMaxRestoreUploadBytes,
  RESTORE_CONFIRMATION,
  RESTORE_TICKET_TTL_MS,
} from "@/lib/backups/database-restore-policy";
import { getActiveBackupOperation } from "@/lib/backups/operation-lock";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 3;
const requestHistory = new Map<string, number[]>();

function allowRequest(userId: string): boolean {
  const now = Date.now();
  const recent = (requestHistory.get(userId) || []).filter(
    (timestamp) => timestamp > now - WINDOW_MS,
  );
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    requestHistory.set(userId, recent);
    return false;
  }
  recent.push(now);
  requestHistory.set(userId, recent);
  return true;
}

export const POST = withPermissionAndDB("backup_restore")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return createErrorResponse("Cross-site restore requests are not allowed", 403);
    }

    let body: { confirmation?: unknown; fileName?: unknown; fileSize?: unknown };
    try {
      body = await request.json();
    } catch {
      return createErrorResponse("A JSON confirmation is required", 400);
    }

    if (body.confirmation !== RESTORE_CONFIRMATION) {
      return createErrorResponse(
        `Type ${RESTORE_CONFIRMATION} exactly to authorize the restore`,
        400,
      );
    }
    if (
      typeof body.fileName !== "string" ||
      !body.fileName.toLowerCase().endsWith(".zip") ||
      !Number.isSafeInteger(body.fileSize) ||
      (body.fileSize as number) <= 0
    ) {
      return createErrorResponse("Select a valid database backup ZIP", 400);
    }

    const maxUploadBytes = getMaxRestoreUploadBytes();
    if ((body.fileSize as number) > maxUploadBytes) {
      return createErrorResponse(
        `The selected file exceeds the ${Math.floor(maxUploadBytes / 1024 / 1024)} MB restore limit`,
        413,
      );
    }
    const activeOperation = getActiveBackupOperation();
    if (activeOperation) {
      return createErrorResponse(
        activeOperation.kind === "restore"
          ? "A database restore is already in progress"
          : "Wait for the active backup download to finish before restoring",
        409,
      );
    }
    if (!allowRequest(user.id)) {
      return createErrorResponse(
        "Too many restore attempts. Wait a few minutes and try again.",
        429,
      );
    }

    try {
      return createSuccessResponse({
        uploadUrl: "/api/backups/restore",
        ticket: createRestoreTicket(
          user.id,
          body.fileSize as number,
          getBackupSecret(),
        ),
        expiresInSeconds: RESTORE_TICKET_TTL_MS / 1000,
        maxUploadBytes,
      });
    } catch (error) {
      console.error("Failed to issue database restore ticket:", error);
      return createErrorResponse(
        "Secure database restore is not configured on this server",
        503,
      );
    }
  },
);
