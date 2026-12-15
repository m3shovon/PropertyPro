/**
 * PropertyPro - Notification Dispatch Preview
 *
 * Runs the automated-notification dispatcher in dry-run mode and returns what
 * it *would* send right now. Nothing is transmitted and no schedule slot is
 * consumed, so an admin can safely check a policy change before the next cron
 * pass acts on it.
 *
 * The cron endpoint itself is guarded by CRON_SECRET and is not callable from
 * the browser; this is the admin-authenticated equivalent, limited to preview.
 */

export const dynamic = "force-dynamic";

import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  handleApiError,
} from "@/lib/api-utils";
import { ensureCommunicationLogIndexes } from "@/models/CommunicationLog";
import { notificationDispatchService } from "@/lib/services/notification-dispatch.service";

export const POST = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      await ensureCommunicationLogIndexes();
      const result = await notificationDispatchService.run({ dryRun: true });
      return createSuccessResponse({ result });
    } catch (error) {
      console.error("POST /api/settings/notification-policy/preview error:", error);
      return handleApiError(error);
    }
  }
);
