export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 900;

import type { NextRequest } from "next/server";

import {
  createErrorResponse,
  type AuthenticatedAccessUser,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  getBackupSecret,
  isBackupType,
  verifyBackupTicket,
} from "@/lib/backups/backup-policy";
import { createBackupDownloadResponse } from "@/lib/backups/backup-download";

interface RouteContext {
  params: Promise<{ type: string }>;
}

export const POST = withPermissionAndDB("backup_restore")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    context: RouteContext,
  ) => {
    const { type: rawType } = await context.params;
    if (!isBackupType(rawType)) {
      return createErrorResponse("Unknown backup type", 404);
    }

    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return createErrorResponse("Cross-site backup requests are not allowed", 403);
    }

    let ticket = "";
    try {
      const formData = await request.formData();
      const value = formData.get("ticket");
      ticket = typeof value === "string" ? value : "";
    } catch {
      return createErrorResponse("A backup ticket is required", 400);
    }

    let validTicket = false;
    try {
      validTicket = verifyBackupTicket(
        ticket,
        user.id,
        rawType,
        getBackupSecret(),
      );
    } catch {
      validTicket = false;
    }
    if (!validTicket) {
      return createErrorResponse("This backup ticket is invalid or has expired", 403);
    }

    return createBackupDownloadResponse({
      type: rawType,
      user,
      request,
    });
  },
);
