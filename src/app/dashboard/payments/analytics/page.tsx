import { redirect } from "next/navigation";

/** Payment-only analytics were consolidated into the Finance revenue view. */
export default function LegacyPaymentAnalyticsPage() {
  redirect("/dashboard/accounting/revenues");
}
