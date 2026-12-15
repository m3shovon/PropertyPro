import { redirect } from "next/navigation";

/**
 * Legacy staff Payments entry point.
 * Payment records now live under Finance > Transactions while tenant payment
 * tasks retain their dedicated /payments/pay-rent and /payments/history routes.
 */
export default function LegacyPaymentsPage() {
  redirect("/dashboard/accounting/transactions?view=payments");
}
