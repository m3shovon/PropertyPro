/**
 * PropertyPro - Public marketing site content model (pure, shared client+server)
 *
 * The shape behind /dashboard/public-site: which public pages are switched on,
 * where a visitor goes when one is off, and every string the marketing pages
 * render. The raw value is stored loosely on the SystemSettingsNew singleton
 * (`publicSite`); EVERY reader goes through resolvePublicSiteConfig(), which
 * guarantees a usable shape no matter what is (or isn't) stored:
 *   - a fresh install stores nothing and renders the site exactly as shipped
 *   - a half-written section only overrides the keys it actually carries
 *   - a redirect target can never point off-site
 *   - an unknown icon name renders a placeholder instead of crashing a page
 *
 * Lives apart from `public-site.service.ts` (and from anything touching
 * mongoose) so "use client" editors can import the types, the defaults and the
 * icon registry without pulling the database layer into the browser bundle —
 * same split as lib/listings/types.ts vs lib/listings/public-listings.ts.
 */

import {
  BadgeCheck,
  Banknote,
  Building2,
  CalendarDays,
  Camera,
  CircleHelp,
  Clock,
  CreditCard,
  Facebook,
  FileText,
  Github,
  Globe,
  Handshake,
  Heart,
  Home,
  Instagram,
  Key,
  Leaf,
  Linkedin,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SquarePen,
  Star,
  TrendingUp,
  Twitter,
  UserCheck,
  Users,
  Wrench,
  Youtube,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { DEFAULT_PUBLIC_SITE_CONFIG } from "./defaults";

export const PUBLIC_PAGE_KEYS = [
  "home",
  "properties",
  "propertyDetail",
  "contact",
] as const;

export type PublicPageKey = (typeof PUBLIC_PAGE_KEYS)[number];

// ---------------------------------------------------------------------------
// Icons
//
// The CMS stores an icon as a NAME, and a name that came out of a database is
// attacker-shaped input as far as the renderer is concerned. Indexing
// lucide-react with an arbitrary string would happily hand back `createIcons`
// or `undefined` and blow up the page, so the picker is a closed set: the
// registry below is both the whitelist and the lookup table, and the admin UI
// offers exactly PUBLIC_SITE_ICON_NAMES.
//
// Grouped by the job they do (marketing claims, contact rows, social row);
// insertion order is what the picker shows.
// ---------------------------------------------------------------------------

export const PUBLIC_SITE_ICONS = {
  // Feature / trust claims
  UserCheck,
  Wrench,
  SquarePen,
  ShieldCheck,
  BadgeCheck,
  Handshake,
  Key,
  Home,
  Building2,
  Sparkles,
  Heart,
  Star,
  Users,
  TrendingUp,
  Zap,
  Leaf,
  Lock,
  Camera,
  FileText,
  CreditCard,
  Banknote,
  // Contact rows
  Phone,
  Smartphone,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  Clock,
  CalendarDays,
  Globe,
  CircleHelp,
  // Social row
  Instagram,
  Facebook,
  Linkedin,
  Twitter,
  Youtube,
  Github,
} satisfies Record<string, LucideIcon>;

export type PublicSiteIconName = keyof typeof PUBLIC_SITE_ICONS;

export const PUBLIC_SITE_ICON_NAMES = Object.keys(
  PUBLIC_SITE_ICONS,
) as readonly PublicSiteIconName[];

/**
 * What an unrecognised name renders. A question mark is deliberate: a blank
 * slot looks like a layout bug, while this reads as "that pick didn't resolve"
 * to whoever is editing the page.
 */
const FALLBACK_ICON_NAME: PublicSiteIconName = "CircleHelp";

export function isPublicSiteIconName(
  name: unknown,
): name is PublicSiteIconName {
  return (
    typeof name === "string" &&
    // Own-property check, not `in`: "constructor" and "toString" are on every
    // object's prototype chain and are not icons.
    Object.prototype.hasOwnProperty.call(PUBLIC_SITE_ICONS, name)
  );
}

/** Component for a stored icon name; never throws, never returns undefined. */
export function publicSiteIcon(name: string | undefined): LucideIcon {
  return PUBLIC_SITE_ICONS[
    isPublicSiteIconName(name) ? name : FALLBACK_ICON_NAME
  ];
}

// ---------------------------------------------------------------------------
// Content shapes
// ---------------------------------------------------------------------------

export interface SeoContent {
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
}

export interface LinkContent {
  label: string;
  href: string;
}

export interface IconCardContent {
  icon: PublicSiteIconName;
  title: string;
  body: string;
}

export interface StepContent {
  /** The "SECTION // 01" line above the photo. */
  eyebrow: string;
  /** The numeral beside the step title; blank falls back to its position. */
  num: string;
  title: string;
  body: string;
  image: string;
}

export interface FaqItemContent {
  q: string;
  a: string;
}

export interface FaqCategoryContent {
  /**
   * Slug behind the filter chips. Also half of the per-row key the accordion
   * tracks open state with, so the resolver keeps these unique — two
   * categories sharing an id would expand and filter as one.
   */
  id: string;
  label: string;
  items: FaqItemContent[];
}

export interface ContactMethodContent {
  icon: PublicSiteIconName;
  title: string;
  value: string;
  /** Blank renders the value as plain text rather than a link. */
  href: string;
  note: string;
}

export interface PublicSiteConfig {
  /** Master switch for the whole public marketing site. */
  enabled: boolean;
  /** Where a signed-OUT visitor lands when a page is off. Default "/auth/signin". */
  redirectPath: string;
  /** Where a signed-IN visitor lands when a page is off. Default "/dashboard". */
  signedInRedirectPath: string;
  pages: Record<PublicPageKey, { enabled: boolean }>;

  brand: { wordmark: string; logo: string; tagline: string };
  nav: {
    links: LinkContent[];
    signInLabel: string;
    signInLabelShort: string;
    /** The pill's label for a signed-in visitor, when it points at /dashboard. */
    dashboardLabel: string;
  };
  footer: {
    tagline: string;
    navHeading: string;
    legalHeading: string;
    /** Plain labels, not links — no routes exist for these yet. */
    legalLinks: string[];
    /** May contain {year}; run it through formatCopyright(). */
    copyright: string;
    socialLinks: { icon: PublicSiteIconName; label: string; href: string }[];
  };

  home: {
    seo: SeoContent;
    hero: {
      title: string;
      subtitle: string;
      image: string;
      /**
       * Captions for the three search controls. Only the wording is editable:
       * the values behind the pickers are the filters /properties understands,
       * and the place suggestions come from the portfolio itself.
       */
      locationLabel: string;
      locationPlaceholder: string;
      priceLabel: string;
      anyPriceLabel: string;
      bedsLabel: string;
      anyBedsLabel: string;
      searchLabel: string;
    };
    listings: { heading: string; count: number; ctaLabel: string };
    features: { items: IconCardContent[] };
    howItWorks: { heading: string; eyebrow: string; steps: StepContent[] };
    faq: { heading: string; eyebrow: string; categories: FaqCategoryContent[] };
  };
  properties: {
    seo: SeoContent;
    heading: string;
    /**
     * Carries {count} and a {singular|plural} pair, because the sentence it
     * replaces counts the matching homes. Render it through
     * formatPublicSiteCount() so the whole line stays editable instead of the
     * copy being welded around a number.
     */
    subheading: string;
    emptyHeading: string;
    emptyBody: string;
  };
  propertyDetail: {
    /**
     * Fallback only: a resolved listing supplies its own title and
     * description, which are strictly better for search than any fixed copy.
     */
    seo: SeoContent;
    unitsHeading: string;
    nearbyHeading: string;
    ctaLabel: string;
  };
  contact: {
    seo: SeoContent;
    heading: string;
    subtitle: string;
    methods: ContactMethodContent[];
    form: {
      /** Blank by default — the form ships with no heading above it. */
      heading: string;
      subheading: string;
      submitLabel: string;
      /** May contain {name}, the sender's first name. */
      successMessage: string;
    };
  };
}

/**
 * Ceilings the resolver enforces. Exported so the API's zod schema and the
 * admin editors can refuse a 13th nav link up front rather than accepting it
 * and letting the resolver quietly drop it after the save.
 */
export const PUBLIC_SITE_LIMITS = {
  navLinks: 12,
  legalLinks: 12,
  socialLinks: 8,
  features: 6,
  steps: 6,
  faqCategories: 12,
  faqItemsPerCategory: 20,
  contactMethods: 6,
  listingCountMin: 1,
  listingCountMax: 24,
  /**
   * Nothing on a marketing page is a document. The cap is well past the
   * longest FAQ answer anyone would write and exists so a corrupted or
   * malicious settings row cannot make every public render allocate megabytes.
   */
  textLength: 4000,
} as const;

// ---------------------------------------------------------------------------
// Coercion helpers
// ---------------------------------------------------------------------------

function obj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function text(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().slice(0, PUBLIC_SITE_LIMITS.textLength);
  return trimmed || fallback;
}

/**
 * Redirect targets are fed straight to next/navigation's redirect() by the
 * page guard. A stored "https://…" or protocol-relative "//evil.example" would
 * turn a disabled marketing page into an open redirect, so anything that is
 * not a single-slash-rooted path degrades to the default. Backslashes are
 * rejected outright: the URL parser treats "\" as "/" for http(s), so
 * "/\evil.example" resolves off-site exactly like "//evil.example" while
 * sailing past a naive startsWith("//") check.
 */
function internalPath(raw: unknown, fallback: string): string {
  const value = text(raw, fallback);
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (value.includes("\\")) return fallback;
  return value;
}

/**
 * Only an explicit `false` turns something off. A missing key means "never
 * configured", and a truthy-but-not-boolean value (the string "true" a form
 * might post) must not be read as a disable.
 */
function bool(raw: unknown, fallback: boolean): boolean {
  return raw === false ? false : fallback;
}

function clampInt(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const value =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim()
        ? Number(raw)
        : NaN;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.round(value), min), max);
}

