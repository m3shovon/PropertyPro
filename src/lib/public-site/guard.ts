/**
 * PropertyPro - Public page guard (server-only)
 *
 * The single place a public marketing page asks "am I switched on?". A page
 * that is off has to behave exactly as it did before the marketing site
 * existed — signed-in users land on the dashboard, everyone else on the
 * sign-in screen — so the check lives here rather than being re-derived (and
 * eventually mis-derived) in five page components.
 *
 * Pair every call with `export const dynamic = "force-dynamic"` on the page.
 * Without it Next may prerender the page at build time, freezing whichever
 * answer the guard gave then and leaving the admin's toggle with nothing to
 * flip.
 */

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import {
  isPublicPageEnabled,
  type PublicPageKey,
  type PublicSiteConfig,
} from "@/lib/public-site/content";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Gate a public page and hand it the config to render from. Call it FIRST in
 * the page component: everything after it runs only for a live page, so a
 * disabled page never touches the listing queries behind it.
 *
 * Never call this from generateMetadata — redirecting out of metadata
 * generation is not something Next supports, and the page component is
 * already doing the redirect anyway. Use getPublicPageConfig() there.
 */
export async function requirePublicPage(
  page: PublicPageKey
): Promise<PublicSiteConfig> {
  const config = await getPublicSiteConfig();

  if (!isPublicPageEnabled(config, page)) {
    // The session is only resolved on the way out. A live marketing page is
    // for anonymous visitors, and making every one of those renders wait on
    // an auth() round-trip to answer a question nobody asked would be a real
    // cost for no benefit.
    const session = await auth();
    redirect(session?.user ? config.signedInRedirectPath : config.redirectPath);
  }

  return config;
}

/**
 * The same config WITHOUT the redirect, for generateMetadata and anything
 * else that must not change where the request goes. `enabled` comes back
 * alongside it so a caller can tell that the page component is about to
 * redirect — a disabled page still has its metadata computed, and emitting
 * marketing SEO for a URL that resolves to the sign-in screen is misleading.
 */
export async function getPublicPageConfig(page: PublicPageKey): Promise<{
  config: PublicSiteConfig;
  enabled: boolean;
}> {
  const config = await getPublicSiteConfig();
  return { config, enabled: isPublicPageEnabled(config, page) };
}
