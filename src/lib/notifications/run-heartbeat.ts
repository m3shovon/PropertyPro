import mongoose from "mongoose";

/**
 * PropertyPro - Dispatcher heartbeat
 *
 * Records that the notification cron actually ran, and what it did.
 *
 * This exists because the failure mode of a cron-driven pipeline is silence:
 * if nobody wires up the scheduled request, the app looks healthy, the settings
 * page shows automations "enabled", and not one tenant ever hears from it. The
 * communication log cannot stand in for this — a run that had nothing to send
 * writes no rows, so an empty log is indistinguishable from a cron that was
 * never configured.
 *
 * Stored as a single row per job rather than a history: the question this
 * answers is "is the scheduler alive", not "what happened last Tuesday".
 */

const COLLECTION = "job_heartbeats";

export const NOTIFICATION_DISPATCH_JOB = "notification-dispatch";

export interface JobHeartbeat {
  _id: string;
  lastRunAt: Date;
  lastSuccessAt?: Date;
  /** Compact summary of the last run, for the settings screen. */
  lastSummary?: {
    dryRun: boolean;
    emailsSent: number;
    emailsFailed: number;
    reason?: string;
  };
}

function heartbeats() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  return db.collection<JobHeartbeat>(COLLECTION);
}

export async function recordJobRun(
  job: string,
  summary: JobHeartbeat["lastSummary"],
  now: Date = new Date()
): Promise<void> {
  const set: Partial<JobHeartbeat> = { lastRunAt: now, lastSummary: summary };
  // A dry run proves the scheduler is alive but delivers nothing, so it counts
  // as a run and not as a success.
  if (!summary?.dryRun) set.lastSuccessAt = now;

  await heartbeats()
    .updateOne({ _id: job }, { $set: set }, { upsert: true })
    .catch((error) => {
      // Never let bookkeeping fail a dispatch that already happened.
      console.error(`Failed to record heartbeat for ${job}:`, error);
    });
}

export async function getJobHeartbeat(
  job: string
): Promise<JobHeartbeat | null> {
  try {
    return await heartbeats().findOne({ _id: job });
  } catch {
    return null;
  }
}