function iconName(
  raw: unknown,
  fallback: PublicSiteIconName,
): PublicSiteIconName {
  return isPublicSiteIconName(raw) ? raw : fallback;
}

/**
 * Arrays replace wholesale: `undefined` is "never configured" and falls
 * through to the defaults, but `[]` is an admin who deleted every row and has
 * to get an empty list back rather than the defaults reappearing.
 *
 * Defaults go through the same `normalise` as stored rows, which is also what
 * keeps DEFAULT_PUBLIC_SITE_CONFIG from leaking by reference — it is
 * module-level state shared by every request, and one caller mutating a
 * returned array would poison every later resolve.
 */
function list<T>(
  raw: unknown,
  fallback: readonly unknown[],
  max: number,
  normalise: (entry: unknown, index: number) => T | null,
): T[] {
  const source = Array.isArray(raw) ? raw : fallback;
  const out: T[] = [];
  for (let i = 0; i < source.length && out.length < max; i++) {
    const item = normalise(source[i], i);
    if (item) out.push(item);
  }
  return out;
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "category"
  );
}

function uniqueId(candidate: string, seen: Set<string>): string {
  let id = candidate;
  let suffix = 2;
  while (seen.has(id)) id = `${candidate}-${suffix++}`;
  seen.add(id);
  return id;
}

