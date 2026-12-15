/**
 * PropertyPro - Payment Sync Migration API
 *
 * The April-era "payment sync enhancement" migration is RETIRED: its up()
 * re-created the unique {leaseId, type, dueDate} payment index that the
 * invoice-based billing paradigm deliberately dropped (receipts must allow two
 * same-day payments), and its isNeeded() reported "migration required" for any
 * pre-paradigm data. Index management is now automatic at connection time
 * (ensurePaymentIndexes / ensureInvoiceIndexes), and data migration is CLI-only:
 *   1. pnpm tsx src/scripts/migrate-obligations-to-invoices.ts  (MIGRATE_APPLY=1)
 *   2. RECONCILE_APPLY=1 pnpm db:reconcile
 *
 * Only PATCH (validate/fix lease payment sync via the current synchronizer)
 * remains functional.
 */

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";

const CLI_RUNBOOK = [
  "Schema indexes are managed automatically at connection time — no admin action needed.",
  "To migrate legacy obligation data: MIGRATE_APPLY=1 pnpm tsx src/scripts/migrate-obligations-to-invoices.ts",
  "Then reconcile: RECONCILE_APPLY=1 pnpm db:reconcile",
];

// ============================================================================
// GET /api/admin/migrate/payment-sync - Check migration status
// ============================================================================

export const GET = withPermissionAndDB("system_settings")(async (
  user: AuthenticatedAccessUser,
) => {
  try {
    return createSuccessResponse({
      migrationNeeded: false,
      status: "retired",
      message:
        "The payment-sync enhancement migration has been retired; it predates the invoice-based billing paradigm.",
      recommendations: CLI_RUNBOOK,
      timestamp: new Date(),
      checkedBy: user.id,
    });
  } catch (error) {
    return handleApiError(error, "Failed to check migration status");
  }
});

// ============================================================================
// POST /api/admin/migrate/payment-sync - Retired
// ============================================================================

export const POST = withPermissionAndDB("system_settings")(async () => {
  return createErrorResponse(
    `This migration has been retired — running it would re-create an index the current billing paradigm removed. ${CLI_RUNBOOK.join(" ")}`,
    410,
  );
});

// ============================================================================
// PATCH /api/admin/migrate/payment-sync - Validate migration results
// ============================================================================

export const PATCH = withPermissionAndDB("system_settings")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const body = await request.json();
    const { validateOnly = true, fixIssues = false } = body ?? {};

    // Import the synchronizer for validation
    const { leasePaymentSynchronizer } =
      await import("@/lib/services/lease-payment-synchronizer.service");

    // Get all leases to validate
    const mongoose = await import("mongoose");
    const leases = await mongoose.default
      .model("Lease")
      .find({ deletedAt: null })
      .select("_id")
      .limit(100); // Limit for performance

    const validationResults = [];
    let totalIssues = 0;
    let fixedIssues = 0;

    for (const lease of leases) {
      try {
        const validation =
          await leasePaymentSynchronizer.validateLeasePaymentConsistency(
            lease._id.toString(),
          );

        if (!validation.isValid) {
          totalIssues += validation.errors.length;

          validationResults.push({
            leaseId: lease._id.toString(),
            isValid: false,
            errors: validation.errors,
            warnings: validation.warnings,
          });

          // Attempt to fix if requested
          if (fixIssues && !validateOnly) {
            try {
              const syncResult =
                await leasePaymentSynchronizer.syncLeaseWithPayments(
                  lease._id.toString(),
                  { forceSync: true },
                );

              if (syncResult.success) {
                fixedIssues++;
              }
            } catch (fixError) {
              console.error(`Failed to fix lease ${lease._id}:`, fixError);
            }
          }
        } else {
          validationResults.push({
            leaseId: lease._id.toString(),
            isValid: true,
            errors: [],
            warnings: validation.warnings,
          });
        }
      } catch (error) {
        validationResults.push({
          leaseId: lease._id.toString(),
          isValid: false,
          errors: [
            `Validation failed: ${
              error instanceof Error ? error.message : "Unknown error"
            }`,
          ],
          warnings: [],
        });
      }
    }

    const summary = {
      totalLeasesChecked: leases.length,
      validLeases: validationResults.filter((r) => r.isValid).length,
      invalidLeases: validationResults.filter((r) => !r.isValid).length,
      totalIssues,
      fixedIssues,
      validationResults: validateOnly
        ? validationResults.filter((r) => !r.isValid)
        : validationResults,
    };

    return createSuccessResponse({
      summary,
      validateOnly,
      fixIssues,
      validatedBy: user.id,
      validatedAt: new Date(),
      recommendations:
        summary.invalidLeases > 0
          ? [
              `Found ${summary.invalidLeases} leases with synchronization issues`,
              "Consider running with fixIssues: true to attempt automatic fixes",
              "Review validation errors for manual intervention needs",
            ]
          : [
              "All validated leases are synchronized correctly",
              "Payment synchronization system is working properly",
            ],
    });
  } catch (error) {
    return handleApiError(error, "Failed to validate migration results");
  }
});
