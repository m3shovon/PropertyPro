/**
 * Controlled lease rent/deposit billing reconciliation.
 *
 * Dry run (default):
 *   pnpm run db:reconcile-lease-billing
 *
 * Apply safe actions after a rollback snapshot is stored:
 *   RECONCILE_APPLY=1 RECONCILE_CONFIRM=LEASE_BILLING \
 *     pnpm run db:reconcile-lease-billing
 *
 * Roll back a run (refuses after any generated record changes or receives cash):
 *   RECONCILE_ROLLBACK_RUN_ID=<run-id> RECONCILE_CONFIRM_ROLLBACK=1 \
 *     pnpm run db:reconcile-lease-billing
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";

const APPLY = process.env.RECONCILE_APPLY === "1";
const APPLY_CONFIRMED = process.env.RECONCILE_CONFIRM === "LEASE_BILLING";
const ROLLBACK_RUN_ID = process.env.RECONCILE_ROLLBACK_RUN_ID?.trim();
const ROLLBACK_CONFIRMED = process.env.RECONCILE_CONFIRM_ROLLBACK === "1";

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  await mongoose.connect(process.env.MONGODB_URI, {
    bufferCommands: false,
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 30000,
  });
  const { leaseBillingReconciliationService } = await import(
    "@/lib/services/lease-billing-reconciliation.service"
  );

  try {
    if (ROLLBACK_RUN_ID) {
      if (!ROLLBACK_CONFIRMED) {
        throw new Error("Rollback requires RECONCILE_CONFIRM_ROLLBACK=1");
      }
      const result = await leaseBillingReconciliationService.rollbackSnapshot(
        ROLLBACK_RUN_ID,
        "cli"
      );
      console.log(
        JSON.stringify(
          { mode: "rollback", runId: ROLLBACK_RUN_ID, ...result },
          null,
          2
        )
      );
      return;
    }

    if (APPLY) {
      if (!APPLY_CONFIRMED) {
        throw new Error("Apply requires RECONCILE_CONFIRM=LEASE_BILLING");
      }
      const result = await leaseBillingReconciliationService.applyWithSnapshot(
        "cli"
      );
      console.log(
        JSON.stringify(
          {
            mode: "apply",
            runId: result.runId,
            summary: result.inspection.summary,
            succeeded: result.results.filter((item) => item.success).length,
            failed: result.results.filter((item) => !item.success),
          },
          null,
          2
        )
      );
      return;
    }

    const inspection = await leaseBillingReconciliationService.inspect();
    console.log(JSON.stringify({ mode: "dry-run", ...inspection }, null, 2));
  } finally {
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    "Lease-billing reconciliation failed:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
});
