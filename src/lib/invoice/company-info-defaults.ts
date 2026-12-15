/**
 * PropertyPro - Company Info Defaults
 * Last-resort fallbacks when branding settings are missing entirely.
 * Deliberately minimal: no fake address/phone/email — an unset field should
 * render blank on the document, never placeholder data that looks real.
 */

import { ReceiptCompanyInfo } from "@/lib/invoice/receipt-renderer";

export const DEFAULT_RECEIPT_COMPANY_INFO: ReceiptCompanyInfo = {
  name: "PropertyPro",
  address: "",
  phone: "",
  email: "",
};

/**
 * Merge user-provided receipt company info with defaults
 */
export function mergeReceiptCompanyWithDefaults(
  userInfo?: Partial<ReceiptCompanyInfo>
): ReceiptCompanyInfo {
  if (!userInfo) {
    return { ...DEFAULT_RECEIPT_COMPANY_INFO };
  }

  return {
    name: userInfo.name || DEFAULT_RECEIPT_COMPANY_INFO.name,
    address: userInfo.address || DEFAULT_RECEIPT_COMPANY_INFO.address,
    phone: userInfo.phone || DEFAULT_RECEIPT_COMPANY_INFO.phone,
    email: userInfo.email || DEFAULT_RECEIPT_COMPANY_INFO.email,
    website: userInfo.website,
    logo: userInfo.logo,
  };
}
