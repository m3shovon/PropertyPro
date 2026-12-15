import { InvoiceStatus } from "@/types";

export function getAdvancePaymentConfigError(
  advanceMonths: number
): string | undefined {
  if (!Number.isInteger(advanceMonths) || advanceMonths < 0) {
    return "Advance payment months must be a non-negative integer";
  }

  if (advanceMonths > 0) {
    return "Advance payment months are not supported by the canonical monthly invoice schedule";
  }

  return undefined;
}

export function getGeneratedInvoiceStatus(
  issueDate: Date,
  autoIssue: boolean,
  now = new Date()
): InvoiceStatus {
  if (autoIssue && issueDate.getTime() <= now.getTime()) {
    return InvoiceStatus.ISSUED;
  }

  return InvoiceStatus.SCHEDULED;
}

export function shouldEmailGeneratedInvoice(
  status: InvoiceStatus,
  issueDate: Date,
  now = new Date()
): boolean {
  if (issueDate.getTime() > now.getTime()) {
    return false;
  }

  return [
    InvoiceStatus.SCHEDULED,
    InvoiceStatus.ISSUED,
    InvoiceStatus.PARTIAL,
    InvoiceStatus.OVERDUE,
  ].includes(status);
}
