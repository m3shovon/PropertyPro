import type { Metadata } from "next";
import { NotFoundView } from "@/components/landing/NotFoundView";

/**
 * The 404 for every public listing route — `/properties/[id]`, its unit pages
 * and both checkouts, all of which call notFound() when the id in the URL no
 * longer resolves. That is the common case, not an exotic one: a property gets
 * sold, a unit gets leased and unpublished, and every bookmark, emailed link
 * and indexed search result pointing at it lands here.
 *
 * Nested under /properties on purpose. Next resolves notFound() against the
 * closest boundary, so this one takes the listing-specific copy while the root
 * boundary keeps the generic wording, and neither has to know about the
 * dashboard's own 404.
 */

export const metadata: Metadata = {
  title: "Listing not found",
  description:
    "This home is no longer listed. Search the current portfolio for something similar.",
  // A 404 has nothing worth indexing, and letting a crawler keep it would put
  // a dead listing URL back in results under this page's copy.
  robots: { index: false, follow: true },
};

export default function ListingNotFound() {
  return <NotFoundView variant="listing" />;
}