function resolveSeo(raw: unknown, fallback: SeoContent): SeoContent {
  const src = obj(raw);
  return {
    title: text(src.title, fallback.title),
    description: text(src.description, fallback.description),
    ogTitle: text(src.ogTitle, fallback.ogTitle),
    ogDescription: text(src.ogDescription, fallback.ogDescription),
    ogImage: text(src.ogImage, fallback.ogImage),
  };
}

// Row normalisers. Each drops a row whose load-bearing field is blank —
// a nav link with no href or an FAQ entry with no question is a dead slot on
// the page, and rendering it is worse than losing it.

function linkItem(entry: unknown): LinkContent | null {
  const src = obj(entry);
  const label = text(src.label, "");
  const href = text(src.href, "");
  return label && href ? { label, href } : null;
}

function iconCardItem(entry: unknown): IconCardContent | null {
  const src = obj(entry);
  const title = text(src.title, "");
  if (!title) return null;
  return {
    icon: iconName(src.icon, FALLBACK_ICON_NAME),
    title,
    body: text(src.body, ""),
  };
}

function stepItem(entry: unknown, index: number): StepContent | null {
  const src = obj(entry);
  const title = text(src.title, "");
  if (!title) return null;
  return {
    eyebrow: text(src.eyebrow, ""),
    // The numeral IS the position, so a blank one is derived rather than left
    // empty — reordering the steps in the editor then cannot produce 1, 3, 2.
    num: text(src.num, String(index + 1)),
    title,
    body: text(src.body, ""),
    image: text(src.image, ""),
  };
}

