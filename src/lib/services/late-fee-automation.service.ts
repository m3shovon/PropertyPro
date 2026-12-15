/**
 * PropertyPro - Late Fee Automation (invoice-based)
 *
 * #6 (single billing paradigm): the Invoice IS the charge, so a late fee is a
 * line item added to the overdue invoice — not a separate "late fee Payment"
 * obligation, which is what the retired obligation paradigm produced.
 *
 * Applied at most ONCE per invoice (guarded on lateFeeAmount / lateFeeAppliedDate)
 * and only after the lease's grace period has elapsed. Driven by the lease's
 * terms.paymentConfig.lateFeeConfig; a lease without `enabled: true` is skipped,
 * so late fees are strictly opt-in per lease.
 */

import { Invoice, Lease } from "@/models";
import { InvoiceStatus, ILateFeeConfig } from "@/types";

export interface LateFeeApplication {
  invoiceId: string;
  invoiceNumber: string;
  leaseId: string;
  daysOverdue: number;
  feeAmount: number;
}

export interface LateFeeProcessingResult {
  totalProcessed: number;
  feesApplied: number;
  totalFeeAmount: number;
  skipped: number;
  applications: LateFeeApplication[];
  errors: Array<{ invoiceId: string; error: string }>;
  dryRun: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const DEFAULT_GRACE_DAYS = 5;

/**
 * Whole days between `from` and `to` (positive when `to` is later). Compared on
 * UTC calendar days so a fee never flips on a clock/timezone boundary.
 */
function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate()
  );
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.floor((b - a) / (24 * 60 * 60 * 1000));
}

/**
 * Compute the late fee for an overdue balance. Mirrors the fee-config semantics
 * used elsewhere: a flat/fixed component, an optional percentage component
 * (whichever is larger wins), an optional per-day accrual after the grace
 * period, then an optional cap.
 */
export function computeLateFee(
  overdueBalance: number,
  daysOverdue: number,
  config: Partial<ILateFeeConfig> | undefined
): number {
  if (!config || !config.enabled) return 0;

  const grace = config.gracePeriodDays ?? DEFAULT_GRACE_DAYS;
  if (daysOverdue <= grace) return 0;

  const activeLateDays = Math.max(0, daysOverdue - grace);
  const feeType = config.feeType ?? "fixed";
  const configuredAmount = Math.max(0, Number(config.feeAmount ?? 0));
  let fee = 0;

  if (feeType === "fixed") {
    fee = Math.max(0, Number(config.flatFee ?? configuredAmount));
  } else if (feeType === "percentage") {
    const percentage = Math.max(
      0,
      Number(config.percentageFee ?? configuredAmount)
    );
    fee = (overdueBalance * percentage) / 100;
  } else if (feeType === "daily") {
    const dailyRate = Math.max(
      0,
      Number(config.dailyLateFee ?? configuredAmount)
    );
    fee = dailyRate * activeLateDays;
  } else if (feeType === "tiered") {
    const tier = [...(config.tiers ?? [])]
      .filter(
        (candidate) =>
          Number.isFinite(candidate.daysOverdue) &&
          candidate.daysOverdue <= daysOverdue
      )
      .sort((left, right) => left.daysOverdue - right.daysOverdue)
      .at(-1);

    if (tier) {
      const tierAmount = Math.max(0, Number(tier.amount ?? 0));
      const tierPercentage = Math.max(0, Number(tier.percentage ?? 0));
      fee = Math.max(
        tierAmount,
        tierPercentage > 0 ? (overdueBalance * tierPercentage) / 100 : 0
      );
    }
  }

  // The extended component fields are retained for backwards compatibility
  // with existing leases. A flat/percentage component establishes a floor;
  // an explicit daily component accrues in addition unless daily is already the
  // selected fee type.
  if (config.flatFee && config.flatFee > 0) {
    fee = Math.max(fee, config.flatFee);
  }
  if (config.percentageFee && config.percentageFee > 0) {
    fee = Math.max(fee, (overdueBalance * config.percentageFee) / 100);
  }
  if (
    feeType !== "daily" &&
    config.dailyLateFee &&
    config.dailyLateFee > 0
  ) {
    fee += activeLateDays * config.dailyLateFee;
  }

  // Historical configuration named this "compoundDaily", but its established
  // behaviour is a daily recurrence of the calculated fee rather than interest
  // compounding. Preserve that contract while avoiding a second multiplier for
  // the dedicated daily fee type.
  if (config.compoundDaily && feeType !== "daily") {
    fee *= activeLateDays;
  }

  const minimum = Math.max(0, Number(config.minFeeAmount ?? 0));
  if (minimum > 0) {
    fee = Math.max(fee, minimum);
  }

  // A maximum is the final guard, including when a contradictory legacy record
  // has a minimum greater than its cap.
  const cap = config.maxLateFee || config.maxFeeAmount || 0;
  if (cap > 0) {
    fee = Math.min(fee, cap);
  }

  return round2(Math.max(0, fee));
}

