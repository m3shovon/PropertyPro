/**
 * PropertyPro - Finance Transactions API Route
 * GET /api/accounting/transactions
 *
 * Default: settled bank-level movements.
 * view=payments: Payment records plus their canonical refund movements for
 * operational audit/reconciliation.
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { UserRole } from "@/types";
import {
  type AuthenticatedAccessUser,
  createErrorResponse,
  createSuccessResponse,
  handleApiError,
  withAccessAndDB,
} from "@/lib/api-utils";
import { transactionService } from "@/lib/services/transaction.service";
import { tenantScopeIds } from "@/lib/tenant-utils";
import { parseTransactionQuery } from "@/lib/transactions/transaction-algorithms";

const TRANSACTION_READ_ACCESS = {
  // A tenant receives role-based access to their own statement. Staff and
  // custom roles must carry an explicit financial permission.
  roles: [UserRole.TENANT],
  permissions: [
    "financial_management",
    "financial_reports",
    "payment_processing",
  ],
  match: "any" as const,
};

interface TransactionRouteContext {
  tenantIdentityIds?: Types.ObjectId[];
}

export const GET = withAccessAndDB(TRANSACTION_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    context?: TransactionRouteContext,
  ) => {
    try {
      const parsed = parseTransactionQuery(request.nextUrl.searchParams);
      if (!parsed.success) {
        return createErrorResponse(parsed.error, 400);
      }

      const {
        page,
        limit,
        search,
        type,
        category,
        propertyId,
        startDate,
        endDate,
        sortBy,
        sortOrder,
        paymentRecordsView,
      } = parsed.data;

      const params = {
        page,
        limit,
        search,
        type,
        category,
        propertyId,
        tenantId: undefined as string | string[] | undefined,
        startDate,
        endDate,
        sortBy,
        sortOrder,
        bankOnly: !paymentRecordsView,
        sourceType: paymentRecordsView ? ("payment" as const) : undefined,
      };

      if (user.isTenant) {
        params.tenantId = tenantScopeIds(
          context?.tenantIdentityIds,
          user.id,
        ).map((id) => id.toString());
      }

      const result = await transactionService.getUnifiedTransactions(params);

      return createSuccessResponse(
        {
          transactions: result.transactions,
          summary: result.summary,
        },
        "Transactions retrieved successfully",
        result.pagination,
      );
    } catch (error) {
      console.error("[Transactions API] Error:", error);
      return handleApiError(error, "Failed to fetch transactions");
    }
  },
);
