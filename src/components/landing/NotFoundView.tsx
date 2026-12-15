import Link from "next/link";
import { Compass, MapPinOff, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { fontDM, fontInstrument, fontMono } from "./fonts";
import { landingFontVariables } from "./fonts-extra";
import { demoPublicListings } from "./listings-data";
import { RelatedStrip } from "./listing-detail-parts";
import { MarketingFooter, MarketingHeader } from "./site-chrome";
import { getPublicListings } from "@/lib/listings/public-listings";
import { formatPrice, isMultiUnit } from "@/lib/listings/types";
import { isPublicPageEnabled } from "@/lib/public-site/content";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * The public site's 404, shared by both boundaries that can render one:
 * `app/not-found.tsx` for a URL that matches no route at all, and
 * `app/properties/not-found.tsx` for a listing id that no longer resolves.
 *
 * One component rather than two pages, because the two cases differ only in
 * their first two lines of copy — everything under them is the same answer to
 * the same question: the visitor wanted a home and did not get one, so give
 * them the search, the portfolio, and five homes that are actually open.
 *
 * Written as a dead end with a way out rather than an apology. The chrome stays
 * on, so the visitor is still on the site rather than in a void, and the strip
 * at the bottom is real inventory — which is what makes this worth more than
 * the framework default.
 */

export type NotFoundVariant = "listing" | "page";

/**
 * Five homes that are actually open, newest first — the same pool the detail
 * page's "nearby" strip draws from.
 *
 * The demo portfolio stands in for a fresh install exactly as it does on the
 * browse page, and a failed read falls back to it too: this view's whole job is
 * to be the thing that still works when the route behind it did not, so it must
 * not turn a 404 into a 500 over a strip of suggestions.
 */
async function stillAvailable() {
  let pool = demoPublicListings;
  try {
    const listings = await getPublicListings(5);
    if (listings.length > 0) pool = listings;
  } catch {
    // Keep the demo pool.
  }

  return pool.slice(0, 5).map((listing) => ({
    href: `/properties/${listing.id}`,
    name: listing.name,
    caption: `${isMultiUnit(listing) ? "From " : ""}${formatPrice(
      listing.rentMin,
    )} /mo`,
    image: listing.image,
  }));
}

/**
 * A missing listing and a missing page are different events and should not
 * claim to be the same one: "off the market" is a fact about a home, and
 * printing it over a mistyped URL would be a guess dressed as an explanation.
 */
const COPY: Record<
  NotFoundVariant,
  { icon: typeof MapPinOff; title: string; body: string }
> = {
  listing: {
    icon: MapPinOff,
    title: "This home is off the market",
    body: "The listing you followed has been leased, taken down, or the link has gone stale. Everything else is still here — search the portfolio and see what is open.",
  },
  page: {
    icon: Compass,
    title: "We can't find that page",
    body: "The link you followed is broken, or the page has moved since it was last shared. Search the portfolio below, or start again from the homes we have open.",
  },
};

export async function NotFoundView({
  variant,
}: {
  variant: NotFoundVariant;
}) {
  const { icon: Icon, title, body } = COPY[variant];
  const config = await getPublicSiteConfig();
  // A switched-off page must not be offered: its route redirects to sign-in,
  // and a 404 that sends you to a login screen reads as breakage on top of
  // breakage. With the whole public site off, this degrades to headline and
  // chrome, which is the most an anonymous visitor is allowed to see anyway.
  const browseLive = isPublicPageEnabled(config, "properties");
  const contactLive = isPublicPageEnabled(config, "contact");
  const suggestions = browseLive ? await stillAvailable() : [];

  return (
    <div
      className={cn(
        ...landingFontVariables,
        "flex min-h-screen w-full flex-col bg-mk-canvas text-mk-ink",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      {/* No active link on the generic 404: it is not the Properties tab, and
          marking one would tell the visitor they are somewhere they are not. */}
      <MarketingHeader active={variant === "listing" ? "Properties" : undefined} />

      {/* flex-1 so the footer sits at the bottom of the viewport rather than
          halfway up it: this page is short, and every other public page is
          long enough that the question never came up. */}
      <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col">
        <main className="flex flex-1 flex-col gap-16 px-6 py-16 md:px-12 lg:gap-20 lg:px-20 lg:py-24">
          <section className="flex flex-col items-center text-center">
            <div className="flex size-16 items-center justify-center rounded-[20px] bg-mk-surface text-mk-brand shadow-[0_10px_30px_rgba(16,24,40,0.06)] dark:shadow-none">
              <Icon className="size-7" strokeWidth={1.75} />
            </div>

            <p
              className={cn(
                fontMono,
                "mt-8 text-[12px] uppercase tracking-[2px] text-mk-faint",
              )}
            >
              Error // 404
            </p>

            <h1
              className={cn(
                fontInstrument,
                "mt-4 max-w-[15ch] text-[34px] font-semibold leading-[1.1] tracking-[-1px] text-mk-ink sm:text-[44px] lg:text-[52px]",
              )}
            >
              {title}
            </h1>

            <p
              className={cn(
                fontDM,
                "mt-5 max-w-[52ch] text-[16px] leading-[1.6] text-mk-muted",
              )}
            >
              {body}
            </p>

            {/* The same plain GET form the hero uses, cut to one field:
                `location` is the query key parseListingFilters reads, so this
                needs no JavaScript and no route of its own. Free text rather
                than the hero's combobox — a visitor who arrived at a dead URL
                is more likely to type the street they were looking at than to
                pick from a list. */}
            {browseLive && (
              <form
                action="/properties"
                method="get"
                role="search"
                className="mt-10 flex w-full max-w-[560px] flex-col items-stretch gap-1.5 rounded-[22px] bg-mk-surface p-1.5 shadow-[0_12px_28px_rgba(16,24,40,0.10)] sm:h-[64px] sm:flex-row sm:items-center sm:rounded-full dark:shadow-none dark:ring-1 dark:ring-mk-line"
              >
                <label htmlFor="notfound-location" className="sr-only">
                  Search homes by city or neighborhood
                </label>
                <input
                  id="notfound-location"
                  name="location"
                  type="search"
                  autoComplete="off"
                  placeholder="Try a city or neighborhood"
                  className={cn(
                    fontDM,
                    "h-[52px] min-w-0 flex-1 rounded-full bg-transparent px-5 text-[15px] text-mk-ink outline-none placeholder:text-mk-faint",
                  )}
                />
                <button
                  type="submit"
                  className={cn(
                    fontDM,
                    "flex h-[52px] shrink-0 items-center justify-center gap-2 rounded-full bg-mk-invert px-6 text-[14px] font-semibold text-mk-invert-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand",
                  )}
                >
                  <Search className="size-4" />
                  Search homes
                </button>
              </form>
            )}

            <div
              className={cn(
                fontDM,
                "mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-[14px] font-semibold",
              )}
            >
              {browseLive && (
                <Link
                  href="/properties"
                  className="rounded-md text-mk-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mk-brand"
                >
                  Browse all homes
                </Link>
              )}
              {contactLive && (
                <Link
                  href="/contact"
                  className="rounded-md text-mk-body underline-offset-4 hover:text-mk-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mk-brand"
                >
                  Ask about availability
                </Link>
              )}
            </div>
          </section>

          {/* Real inventory, so the page ends with somewhere to go rather than
              with the news that there is nowhere. */}
          <RelatedStrip title="Available now" items={suggestions} />
        </main>

        <MarketingFooter />
      </div>
    </div>
  );
}