function faqItem(entry: unknown): FaqItemContent | null {
  const src = obj(entry);
  const q = text(src.q, "");
  return q ? { q, a: text(src.a, "") } : null;
}

function contactMethodItem(entry: unknown): ContactMethodContent | null {
  const src = obj(entry);
  const title = text(src.title, "");
  if (!title) return null;
  return {
    icon: iconName(src.icon, FALLBACK_ICON_NAME),
    title,
    value: text(src.value, ""),
    href: text(src.href, ""),
    note: text(src.note, ""),
  };
}

function socialItem(
  entry: unknown,
): { icon: PublicSiteIconName; label: string; href: string } | null {
  const src = obj(entry);
  const label = text(src.label, "");
  if (!label) return null;
  return {
    icon: iconName(src.icon, FALLBACK_ICON_NAME),
    label,
    href: text(src.href, ""),
  };
}

function plainStringItem(entry: unknown): string | null {
  return text(entry, "") || null;
}

// ---------------------------------------------------------------------------
// Resolver
// ---------------------------------------------------------------------------

/**
 * Resolve whatever is stored (possibly nothing) into a complete, guaranteed
 * renderable configuration. Pure — safe on both server and client, and it
 * never throws, because every caller sits on the render path of a public page.
 */
export function resolvePublicSiteConfig(raw: unknown): PublicSiteConfig {
  const defaults = DEFAULT_PUBLIC_SITE_CONFIG;
  const src = obj(raw);

  const pagesSrc = obj(src.pages);
  const pages = {} as Record<PublicPageKey, { enabled: boolean }>;
  for (const key of PUBLIC_PAGE_KEYS) {
    pages[key] = {
      enabled: bool(obj(pagesSrc[key]).enabled, defaults.pages[key].enabled),
    };
  }

  const brandSrc = obj(src.brand);
  const navSrc = obj(src.nav);
  const footerSrc = obj(src.footer);

  const homeSrc = obj(src.home);
  const heroSrc = obj(homeSrc.hero);
  const listingsSrc = obj(homeSrc.listings);
  const featuresSrc = obj(homeSrc.features);
  const howItWorksSrc = obj(homeSrc.howItWorks);
  const faqSrc = obj(homeSrc.faq);

  const propertiesSrc = obj(src.properties);
  const propertyDetailSrc = obj(src.propertyDetail);
  const contactSrc = obj(src.contact);
  const formSrc = obj(contactSrc.form);

  // Ids are unique across the whole FAQ, not per row, because the chips filter
  // by id and the accordion keys open state on it.
  const seenCategoryIds = new Set<string>();

  return {
    enabled: bool(src.enabled, defaults.enabled),
    redirectPath: internalPath(src.redirectPath, defaults.redirectPath),
    signedInRedirectPath: internalPath(
      src.signedInRedirectPath,
      defaults.signedInRedirectPath,
    ),
    pages,

    brand: {
      wordmark: text(brandSrc.wordmark, defaults.brand.wordmark),
      logo: text(brandSrc.logo, defaults.brand.logo),
      tagline: text(brandSrc.tagline, defaults.brand.tagline),
    },

    nav: {
      links: list(
        navSrc.links,
        defaults.nav.links,
        PUBLIC_SITE_LIMITS.navLinks,
        linkItem,
      ),
      signInLabel: text(navSrc.signInLabel, defaults.nav.signInLabel),
      signInLabelShort: text(
        navSrc.signInLabelShort,
        defaults.nav.signInLabelShort,
      ),
      dashboardLabel: text(navSrc.dashboardLabel, defaults.nav.dashboardLabel),
    },

    footer: {
      tagline: text(footerSrc.tagline, defaults.footer.tagline),
      navHeading: text(footerSrc.navHeading, defaults.footer.navHeading),
      legalHeading: text(footerSrc.legalHeading, defaults.footer.legalHeading),
      legalLinks: list(
        footerSrc.legalLinks,
        defaults.footer.legalLinks,
        PUBLIC_SITE_LIMITS.legalLinks,
        plainStringItem,
      ),
      copyright: text(footerSrc.copyright, defaults.footer.copyright),
      socialLinks: list(
        footerSrc.socialLinks,
        defaults.footer.socialLinks,
        PUBLIC_SITE_LIMITS.socialLinks,
        socialItem,
      ),
    },

    home: {
      seo: resolveSeo(homeSrc.seo, defaults.home.seo),
      hero: {
        title: text(heroSrc.title, defaults.home.hero.title),
        subtitle: text(heroSrc.subtitle, defaults.home.hero.subtitle),
        image: text(heroSrc.image, defaults.home.hero.image),
        locationLabel: text(
          heroSrc.locationLabel,
          defaults.home.hero.locationLabel,
        ),
        locationPlaceholder: text(
          heroSrc.locationPlaceholder,
          defaults.home.hero.locationPlaceholder,
        ),
        priceLabel: text(heroSrc.priceLabel, defaults.home.hero.priceLabel),
        anyPriceLabel: text(
          heroSrc.anyPriceLabel,
          defaults.home.hero.anyPriceLabel,
        ),
        bedsLabel: text(heroSrc.bedsLabel, defaults.home.hero.bedsLabel),
        anyBedsLabel: text(heroSrc.anyBedsLabel, defaults.home.hero.anyBedsLabel),
        searchLabel: text(heroSrc.searchLabel, defaults.home.hero.searchLabel),
      },
      listings: {
        heading: text(listingsSrc.heading, defaults.home.listings.heading),
        count: clampInt(
          listingsSrc.count,
          PUBLIC_SITE_LIMITS.listingCountMin,
          PUBLIC_SITE_LIMITS.listingCountMax,
          defaults.home.listings.count,
        ),
        ctaLabel: text(listingsSrc.ctaLabel, defaults.home.listings.ctaLabel),
      },
      features: {
        items: list(
          featuresSrc.items,
          defaults.home.features.items,
          PUBLIC_SITE_LIMITS.features,
          iconCardItem,
        ),
      },
      howItWorks: {
        heading: text(howItWorksSrc.heading, defaults.home.howItWorks.heading),
        eyebrow: text(howItWorksSrc.eyebrow, defaults.home.howItWorks.eyebrow),
        steps: list(
          howItWorksSrc.steps,
          defaults.home.howItWorks.steps,
          PUBLIC_SITE_LIMITS.steps,
          stepItem,
        ),
      },
      faq: {
        heading: text(faqSrc.heading, defaults.home.faq.heading),
        eyebrow: text(faqSrc.eyebrow, defaults.home.faq.eyebrow),
        categories: list(
          faqSrc.categories,
          defaults.home.faq.categories,
          PUBLIC_SITE_LIMITS.faqCategories,
          (entry) => {
            const category = obj(entry);
            const label = text(category.label, "");
            if (!label) return null;
            return {
              id: uniqueId(
                slugify(text(category.id, "") || label),
                seenCategoryIds,
              ),
              label,
              items: list(
                category.items,
                [],
                PUBLIC_SITE_LIMITS.faqItemsPerCategory,
                faqItem,
              ),
            };
          },
        ),
      },
    },

    properties: {
      seo: resolveSeo(propertiesSrc.seo, defaults.properties.seo),
      heading: text(propertiesSrc.heading, defaults.properties.heading),
      subheading: text(
        propertiesSrc.subheading,
        defaults.properties.subheading,
      ),
      emptyHeading: text(
        propertiesSrc.emptyHeading,
        defaults.properties.emptyHeading,
      ),
      emptyBody: text(propertiesSrc.emptyBody, defaults.properties.emptyBody),
    },

    propertyDetail: {
      seo: resolveSeo(propertyDetailSrc.seo, defaults.propertyDetail.seo),
      unitsHeading: text(
        propertyDetailSrc.unitsHeading,
        defaults.propertyDetail.unitsHeading,
      ),
      nearbyHeading: text(
        propertyDetailSrc.nearbyHeading,
        defaults.propertyDetail.nearbyHeading,
      ),
      ctaLabel: text(
        propertyDetailSrc.ctaLabel,
        defaults.propertyDetail.ctaLabel,
      ),
    },

    contact: {
      seo: resolveSeo(contactSrc.seo, defaults.contact.seo),
      heading: text(contactSrc.heading, defaults.contact.heading),
      subtitle: text(contactSrc.subtitle, defaults.contact.subtitle),
      methods: list(
        contactSrc.methods,
        defaults.contact.methods,
        PUBLIC_SITE_LIMITS.contactMethods,
        contactMethodItem,
      ),
      form: {
        heading: text(formSrc.heading, defaults.contact.form.heading),
        subheading: text(formSrc.subheading, defaults.contact.form.subheading),
        submitLabel: text(
          formSrc.submitLabel,
          defaults.contact.form.submitLabel,
        ),
        successMessage: text(
          formSrc.successMessage,
          defaults.contact.form.successMessage,
        ),
      },
    },
  };
}

