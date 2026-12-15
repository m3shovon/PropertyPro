/**
 * PropertyPro - Automated Notification Cron
 *
 * Drives every automated tenant notice: rent reminders, overdue notices and
 * lease-expiry notices. Schedule it hourly — the dispatcher decides which
 * notices are actually due, so running it more often is harmless and running it
 * late is caught up within the configured backfill grace window.
 *
 *   0 * * * *  curl -sS -H "Authorization: Bearer $CRON_SECRET" \
 *                https://your-app/api/cron/notifications
 *
 * Pass `?dryRun=1` to preview the run without sending anything or consuming any
 * schedule slots.
 *
 * This endpoint exists because the notices used to be driven by a setInterval
 * started inside the Next.js process. That timer ran once per app instance and
 * kept its "already sent" state in memory, so every worker re-sent the same
 * overdue notice and every restart reset the schedule.
 */

import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ensureCommunicationLogIndexes } from "@/models/CommunicationLog";
import { notificationDispatchService } from "@/lib/services/notification-dispatch.service";
import { withRunLock } from "@/lib/notifications/run-lock";
import {
  NOTIFICATION_DISPATCH_JOB,
  recordJobRun,
} from "@/lib/notifications/run-heartbeat";

export const dynamic = "force-dynamic";

/** Long enough for a large batch, short enough that a dead run frees itself. */
const LOCK_TTL_MS = 15 * 60 * 1000;

export async function GET(request: Request) {
  try {
    // Same guard as the other cron routes: this endpoint sends real email, so
    // it must never be publicly triggerable.
    const secret = process.env.CRON_SECRET;
    if (!secret && process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { success: false, error: "CRON_SECRET is not configured" },
        { status: 503 }
      );
    }
    if (secret) {
      const auth = request.headers.get("authorization");
      if (auth !== `Bearer ${secret}`) {
        return NextResponse.json(
          { success: false, error: "Unauthorized" },
          { status: 401 }
        );
      }
    }

    await connectDB();

    // The dedupe guarantee rests entirely on the unique index; make sure it is
    // built before the first dispatch on a fresh install.
    await ensureCommunicationLogIndexes();

    const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";

    // One dispatcher at a time across every instance. A second caller returns
    // immediately rather than racing the first — the reservation layer would
    // catch duplicates anyway, but not racing avoids the wasted work.
    const lock = await withRunLock("notification-dispatch", LOCK_TTL_MS, () =>
      notificationDispatchService.run({ dryRun: dryRun || undefined })
    );

    if (!lock.acquired) {
      return NextResponse.json({
        success: true,
        message: "Another notification run is already in progress",
        data: { skipped: true },
      });
    }

    // Prove the scheduler is wired up, even on a run with nothing to send.
    // Without this the settings screen cannot tell "no notices were due" from
    // "no cron was ever configured".
    await recordJobRun(NOTIFICATION_DISPATCH_JOB, {
      dryRun: !!lock.result?.dryRun,
      emailsSent:
        (lock.result?.payments.emailsSent ?? 0) +
        (lock.result?.leaseExpiry.emailsSent ?? 0),
      emailsFailed:
        (lock.result?.payments.emailsFailed ?? 0) +
        (lock.result?.leaseExpiry.emailsFailed ?? 0),
      reason: lock.result?.reason,
    });

    return NextResponse.json({
      success: true,
      message: "Notification dispatch completed",
      data: lock.result,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("Error in notifications cron:", error);
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
