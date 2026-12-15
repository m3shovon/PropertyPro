import { redirect } from "next/navigation";

/** Manual receipts now use the allocation-aware Record Payment workflow. */
export default function LegacyNewPaymentPage() {
  redirect("/dashboard/payments/record");
}
