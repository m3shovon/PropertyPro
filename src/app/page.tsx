import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  fontDM,
  fontInstrument,
  fontMono,
  homeFontVariables,
} from "@/components/landing/fonts";
import { demoPublicListings } from "@/components/landing/listings-data";
import { HeroLocationSelect } from "@/components/landing/HeroLocationSelect";
import { ListingCard } from "@/components/landing/ListingCard";
import { getListingFacets } from "@/lib/listings/facets";
import { getPublicListings } from "@/lib/listings/public-listings";
import {
  availableBedOptions,
  facetsFromListings,
  formatPrice,
  priceLadder,
} from "@/lib/listings/types";
import { FaqSection } from "@/components/landing/FaqSection";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import { publicSiteIcon } from "@/lib/public-site/content";
import { requirePublicPage } from "@/lib/public-site/guard";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Every string on this page now comes out of the public-site settings, and the
 * page can be switched off entirely from /dashboard/public-site. Prerendering
 * would freeze both into the build, so an admin flipping a toggle would keep
 * seeing the old page until the next deploy.
 */
export const dynamic = "force-dynamic";

/**
 * Metadata reads the config but never guards on it. redirect() inside
 * generateMetadata throws during Next's metadata pass instead of navigating,
 * so the toggle is enforced in the component (requirePublicPage) and this only
 * ever describes the page.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { seo } = (await getPublicSiteConfig()).home;

  return {
    title: seo.title,
    description: seo.description,
    openGraph: {
      title: seo.ogTitle,
      description: seo.ogDescription,
      type: "website",
      images: [seo.ogImage],
    },
  };
}

/**
 * One horizontal rhythm and one vertical rhythm for every band on the page.
 * They used to be retyped per section, which is how Properties ended up with
 * 56px of bottom padding while How-it-works had 64px.
 */
const sectionX = "w-full px-6 md:px-12 lg:px-20";
const sectionY = "py-14 lg:py-16";

