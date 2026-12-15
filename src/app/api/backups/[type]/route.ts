export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import type { NextRequest } from "next/server";

import {
  createErrorResponse,
  createSuccessResponse,
  type AuthenticatedAccessUser,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  createBackupTicket,
  getBackupSecret,
  isBackupType,
  type BackupType,
} from "@/lib/backups/backup-policy";

interface RouteContext {
  params: Promise<{ type: string }>;
}

const TICKET_WINDOW_MS = 10 * 60 * 1000;
const MAX_TICKETS_PER_WINDOW = 5;
const ticketHistory = new Map<string, number[]>();

async function resolveType(context: RouteContext): Promise<BackupType | null> {
  const { type } = await context.params;
  return isBackupType(type) ? type : null;
}

function canIssueTicket(userId: string): boolean {
  const now = Date.now();
  const recent = (ticketHistory.get(userId) || []).filter(
    (timestamp) => timestamp > now - TICKET_WINDOW_MS,
  );
  if (recent.length >= MAX_TICKETS_PER_WINDOW) {
    ticketHistory.set(userId, recent);
    return false;
  }
  recent.push(now);
  ticketHistory.set(userId, recent);
  return true;
}

export const POST = withPermissionAndDB("backup_restore")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    context: RouteContext,
  ) => {
    const type = await resolveType(context);
    if (!type) return createErrorResponse("Unknown backup type", 404);

    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return createErrorResponse("Cross-site backup requests are not allowed", 403);
    }

    let body: { confirmation?: unknown };
    try {
      body = await request.json();
    } catch {
      return createErrorResponse("A JSON confirmation is required", 400);
    }

    const requiredConfirmation =
      type === "database" ? "BACKUP_DATABASE" : "BACKUP_APPLICATION";
    if (body.confirmation !== requiredConfirmation) {
      return createErrorResponse("Backup confirmation did not match", 400);
    }

    if (!canIssueTicket(user.id)) {
      return createErrorResponse(
        "Too many backup requests. Wait a few minutes and try again.",
        429,
      );
    }

    try {
      return createSuccessResponse({
        downloadUrl: `/api/backups/${type}/download`,
        ticket: createBackupTicket(user.id, type, getBackupSecret()),
        expiresInSeconds: 120,
      });
    } catch (error) {
      console.error("Failed to issue backup ticket:", error);
      return createErrorResponse(
        "Secure backup downloads are not configured on this server",
        503,
      );
    }
  },
);
