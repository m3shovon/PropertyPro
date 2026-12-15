/**
 * PropertyPro - Company Info (server-side)
 *
 * Kept in a separate module from `company-info.ts` because it reaches into
 * server-only code (the global branding-owner resolver, which imports
 * `server-only`). `company-info.ts` is imported by client components, so it
 * must stay free of any server-only transitive imports. Server callers
 * (emails, invoice/receipt PDFs) import `getCompanyInfoServer` from here.
 */

import type { CompanyInfo } from "./company-info";
import { getAppBaseUrl } from "./app-base-url";

/**
 * Last-resort brand colour, kept in sync with the app-wide default
 * (DEFAULT_PUBLIC_BRANDING.primaryColor / DisplaySettings / SettingsProvider).
 */
export const DEFAULT_BRAND_COLOR = "#3B82F6";

export interface BrandIdentity {
  /** Business name from Branding settings, falling back to APP_NAME. */
  name: string;
  /** Primary colour from Branding settings. */
  color: string;
  /** Absolute base URL (no trailing slash) for portal links in messages. */
  appUrl: string;
}

/**
 * Resolve the branding used by every outbound message (emails, SMS, PDFs).
 *
 * Unlike `getCompanyInfoServer`, this ALWAYS resolves — callers must never
 * hardcode their own product-name fallback, which is how templates ended up
 * showing "PropertyPro" instead of the configured business name.
 */
export async function resolveBrandIdentity(): Promise<BrandIdentity> {
  const appUrl = getAppBaseUrl();

  try {
    const companyInfo = await getCompanyInfoServer();
    if (companyInfo?.name) {
      return {
        name: companyInfo.name,
        color: companyInfo.primaryColor || DEFAULT_BRAND_COLOR,
        appUrl,
      };
    }
  } catch (error) {
    console.error("resolveBrandIdentity: falling back to env branding:", error);
  }

  return {
    name: process.env.APP_NAME || "PropertyPro",
    color: DEFAULT_BRAND_COLOR,
    appUrl,
  };
}

/**
 * Fetch company information from display settings (server-side).
 */
export async function getCompanyInfoServer(): Promise<CompanyInfo | null> {
  try {
    const { default: DisplaySettings } = await import(
      "@/models/DisplaySettings"
    );
    const { default: ProfileSettings } = await import(
      "@/models/ProfileSettings"
    );
    const { resolveGlobalDisplayOwnerId } = await import(
      "@/lib/utils/global-display-owner"
    );
    const { getEmailConfig } = await import(
      "@/lib/services/email-config.service"
    );

    // Resolve the single global branding owner (oldest active admin, custom
    // admin roles included) so emails and invoice/receipt PDFs read the exact
    // same branding as the in-app UI, login page and PWA manifest.
    const adminId = await resolveGlobalDisplayOwnerId();

    if (!adminId) {
      return null;
    }

    // Get display settings for admin (branding info)
    const displaySettings = await DisplaySettings.findByUserId(adminId);

    // Get profile settings for admin (contact info)
    const profileSettings = await ProfileSettings.findOne({
      userId: adminId,
    }).lean();

    if (!displaySettings?.branding) {
      return null;
    }

    const { companyName, companyAddress } = displaySettings.branding;

    if (!companyName && !companyAddress) {
      return null;
    }

    // The "Bill From" contact address is the business's sending address from
    // Email settings (From Email), not whichever user happens to be looking at
    // the invoice — the requester's own profile email used to leak in here.
    const emailConfig = await getEmailConfig();

    return {
      name: companyName || "PropertyPro",
      address: companyAddress || "",
      phone: profileSettings?.phone || "",
      email: emailConfig.fromEmail || profileSettings?.email || "",
      website: profileSettings?.website || "",
      logo:
        displaySettings.branding.favicon || displaySettings.branding.logoLight,
      primaryColor: displaySettings.branding.primaryColor || undefined,
    };
  } catch (error) {
    console.error("Error fetching company info (server):", error);
    return null;
  }
}

/**
 * Resolve the app-wide currency code for emails and invoice/receipt PDFs.
 * Reads the GLOBAL display owner's Display Settings (the value the in-app
 * currency setting edits) — never the requesting user's own document, which
 * for non-owner admins/managers is an untouched default and silently produced
 * wrong-currency invoices. Falls back to SystemSettingsNew.payment.currency,
 * then USD.
 */
export async function resolveGlobalCurrencyCode(): Promise<string> {
  try {
    const { default: DisplaySettings } = await import(
      "@/models/DisplaySettings"
    );
    const { resolveGlobalDisplayOwnerId } = await import(
      "@/lib/utils/global-display-owner"
    );

    const ownerId = await resolveGlobalDisplayOwnerId();
    if (ownerId) {
      const displaySettings = await DisplaySettings.findByUserId(ownerId);
      if (displaySettings?.currency) {
        return displaySettings.currency;
      }
    }

    const { default: SystemSettingsNew } = await import(
      "@/models/SystemSettingsNew"
    );
    const systemSettings = await SystemSettingsNew.getSettings();
    if (systemSettings?.payment?.currency) {
      return systemSettings.payment.currency;
    }
  } catch (error) {
    console.error("resolveGlobalCurrencyCode: falling back to USD:", error);
  }
  return "USD";
}