/**
 * A page is live only while the master switch and its own switch are both on —
 * flipping `enabled` off takes the whole marketing site down without having to
 * clear every per-page toggle first.
 */
export function isPublicPageEnabled(
  config: PublicSiteConfig,
  page: PublicPageKey,
): boolean {
  return config.enabled && config.pages[page]?.enabled !== false;
}

/** True while the master switch is on and at least one page is still live. */
export function anyPublicPageEnabled(config: PublicSiteConfig): boolean {
  return PUBLIC_PAGE_KEYS.some((page) => isPublicPageEnabled(config, page));
}

/**
 * Which gated page a nav href lands on, or null when it points somewhere this
 * module does not control — an external URL, or a custom route the admin added
 * that we have no business second-guessing.
 *
 * `/properties/...` maps to the browse page rather than `propertyDetail`: a nav
 * link into the listings is only worth following if the index it lands on is
 * itself live.
 */
export function publicPageForHref(href: string): PublicPageKey | null {
  const path = href.trim().split(/[?#]/)[0];

  // A bare "/#faq" has an empty path once the fragment is stripped, and the FAQ
  // it scrolls to lives on the home page.
  if (path === "" || path === "/") return "home";
  if (path === "/properties" || path.startsWith("/properties/")) {
    return "properties";
  }
  if (path === "/contact") return "contact";
  return null;
}

/**
 * Nav links minus the ones pointing at a switched-off page.
 *
 * Without this the header happily linked to a disabled page, and following it
 * bounced the visitor to the sign-in screen — which reads as a broken site
 * rather than as a page the owner deliberately took down. Links this module
 * does not recognise are always kept.
 */
export function visibleNavLinks(config: PublicSiteConfig): LinkContent[] {
  return config.nav.links.filter((link) => {
    const page = publicPageForHref(link.href);
    return page === null || isPublicPageEnabled(config, page);
  });
}

/**
 * Where the wordmark should point. Normally the home page, but the chrome also
 * renders on the sign-in screen, where home may be the very page that is off —
 * so it falls back to whatever else is live, and to null when nothing is.
 */
export function firstEnabledPublicPath(
  config: PublicSiteConfig,
): string | null {
  const candidates: { page: PublicPageKey; path: string }[] = [
    { page: "home", path: "/" },
    { page: "properties", path: "/properties" },
    { page: "contact", path: "/contact" },
  ];
  // `propertyDetail` is not a candidate: individual property URLs are per
  // record, and with the browse page off there is no index to send anyone to.
  return (
    candidates.find(({ page }) => isPublicPageEnabled(config, page))?.path ??
    null
  );
}

// ---------------------------------------------------------------------------
// Render-time formatting
// ---------------------------------------------------------------------------

/** "© {year} PropertyPro." -> "© 2026 PropertyPro." */
export function formatCopyright(template: string, year: number): string {
  return template.replace(/\{year\}/g, String(year));
}

/**
 * Fills the count tokens in an editable sentence:
 *   "{count} owner-managed {home|homes} for long-term rent"
 * Pluralisation lives inside the string rather than in the component, so an
 * admin can rewrite the whole line — including which word gets the plural —
 * without a code change, and a translator can drop the token pair entirely in
 * a language that does not inflect there.
 */
export function formatPublicSiteCount(template: string, count: number): string {
  return template
    .replace(/\{([^{}|]+)\|([^{}|]*)\}/g, (_match, singular, plural) =>
      count === 1 ? singular : plural,
    )
    .replace(/\{count\}/g, String(count));
}
