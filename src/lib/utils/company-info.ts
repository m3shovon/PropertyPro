/**
 * PropertyPro - Company Info Utility
 * Fetch company information from display settings for invoices and documents
 */

import { InvoiceCompanyInfo } from "@/lib/invoice/invoice-shared";

export interface CompanyInfo extends InvoiceCompanyInfo {
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  logo?: string;
  primaryColor?: string;
}

// Cache for company info (client-side only)
let companyInfoCache: CompanyInfo | null = null;
let cacheTimestamp: number = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache
let pendingRequest: Promise<CompanyInfo | null> | null = null;

/**
 * Fetch company information from display settings (client-side)
 * Results are cached for 5 minutes to prevent excessive API calls
 */
export async function getCompanyInfo(): Promise<CompanyInfo | null> {
  // Return cached data if still valid
  if (companyInfoCache && Date.now() - cacheTimestamp < CACHE_TTL) {
    return companyInfoCache;
  }

  // If a request is already in flight, wait for it
  if (pendingRequest) {
    return pendingRequest;
  }

  // Create a new request
  pendingRequest = fetchCompanyInfo();

  try {
    const result = await pendingRequest;
    return result;
  } finally {
    pendingRequest = null;
  }
}

/**
 * Clear the company info cache (useful when settings are updated)
 */
export function clearCompanyInfoCache(): void {
  companyInfoCache = null;
  cacheTimestamp = 0;
}

async function fetchCompanyInfo(): Promise<CompanyInfo | null> {
  try {
    // One server-resolved payload — the same one the PDF/email renderers use —
    // so the on-screen "Bill From" block can never drift from the PDF's.
    const response = await fetch("/api/settings/company-info");
    if (!response.ok) {
      console.error("Failed to fetch company info");
      return null;
    }

    const payload = await response.json();
    const result: CompanyInfo | null =
      payload?.data?.companyInfo ?? payload?.companyInfo ?? null;

    if (!result) {
      return null;
    }

    // Update cache
    companyInfoCache = result;
    cacheTimestamp = Date.now();

    return result;
  } catch (error) {
    console.error("Error fetching company info:", error);
    return null;
  }
}

// NOTE: `getCompanyInfoServer` lives in `./company-info-server` because it
// reaches into server-only code. This module is imported by client components,
// so it must not pull in any server-only transitive imports.
