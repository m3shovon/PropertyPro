import { SecurityDepositStatus } from "@/types";

export function depositMoney(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) / 100 : 0;
}

export function securityDepositCollectionStatus(
  amount: number,
  collectedAmount: number,
): SecurityDepositStatus {
  const expected = depositMoney(amount);
  const collected = depositMoney(collectedAmount);
  if (collected <= 0) return SecurityDepositStatus.PENDING;
  if (collected < expected) return SecurityDepositStatus.PARTIALLY_COLLECTED;
  return SecurityDepositStatus.COLLECTED;
}

export function securityDepositAvailableRefund(input: {
  collectedAmount: number;
  totalDeductions: number;
  refundAmount?: number;
}): number {
  return Math.max(
    0,
    depositMoney(
      depositMoney(input.collectedAmount) -
        depositMoney(input.totalDeductions) -
        depositMoney(input.refundAmount),
    ),
  );
}

export function securityDepositSettlementStatus(input: {
  collectedAmount: number;
  totalDeductions: number;
  refundAmount: number;
}): SecurityDepositStatus {
  const collected = depositMoney(input.collectedAmount);
  const deductions = depositMoney(input.totalDeductions);
  const refunded = depositMoney(input.refundAmount);

  if (collected <= 0) {
    throw new Error("A deposit with no collected money cannot be settled");
  }
  if (deductions >= collected && refunded === 0) {
    return SecurityDepositStatus.FORFEITED;
  }
  if (deductions > 0) {
    return SecurityDepositStatus.PARTIALLY_REFUNDED;
  }
  if (refunded === collected) {
    return SecurityDepositStatus.FULLY_REFUNDED;
  }
  throw new Error("Refund and deduction amounts do not settle the deposit");
}
