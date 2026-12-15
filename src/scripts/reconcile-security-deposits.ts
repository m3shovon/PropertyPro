/**
 * Controlled security-deposit reconciliation.
 *
 * Dry run (default):
 *   npm run db:reconcile-deposits
 *
 * Apply safe links/projections and flag evidence gaps. A database rollback
 * snapshot is written before any deposit changes:
 *   RECONCILE_APPLY=1 RECONCILE_CONFIRM=SECURITY_DEPOSITS \
 *     npm run db:reconcile-deposits
 *
 * Roll back a completed run (refuses if a touched deposit changed later):
 *   RECONCILE_ROLLBACK_RUN_ID=<run-id> RECONCILE_CONFIRM_ROLLBACK=1 \
 *     npm run db:reconcile-deposits
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";
import { securityDepositReconciliationService } from "@/lib/services/security-deposit-reconciliation.service";

const APPLY = process.env.RECONCILE_APPLY === "1";
const APPLY_CONFIRMED = process.env.RECONCILE_CONFIRM === "SECURITY_DEPOSITS";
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

  try {
    if (ROLLBACK_RUN_ID) {
      if (!ROLLBACK_CONFIRMED) {
        throw new Error("Rollback requires RECONCILE_CONFIRM_ROLLBACK=1");
      }
      const result =
        await securityDepositReconciliationService.rollbackSnapshot(
          ROLLBACK_RUN_ID,
          "cli",
        );
      console.log(
        JSON.stringify(
          { mode: "rollback", runId: ROLLBACK_RUN_ID, ...result },
          null,
          2,
        ),
      );
      return;
    }

    if (APPLY) {
      if (!APPLY_CONFIRMED) {
        throw new Error("Apply requires RECONCILE_CONFIRM=SECURITY_DEPOSITS");
      }
      const result =
        await securityDepositReconciliationService.applyWithSnapshot("cli");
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
          2,
        ),
      );
      return;
    }

    const inspection = await securityDepositReconciliationService.inspect();
    console.log(JSON.stringify({ mode: "dry-run", ...inspection }, null, 2));
  } finally {
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    "Security-deposit reconciliation failed:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
