import { redirect } from "next/navigation";

/**
 * Compatibility redirect for the retired duplicate tenant invoice screen.
 * The canonical invoice workspace handles listing, viewing, PDF, and payment.
 */
export default function LegacyLeaseManagementInvoicesPage() {
  redirect("/dashboard/leases/invoices");
}
