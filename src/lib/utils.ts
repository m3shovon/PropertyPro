import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format address object to string
 */
export function formatAddress(address: any): string {
  if (typeof address === "string") {
    return address;
  }

  if (!address || typeof address !== "object") {
    return "Address not available";
  }

  const { street, city, state, zipCode, country } = address;

  if (!street || !city || !state || !zipCode) {
    return "Incomplete address";
  }

  return `${street}, ${city}, ${state} ${zipCode}${country ? `, ${country}` : ""}`;
}

// Phone validation and normalization live in `@/lib/phone`, which every caller
// — including the checkout algorithms and the tests, neither of which can pull
// in clsx — shares. Re-exported here so the existing imports keep working.
export { isValidPhoneNumber, normalizePhoneNumber } from "@/lib/phone";

/**
 * Formats a date string or Date object to a readable format
 */
export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "N/A";

  try {
    const dateObj = typeof date === "string" ? new Date(date) : date;

    if (isNaN(dateObj.getTime())) {
      return "Invalid Date";
    }

    return dateObj.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (error) {
    return "Invalid Date";
  }
}
