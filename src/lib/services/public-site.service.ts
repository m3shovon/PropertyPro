/**
 * PropertyPro - Public marketing site config resolver (server-side)
 *
 * DB-first resolution of the admin-owned marketing site content stored on the
 * SystemSettingsNew singleton (`publicSite`). Every public page render goes
 * through here, so it always returns a usable configuration — an unset section
 * or an unreachable database falls back to the built-in defaults rather than
 * failing the page.
 *
 * Unlike the property/storage/email config services, this one deliberately has
 * NO cross-request TTL cache.
 *
 * It used to: 60s, with /api/public-site clearing it on save. That clear never
 * arrived. Next compiles route handlers and server components into separate
 * module graphs, so the `cache` variable the PUT handler reset was a different
 * instance from the one the page render read — and in a multi-instance
 * deployment it is a different process as well. The admin flipped the master
 * switch, the API dutifully cleared its own copy, and the public pages stayed
 * up until their own TTL happened to lapse. A kill switch that takes effect
 * "within a minute, usually" is not a kill switch.
 *
 * So the row is read fresh per request and memoised only for the duration of
 * that request (see `readPerRequest`). The cost is one findOne against a
 * single-document collection — next to the listing aggregation every public
 * page already runs, it does not register.
 */

import { cache } from "react";
import connectDB from "@/lib/mongodb";
import {
  PublicSiteConfig,
  resolvePublicSiteConfig,
} from "@/lib/public-site/content";

// Last value that actually came out of the database. Stale-but-real beats the
// shipped defaults when the DB is briefly unreachable, because only the real
// row knows whether the site is supposed to be switched off — the defaults say
// "on", so degrading to them would put a site the admin had taken down back on
// the internet.
let lastGood: PublicSiteConfig | null = null;

/** Uncached read — every call is a round trip. */
async function readPublicSiteConfig(): Promise<PublicSiteConfig> {
  try {
    await connectDB();
    const { default: SystemSettingsNew } = await import(
      "@/models/SystemSettingsNew"
    );
    const settings = await SystemSettingsNew.getSettings();
    const resolved = resolvePublicSiteConfig(settings?.publicSite);
    lastGood = resolved;
    return resolved;
  } catch (error) {
    // Degrade rather than 500ing a public page. The model is imported inside
    // the try for the same reason the query is: a failure loading it has to
    // degrade too, not bring the render down.
    console.error(
      "getPublicSiteConfig: falling back to last known config:",
      error
    );
    return lastGood ?? resolvePublicSiteConfig(undefined);
  }
}

/**
 * Request-scoped memo. One public page render asks for the config four or five
 * times over — generateMetadata, the guard, MarketingHeader, MarketingFooter,
 * the page body — and React's cache() collapses those into a single query
 * without holding the answer past the end of the request.
 */
const readPerRequest = cache(readPublicSiteConfig);

/**
 * Resolve the active public site configuration (DB-first, built-in fallback).
 *
 * The returned object is shared by every caller within the request, so treat it
 * as read-only: resolvePublicSiteConfig() already rebuilt every string and row
 * on the way in, and mutating what comes back would corrupt the rest of the
 * render.
 *
 * Pass `force` to skip the request memo. Route handlers should always do that —
 * after a save the memo may already hold the pre-save value from earlier in the
 * same request, and cache() outside a render has no request scope to key on.
 */
export async function getPublicSiteConfig(
  force = false
): Promise<PublicSiteConfig> {
  return force ? readPublicSiteConfig() : readPerRequest();
}
