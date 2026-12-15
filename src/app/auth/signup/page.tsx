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
import { SignUpClient } from "./sign-up-client";
import { getPublicBranding } from "@/lib/utils/public-branding";

export const dynamic = "force-dynamic";

export default async function SignUpPage() {
  // Same guard as the sign-in page: a signed-in visitor filing a second
  // tenant application under another email is a support ticket, not a flow.
  const session = await auth();
  if (session?.user?.isActive) {
    redirect("/dashboard");
  }

  const [branding, config] = await Promise.all([
    getPublicBranding(),
    getPublicSiteConfig(),
  ]);

  /**
   * Registration is the other half of the front door, so it wears the same
   * chrome as sign-in and on the same condition — see the sign-in page for
   * why: with every public page switched off the header is a wordmark above an
   * empty nav, and the form goes back to carrying itself.
   *
   * No `active`: the application form is not one of the configured nav
   * destinations, so nothing in the bar should read as the current page.
   */
  const withSiteChrome = anyPublicPageEnabled(config);

  if (!withSiteChrome) {
    return <SignUpClient initialBranding={branding} />;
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
      <MarketingHeader />

      <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col">
        <SignUpClient initialBranding={branding} withSiteChrome />
        <MarketingFooter />
      </div>
    </div>
  );
}
