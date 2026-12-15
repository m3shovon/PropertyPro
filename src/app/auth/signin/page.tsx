import { redirect } from "next/navigation";

import { cn } from "@/lib/utils";
import { landingFontVariables } from "@/components/landing/fonts-extra";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import { anyPublicPageEnabled } from "@/lib/public-site/content";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";
import { auth } from "@/lib/auth";
import { safeCallbackUrl } from "@/lib/safe-callback-url";
import { SignInClient } from "./sign-in-client";
import { getPublicBranding } from "@/lib/utils/public-branding";

export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  // A real session lookup, not a cookie sniff: the proxy deliberately leaves
  // this direction alone (a stale cookie would ping-pong between its two
  // redirects), so the page itself is what sends an already-signed-in visitor
  // where they were headed instead of asking them to sign in again. auth() is
  // request-memoised, so the marketing header below shares this lookup.
  // Deactivated accounts fall through to the form: the dashboard would only
  // turn them away, and the form's error copy tells them why.
  const session = await auth();
  if (session?.user?.isActive) {
    redirect(safeCallbackUrl((await searchParams).callbackUrl));
  }

  const [branding, config] = await Promise.all([
    getPublicBranding(),
    getPublicSiteConfig(),
  ]);

  /**
   * Sign-in is the front door of the public site whenever there is one, so it
   * wears the same chrome — but only while something is actually reachable
   * behind it. With every page switched off the header would be a wordmark
   * above a nav with nothing in it, wrapped around the one screen still
   * standing, so the form goes back to carrying itself.
   *
   * Any single live page is enough: the header filters its own links down to
   * what is on (see visibleNavLinks), so a site with only /contact left up
   * still gets a coherent bar rather than one advertising dead routes.
   */
  const withSiteChrome = anyPublicPageEnabled(config);

  if (!withSiteChrome) {
    return <SignInClient initialBranding={branding} />;
  }

  return (
    <div
      className={cn(
        ...landingFontVariables,
        "flex min-h-screen w-full flex-col bg-mk-canvas text-mk-body",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      {/* Outside the 1440px wrapper, like every public page: the bar's surface
          has to run the full width of the viewport while capping its own
          tracks at that width. */}
      <MarketingHeader active="Sign in" showSignIn={false} />

      <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col">
        <SignInClient initialBranding={branding} withSiteChrome />
        <MarketingFooter />
      </div>
    </div>
  );
}
