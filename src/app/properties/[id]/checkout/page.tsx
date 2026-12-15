import { redirect } from "next/navigation";
import {
  demoListings,
  demoToPublicListing,
} from "@/components/landing/listings-data";
import { getPublicListingById } from "@/lib/listings/public-listings";
import type { PublicListing } from "@/lib/listings/types";
import { requirePublicPage } from "@/lib/public-site/guard";

/**
 * Property-level checkout shortcut.
 *
 * A single-unit home has one thing to apply for, and the booking card on its
 * page names the property rather than the unit — so "Lease" points here and
 * this resolves the sole available unit. Everything real lives at the canonical
 * per-unit checkout; keeping one implementation is what stops a single-unit
 * application and a multi-unit one drifting apart.
 *
 * A building with a choice to make redirects back to the property page, where
 * the unit picker is: the applicant has to say which home they want, and
 * guessing on their behalf would silently apply for the cheapest.
 */

export const dynamic = "force-dynamic";

async function resolveListing(id: string): Promise<PublicListing | null> {
  const demo = demoListings.find((entry) => entry.id === id);
  if (demo) return demoToPublicListing(demo);
  return getPublicListingById(id);
}

export default async function PropertyCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePublicPage("propertyDetail");

  const { id } = await params;
  const listing = await resolveListing(id);
  if (!listing) redirect("/properties");

  const propertyHref = `/properties/${listing.id}`;

  // Nothing available, or several to choose between — either way the decision
  // belongs on the property page rather than here.
  if (listing.units.length !== 1) redirect(propertyHref);

  // The lease terms the booking card chose ride along untouched; the canonical
  // page re-validates them against the unit it resolves.
  const query = await searchParams;
  const forwarded = new URLSearchParams();
  for (const key of ["moveIn", "term", "adults", "children", "pets"] as const) {
    const value = query[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (first) forwarded.set(key, first);
  }

  const suffix = forwarded.toString();
  redirect(
    `${propertyHref}/units/${listing.units[0].id}/checkout${suffix ? `?${suffix}` : ""}`,
  );
}