export class LateFeeAutomationService {
  /**
   * Apply late fees to every eligible overdue invoice.
   *
   * Run AFTER the invoice-status cron has flipped past-due invoices to OVERDUE:
   * Invoice.addLateFee() builds its line-item description from the `daysOverdue`
   * virtual, which only computes for OVERDUE invoices.
   */
  async processLateFees(
    options: {
      dryRun?: boolean;
      propertyId?: string;
      leaseId?: string;
      now?: Date;
    } = {}
  ): Promise<LateFeeProcessingResult> {
    const { dryRun = false, propertyId, leaseId } = options;
    const now = options.now ?? new Date();

    const result: LateFeeProcessingResult = {
      totalProcessed: 0,
      feesApplied: 0,
      totalFeeAmount: 0,
      skipped: 0,
      applications: [],
      errors: [],
      dryRun,
    };

    const query: Record<string, unknown> = {
      status: InvoiceStatus.OVERDUE,
      balanceRemaining: { $gt: 0 },
      dueDate: { $lt: now },
      leaseId: { $ne: null },
      // Idempotency: at most one late fee per invoice.
      $or: [
        { lateFeeAmount: { $lte: 0 } },
        { lateFeeAmount: { $exists: false } },
      ],
    };
    if (propertyId) query.propertyId = propertyId;
    if (leaseId) query.leaseId = leaseId;

    const invoices = await Invoice.find(query);

    // Cache lease configs — many invoices share one lease.
    const configCache = new Map<string, Partial<ILateFeeConfig> | undefined>();

    for (const invoice of invoices) {
      result.totalProcessed++;

      try {
        // Belt-and-braces: a fee may have been recorded with a 0 amount.
        if (invoice.lateFeeAppliedDate) {
          result.skipped++;
          continue;
        }

        const leaseId = String(invoice.leaseId);
        if (!configCache.has(leaseId)) {
          const lease = await Lease.findById(leaseId).select(
            "terms.paymentConfig.lateFeeConfig"
          );
          configCache.set(
            leaseId,
            lease?.terms?.paymentConfig?.lateFeeConfig as
              | Partial<ILateFeeConfig>
              | undefined
          );
        }
        const config = configCache.get(leaseId);

        if (!config?.enabled) {
          result.skipped++;
          continue;
        }

        // Grace period: prefer the invoice's own gracePeriodEnd (stamped at
        // creation from the lease config); fall back to dueDate + graceDays.
        const graceDays = config.gracePeriodDays ?? DEFAULT_GRACE_DAYS;
        const graceEnd =
          invoice.gracePeriodEnd ??
          new Date(
            new Date(invoice.dueDate).getTime() + graceDays * 24 * 60 * 60 * 1000
          );

        if (now <= new Date(graceEnd)) {
          result.skipped++;
          continue;
        }

        const daysOverdue = daysBetween(new Date(invoice.dueDate), now);
        const fee = computeLateFee(invoice.balanceRemaining, daysOverdue, config);

        if (fee <= 0) {
          result.skipped++;
          continue;
        }

        if (!dryRun) {
          // Adds the fee as a line item; pre-save re-derives totals and status.
          await invoice.addLateFee(fee);
        }

        result.feesApplied++;
        result.totalFeeAmount = round2(result.totalFeeAmount + fee);
        result.applications.push({
          invoiceId: invoice._id.toString(),
          invoiceNumber: invoice.invoiceNumber,
          leaseId,
          daysOverdue,
          feeAmount: fee,
        });
      } catch (error) {
        result.errors.push({
          invoiceId: invoice._id.toString(),
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    return result;
  }
}

export const lateFeeAutomationService = new LateFeeAutomationService();
