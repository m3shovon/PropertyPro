/**
 * The phone rule, in one place.
 *
 * Three copies of "is this a phone number" used to live in `utils.ts`,
 * `utils/formatting.ts` and the checkout algorithms, and all three assumed a
 * North American shape: at least ten digits. That rejects real numbers from
 * most of the world — a Norwegian mobile is eight digits, a Faroese one six,
 * and any of them typed without a country code fails a ten-digit floor.
 *
 * So the only thing checked here is the digit count, against the range E.164
 * actually allows, plus a character check so "call me" and "12e4" still fail.
 * Country-specific length tables are deliberately absent: getting them wrong
 * turns a signup form into a wall, and the number is verified by using it, not
 * by this function.
 *
 * Deliberately free of `server-only` and of any import: validation schemas, the
 * checkout algorithms and unit tests all pull this in, and they run outside the
 * Next.js server bundle.
 */

/** Shortest real number in service (Niue, Tokelau) is 4 national + 3 country. */
export const PHONE_MIN_DIGITS = 6;
/** E.164 caps an international number at 15 digits, country code included. */
export const PHONE_MAX_DIGITS = 15;

/** A leading `+`, then digits and the punctuation people type between them. */
const PHONE_SHAPE = /^\+?[\d\s().\-/]+$/;

/**
 * The digits that count towards the E.164 length: `00` in front is a dialling
 * prefix for `+`, not part of the number, and counting it would reject a
 * correctly written 15-digit international number.
 */
function significantDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("00") ? digits.slice(2) : digits;
}

/**
 * Accepts any country's format: `+8801857526232`, `+47 123 45 678`,
 * `(555) 123-4567`, `555.123.4567`, `0044 7700 900123`.
 */
export function isValidPhoneNumber(phone: string): boolean {
  if (!phone || typeof phone !== "string") return false;

  const trimmed = phone.trim();
  if (!PHONE_SHAPE.test(trimmed)) return false;

  const digits = significantDigits(trimmed);
  return digits.length >= PHONE_MIN_DIGITS && digits.length <= PHONE_MAX_DIGITS;
}

/**
 * Normalizes a phone number by removing formatting characters but keeping the
 * `+` for international numbers.
 */
export function normalizePhoneNumber(phone: string): string {
  if (!phone) return "";

  const trimmed = phone.trim();

  // Keep + at the beginning if present, remove all other non-digits
  if (trimmed.startsWith("+")) {
    return "+" + trimmed.slice(1).replace(/\D/g, "");
  }

  return trimmed.replace(/\D/g, "");
}
