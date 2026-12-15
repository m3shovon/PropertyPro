import { Expense, Payment, SecurityDeposit } from "@/models";
import PaymentRefund from "@/models/PaymentRefund";
import { ExpenseStatus } from "@/types";
import {
  financeMoney,
  getSecurityDepositInvoiceIds,
  RECEIVED_PAYMENT_AMOUNT_EXPRESSION,
  RECEIVED_REVENUE_PAYMENT_STATUSES,
  revenueReceivedAmountExpression,
} from "@/lib/finance/revenue-receipts";
import { revenueService } from "@/lib/services/revenue.service";
import { transactionService } from "@/lib/services/transaction.service";

export interface FinancialConsistencyIssue {
  code: string;
  severity: "warning" | "critical";
  message: string;
  difference?: number;
}

function matchesMoney(left: number, right: number): boolean {
  return Math.abs(financeMoney(left) - financeMoney(right)) < 0.01;
}

class FinancialConsistencyService {
  async generateReport() {
    const depositInvoiceIds = await getSecurityDepositInvoiceIds();
    const revenueAmountExpression =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const depositReceiptExpression = {
      $subtract: [RECEIVED_PAYMENT_AMOUNT_EXPRESSION, revenueAmountExpression],
    };

    const [
      transactions,
      revenue,
      depositReceiptRows,
      expenseRows,
      refundRows,
      trackers,
    ] = await Promise.all([
      transactionService.getUnifiedTransactions({
        page: 1,
        limit: 1,
        bankOnly: true,
      }),
      revenueService.getRevenueSummary(),
      Payment.aggregate([
        {
          $match: {
            deletedAt: null,
            status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: depositReceiptExpression },
          },
        },
      ]),
      Expense.aggregate([
        { $match: { deletedAt: null, status: ExpenseStatus.PAID } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      PaymentRefund.aggregate([
        { $match: { status: "succeeded" } },
        {
          $group: {
            _id: "$kind",
            total: { $sum: "$amount" },
          },
        },
      ]),
      SecurityDeposit.find({ deletedAt: null })
        .select(
          "collectedAmount deductions refundAmount refundId accountingSyncStatus",
        )
        .lean(),
    ]);

    const depositReceipts = financeMoney(depositReceiptRows[0]?.total);
    const paidExpenses = financeMoney(expenseRows[0]?.total);
    const paymentReversals = financeMoney(
      refundRows.find((row) => row._id === "payment_reversal")?.total,
    );
    const depositReturns = financeMoney(
      refundRows.find((row) => row._id === "security_deposit_return")?.total,
    );
    const totalRefunds = financeMoney(paymentReversals + depositReturns);

    let heldDepositLiability = 0;
    let verifiedDepositReturns = 0;
    let depositDeductions = 0;
    let reconciliationRequired = 0;
    for (const tracker of trackers) {
      const deductions = financeMoney(
        tracker.deductions.reduce(
          (sum, deduction) => sum + deduction.amount,
          0,
        ),
      );
      const verifiedReturn = tracker.refundId
        ? financeMoney(tracker.refundAmount)
        : 0;
      heldDepositLiability = financeMoney(
        heldDepositLiability +
          Math.max(
            0,
            financeMoney(tracker.collectedAmount) - deductions - verifiedReturn,
          ),
      );
      depositDeductions = financeMoney(depositDeductions + deductions);
      verifiedDepositReturns = financeMoney(
        verifiedDepositReturns + verifiedReturn,
      );
      if (tracker.accountingSyncStatus === "reconciliation_required") {
        reconciliationRequired += 1;
      }
    }

    const cashInflows = financeMoney(transactions.summary.totalIncome);
    const cashOutflows = financeMoney(transactions.summary.totalExpenses);
    const earnedRevenueCollected = financeMoney(revenue.totalCollected);
    const revenueOutstanding = financeMoney(revenue.totalOutstanding);
    const issues: FinancialConsistencyIssue[] = [];

    const expectedCashInflows = financeMoney(
      earnedRevenueCollected + depositReceipts + paymentReversals,
    );
    if (!matchesMoney(cashInflows, expectedCashInflows)) {
      issues.push({
        code: "cash_inflow_reporting_mismatch",
        severity: "critical",
        message:
          "Cash inflows do not reconcile to earned revenue, deposit receipts, and reversed-payment gross receipts",
        difference: financeMoney(cashInflows - expectedCashInflows),
      });
    }

    const expectedCashOutflows = financeMoney(paidExpenses + totalRefunds);
    if (!matchesMoney(cashOutflows, expectedCashOutflows)) {
      issues.push({
        code: "cash_outflow_reporting_mismatch",
        severity: "critical",
        message: "Cash outflows do not reconcile to paid expenses and refunds",
        difference: financeMoney(cashOutflows - expectedCashOutflows),
      });
    }

    const accountedDepositReceipts = financeMoney(
      heldDepositLiability + verifiedDepositReturns + depositDeductions,
    );
    if (!matchesMoney(depositReceipts, accountedDepositReceipts)) {
      issues.push({
        code: "deposit_liability_mismatch",
        severity: "critical",
        message:
          "Deposit cash receipts do not reconcile to held liability, verified returns, and deductions",
        difference: financeMoney(depositReceipts - accountedDepositReceipts),
      });
    }

    if (reconciliationRequired > 0) {
      issues.push({
        code: "legacy_deposit_evidence_gaps",
        severity: "warning",
        message: `${reconciliationRequired} security-deposit tracker(s) remain quarantined for manual evidence review`,
      });
    }

    return {
      generatedAt: new Date(),
      healthy: !issues.some((issue) => issue.severity === "critical"),
      metrics: {
        cashInflows,
        cashOutflows,
        earnedRevenueCollected,
        revenueOutstanding,
        depositReceipts,
        heldDepositLiability,
        verifiedDepositReturns,
        depositDeductions,
        paidExpenses,
        paymentReversals,
        depositReturns,
        reconciliationRequired,
      },
      invariants: {
        cashInflowsReconcile: matchesMoney(cashInflows, expectedCashInflows),
        cashOutflowsReconcile: matchesMoney(cashOutflows, expectedCashOutflows),
        depositLiabilityReconciles: matchesMoney(
          depositReceipts,
          accountedDepositReceipts,
        ),
      },
      issues,
    };
  }
}

export const financialConsistencyService = new FinancialConsistencyService();
