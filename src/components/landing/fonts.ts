import {
  DM_Sans,
  Instrument_Sans,
  Inter,
  JetBrains_Mono,
} from "next/font/google";

/**
 * Core marketing typefaces — the four the homepage and the listings browser
 * render. Every family a module instantiates ends up in the CSS chunk (and the
 * preload list) of every route that imports that module, so the two faces only
 * the contact and property-detail pages use live in `fonts-extra.ts` instead.
 * Importing from here therefore costs four font files, not six.
 *
 * Fonts are loaded scoped to the public marketing pages (the rest of the app
 * uses Inter globally). Each exposes a CSS variable applied on the page
 * wrapper; the class helpers below reference those variables.
 */
export const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
export const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });
export const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument-sans",
});
export const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

/** Small UI labels — search fields, nav, buttons, card meta. */
export const fontDM = "font-[family-name:var(--font-dm-sans)]";
/** Every marketing heading. One face for headings across the whole site. */
export const fontInstrument = "font-[family-name:var(--font-instrument-sans)]";
/** The "SECTION // 01" step tags. */
export const fontMono = "font-[family-name:var(--font-jetbrains-mono)]";

/** Ready to spread onto a page wrapper. See `landingFontVariables` for the full set. */
export const homeFontVariables = [
  inter.variable,
  dmSans.variable,
  instrumentSans.variable,
  jetBrainsMono.variable,
];
