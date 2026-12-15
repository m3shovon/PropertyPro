import OverdueInvoiceCollectionsPage from "@/app/dashboard/payments/overdue/page";

/**
 * Canonical staff collections route.
 *
 * The implementation remains shared with the legacy URL during the migration
 * window so existing bookmarks keep working without duplicating the workflow.
 */
export default function OverdueInvoicesPage() {
  return <OverdueInvoiceCollectionsPage />;
}