/** One column of the search bar: caption over control, evenly split. */
function SearchField({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex flex-1 flex-col gap-0.5 px-5 py-2">
      <label
        htmlFor={htmlFor}
        className={cn(
          fontDM,
          "text-[10.5px] font-bold uppercase tracking-[0.4px] text-mk-faint",
        )}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

const fieldControl =
  "w-full cursor-pointer appearance-none bg-transparent pr-5 text-[13.5px] font-semibold text-mk-ink outline-none focus-visible:underline";

export default async function Home() {
  const config = await requirePublicPage("home");
  const {
    hero,
    listings: listingRail,
    features,
    howItWorks,
    faq,
  } = config.home;

  // Both reads are cached and independent, so the search bar's options cost no
  // extra latency on top of the rail the page already waits for.
  const [dbListings, dbFacets] = await Promise.all([
    getPublicListings(listingRail.count),
    getListingFacets(),
  ]);
  // The bundled demo portfolio stands in only while the Property collection is
  // empty — keyed off the portfolio, never off this rail being empty, which is
  // the same rule /properties uses. A live portfolio with nothing free would
  // otherwise publish six demo homes whose ids are slugs, and every card on the
  // page would 404 the moment a visitor clicked it.
  const portfolioEmpty = dbFacets.propertyCount === 0;
  // A fresh install shows the demo portfolio, so the search bar has to offer
  // the demo portfolio's prices — otherwise the hero sends visitors to
  // /properties carrying a filter nothing there can satisfy.
  const facets = portfolioEmpty ? facetsFromListings(demoPublicListings) : dbFacets;
  const priceOptions = priceLadder(facets.rentMin, facets.rentMax);
  const cardListings = portfolioEmpty
    ? demoPublicListings.slice(0, listingRail.count)
    : dbListings;

  return (
    <div
      className={cn(
        ...homeFontVariables,
        "min-h-screen w-full bg-mk-canvas text-mk-body",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      {/* Outside the 1440px wrapper so the bar's surface runs the full width
          of the viewport; it caps its own tracks at that same width. */}
      <MarketingHeader />

      <div className="mx-auto flex max-w-[1440px] flex-col items-center">
        {/* Hero — the search bar is the last flex child and intentionally
            overflows the frame at lg, so its lower half hangs below the
            image's bottom edge exactly like the design.

            `pt-*` is what separates the rounded image frame from the pinned
            header; without it the frame sat flush against the bar and the
            32px corner radius read as a rendering glitch. */}
        <section className={cn(sectionX, "pt-6 lg:pt-8")}>
          <div className="relative flex flex-col items-center gap-8 px-6 py-14 md:px-12 lg:h-100 lg:justify-center lg:gap-10 lg:px-20">
            <div className="absolute inset-0 overflow-hidden rounded-[32px]">
              <Image
                src={hero.image}
                alt=""
                fill
                priority
                sizes="(min-width: 1440px) 1288px, 100vw"
                className="object-cover"
              />
              {/* Darkest under the copy, lifting toward the edges — the old
                  scrim was lightest exactly where the text sat. */}
              <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/45 to-black/35" />
            </div>
            <div className="relative flex w-full max-w-[820px] shrink-0 flex-col items-center gap-4 text-center text-white lg:-translate-y-4">
              <h1
                className={cn(
                  fontInstrument,
                  "text-5xl font-bold leading-[1.08] tracking-[-0.5px] drop-shadow-[0_2px_18px_rgba(0,0,0,0.45)]",
                )}
              >
                {hero.title}
              </h1>
              <p
                className={cn(
                  fontDM,
                  "max-w-[600px] text-[17px] leading-[1.6] text-white/90 drop-shadow-[0_1px_10px_rgba(0,0,0,0.4)] sm:text-[19px]",
                )}
              >
                {hero.subtitle}
              </p>
            </div>

            {/* A real GET form, and every column in it is a real control: the
                bar navigates to /properties with the place, budget and bedroom
                filters applied. The price and bedroom columns are still plain
                server-rendered selects; only the location combobox is a client
                component, and even that submits through a hidden input rather
                than intercepting the navigation.

                Field names ARE the query keys parseListingFilters reads. An
                untouched control posts an empty value ("?location=&beds="),
                which that parser treats as "off"; nothing here relies on JS to
                strip them. */}
            <form
              action="/properties"
              method="get"
              className="relative flex w-full max-w-[880px] shrink-0 flex-col items-stretch gap-1.5 rounded-[22px] bg-mk-surface p-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.14)] lg:absolute lg:bottom-0 lg:left-1/2 lg:h-[68px] lg:w-[calc(100%-160px)] lg:-translate-x-1/2 lg:translate-y-1/2 lg:flex-row lg:items-center lg:rounded-full"
            >
              <SearchField label={hero.locationLabel} htmlFor="hero-location">
                {/* The shared SearchableSelect, not a native datalist: the
                    browser drew that one in its own chrome — a dark OS panel
                    over a light site — and never showed which place was
                    actually chosen. This is the one combobox the rest of the
                    product uses, and it keeps the form a plain GET: the choice
                    rides a hidden `location` input. Places still come from the
                    portfolio, so no option here can return an empty page. */}
                <HeroLocationSelect
                  id="hero-location"
                  name="location"
                  options={facets.locations}
                  placeholder={hero.locationPlaceholder}
                />
              </SearchField>

              <div className="mx-1 hidden h-8 w-px shrink-0 bg-mk-line lg:block" />

              <SearchField label={hero.priceLabel} htmlFor="hero-max-rent">
                <select
                  id="hero-max-rent"
                  name="maxRent"
                  defaultValue=""
                  className={cn(fontDM, fieldControl)}
                >
                  {/* Bands computed from the rents the portfolio really has,
                      so no option in this list can return an empty page. */}
                  <option value="">{hero.anyPriceLabel}</option>
                  {priceOptions.map((price) => (
                    <option key={price} value={price}>
                      {formatPrice(price)} / mo
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden
                  className="pointer-events-none absolute bottom-[11px] right-5 size-3.5 text-mk-muted"
                  strokeWidth={2}
                />
              </SearchField>

              <div className="mx-1 hidden h-8 w-px shrink-0 bg-mk-line lg:block" />

              <SearchField label={hero.bedsLabel} htmlFor="hero-beds">
                <select
                  id="hero-beds"
                  name="beds"
                  defaultValue=""
                  className={cn(fontDM, fieldControl)}
                >
                  {/* Only the counts the portfolio has: a picker offering
                      Studio to an install with none is a promise it breaks on
                      the very next screen. */}
                  {availableBedOptions(facets.bedCounts).map((option) => (
                    <option
                      key={option.label}
                      value={option.value ?? ""}
                    >
                      {option.value === null ? hero.anyBedsLabel : option.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden
                  className="pointer-events-none absolute bottom-[11px] right-5 size-3.5 text-mk-muted"
                  strokeWidth={2}
                />
              </SearchField>

              <button
                type="submit"
                className={cn(
                  fontDM,
                  "flex h-[52px] shrink-0 items-center justify-center gap-2 rounded-full bg-mk-invert px-6 text-[14px] font-semibold text-mk-invert-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand lg:w-[148px]",
                )}
              >
                <Search className="size-4" />
                {hero.searchLabel}
              </button>
            </form>
          </div>
        </section>

        {/* Properties */}
        <section
          id="properties"
          className={cn(
            sectionX,
            // Extra top padding at lg only: the hero's search bar hangs half
            // its height into this section.
            "flex scroll-mt-24 flex-col gap-8 pb-14 pt-14 lg:gap-10 lg:pb-16 lg:pt-24",
          )}
        >
          <div className="flex flex-col gap-3">
            <h2
              className={cn(
                fontInstrument,
                "text-[32px] font-bold leading-[1.15] tracking-[-0.4px] text-mk-ink",
              )}
            >
              {listingRail.heading}
            </h2>
          </div>

          {/* A real portfolio with nothing free reaches this rail empty — the
              demo homes no longer paper over it, so the band says so rather
              than opening a hole between its heading and its button. */}
          {cardListings.length === 0 ? (
            <div className="rounded-[20px] border border-mk-line bg-mk-surface px-6 py-12 text-center">
              <p className={cn(fontDM, "text-[15px] font-semibold text-mk-ink")}>
                Nothing is available to rent right now
              </p>
              <p className="pt-1.5 text-[13.5px] text-mk-faint">
                Browse the full portfolio to see what is coming up.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {cardListings.map((listing) => (
                <ListingCard key={listing.id} listing={listing} />
              ))}
            </div>
          )}

          {/* One call to action, not two. This used to be an "Explore All ›"
              chip in the header plus a "View All" pill here, both pointing at
              the same page with different labels and different arrow glyphs. */}
          <div className="flex justify-center pt-2">
            <Link
              href="/properties"
              className="group inline-flex items-center gap-2 rounded-full border border-mk-line-strong px-6 py-2.5 text-[13.5px] font-bold text-mk-ink transition-colors hover:border-mk-ink hover:bg-mk-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand"
            >
              {listingRail.ctaLabel}
              <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </section>

        {/* Features — the band is nothing but its cards, so an admin who
            deleted all three gets no band rather than a bare blue panel. */}
        {features.items.length > 0 && (
          <section className={sectionX}>
            <div className="grid grid-cols-1 gap-10 rounded-[28px] bg-gradient-to-br from-[#1a56ff] via-[#3f74ff] to-[#8fb0ff] px-6 py-9 md:grid-cols-3 md:gap-x-14 md:px-10 lg:gap-10 lg:gap-x-20 lg:px-14 lg:py-12 dark:from-[#1442cc] dark:via-[#2b5ce6] dark:to-[#5f8bff]">
              {features.items.map((item) => {
                const Icon = publicSiteIcon(item.icon);
                return (
                  <div key={item.title} className="flex flex-col gap-3">
                    <Icon className="size-7 text-white" strokeWidth={1.5} />
                    <div className="flex flex-col gap-1.5">
                      <h3
                        className={cn(
                          fontInstrument,
                          "text-[20px] font-bold leading-[1.2] text-white",
                        )}
                      >
                        {item.title}
                      </h3>
                      <p
                        className={cn(
                          fontDM,
                          "text-[14px] leading-[1.6] text-white/85",
                        )}
                      >
                        {item.body}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section
          id="how-it-works"
          className={cn(sectionX, sectionY, "flex scroll-mt-24 flex-col gap-10 lg:gap-12")}
        >
          <div className="flex flex-col gap-5">
            <h2
              className={cn(
                fontInstrument,
                "text-[32px] font-bold leading-[1.15] tracking-[-0.4px] text-mk-ink",
              )}
            >
              {howItWorks.heading}
            </h2>
            <div className="flex items-center gap-6">
              <div className="h-px w-[100px] shrink-0 bg-mk-line-strong" />
              <p className="text-[14px] uppercase tracking-[0.56px] text-mk-muted">
                {howItWorks.eyebrow}
              </p>
            </div>
          </div>
          {howItWorks.steps.length > 0 && (
            <ol className="grid grid-cols-1 gap-10 md:grid-cols-3">
              {/* Keyed by position: `num` is free-text in the editor, so two
                  steps can legitimately carry the same numeral. */}
              {howItWorks.steps.map((step, index) => (
                <li key={index} className="flex flex-col gap-8">
                  <div className="flex flex-col gap-3">
                    <p
                      className={cn(
                        fontMono,
                        "text-[12px] font-bold text-mk-muted",
                      )}
                    >
                      {step.eyebrow}
                    </p>
                    {/* Portrait crops turn into 500px-tall blocks on a phone, so
                        the tall frame only kicks in once there are columns.

                        The frame renders even without a photo: next/image throws
                        on an empty `src`, and a step saved with the image field
                        cleared must not take the homepage down. */}
                    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[20px] bg-mk-surface-2 md:aspect-[3/4]">
                      {step.image && (
                        <Image
                          src={step.image}
                          alt=""
                          fill
                          sizes="(max-width: 768px) 100vw, 33vw"
                          className="object-cover"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center gap-3">
                      <span className={cn(fontMono, "text-[18px] text-mk-muted")}>
                        {step.num}
                      </span>
                      <div className="h-px flex-1 bg-mk-line" />
                    </div>
                    <h3
                      className={cn(
                        fontInstrument,
                        // 24px is the ceiling the step titles were designed
                        // for; the smaller steps below it keep the heading in
                        // proportion once the grid collapses to one column.
                        "text-[20px] font-semibold text-mk-ink sm:text-[22px] lg:text-[24px]",
                      )}
                    >
                      {step.title}
                    </h3>
                    <p className="text-[14px] leading-[1.65] text-mk-muted">
                      {step.body}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* FAQ */}
        <FaqSection
          heading={faq.heading}
          eyebrow={faq.eyebrow}
          categories={faq.categories}
        />

        <MarketingFooter />
      </div>
    </div>
  );
}
