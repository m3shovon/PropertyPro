/**
 * PropertyPro - Company Info API
 *
 * The single source for the "Bill From" block on invoices and receipts.
 * Resolves branding (business name/address/logo) from the global Display
 * Settings owner and the contact email from Email settings' From Email, so the
 * on-screen document matches the generated PDF exactly. Previously the client
 * stitched this together from `/api/settings/profile`, which returned the
 * *requesting* user's contact details rather than the business's.
 *
 * Available to any authenticated user (tenants view their own invoices).
 */

export const dynamic = "force-dynamic";

import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withAccessAndDB,
} from "@/lib/api-utils";
import { addSecurityHeaders } from "@/lib/rate-limit";
import { getCompanyInfoServer } from "@/lib/utils/company-info-server";

// ============================================================================
// GET /api/settings/company-info - resolved company/branding info for documents
// ============================================================================
export const GET = withAccessAndDB({})(
  async (_user: AuthenticatedAccessUser) => {
    try {
      const companyInfo = await getCompanyInfoServer();
      return addSecurityHeaders(createSuccessResponse({ companyInfo }));
    } catch (error) {
      console.error("GET /api/settings/company-info error:", error);
      return handleApiError(error);
    }
  },
);
