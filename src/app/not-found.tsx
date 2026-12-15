import type { Metadata } from "next";
import { NotFoundView } from "@/components/landing/NotFoundView";

/**
 * The app-wide 404 — every URL that matches no route at all, from a typo like
 * `/adsa` to a stale deep link three segments long. Next resolves those against
 * the root boundary rather than the closest one on disk, so `/properties/...`
 * only reaches that segment's own not-found when a page there calls notFound()
 * with an id it cannot resolve. Both are real, so both need a page.
 *
 * It wears the marketing chrome because that is what an unmatched URL almost
 * always is: a visitor or a crawler at the front door, not a signed-in user
 * inside the product. A dashboard route that 404s still gets the dashboard's
 * own page, one segment closer.
 *
 * force-dynamic because the chrome resolves the public-site config and the
 * viewer's session per request. Without it Next would try to freeze this page
 * at build time, which means a build that needs the database up and a header
 * that shows "Apply / Login" to someone who is already signed in.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Page not found",
  description:
    "This page does not exist. Search the portfolio or start from the homes we have open.",
  // Nothing here is worth indexing, and `follow` still lets a crawler take the
  // way out to the listings rather than treating this as a dead end.
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return <NotFoundView variant="page" />;
}
