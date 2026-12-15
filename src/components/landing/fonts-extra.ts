import { Outfit, Plus_Jakarta_Sans } from "next/font/google";
import { homeFontVariables } from "./fonts";

/**
 * The two faces only the contact and property-detail pages use.
 *
 * Kept out of `fonts.ts` on purpose: next/font emits a preload for every family
 * instantiated anywhere in a route's module graph, so leaving these in the
 * shared module made the homepage download six typefaces to render four.
 * Import from here only on a page that actually sets this type.
 */
export const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });
export const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta",
});

export const fontOutfit = "font-[family-name:var(--font-outfit)]";
export const fontJakarta = "font-[family-name:var(--font-plus-jakarta)]";

/** All six landing font variables, ready to spread onto a page wrapper. */
export const landingFontVariables = [
  ...homeFontVariables,
  outfit.variable,
  plusJakartaSans.variable,
];
