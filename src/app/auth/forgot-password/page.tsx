import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { ForgotPasswordClient } from "./forgot-password-client";
import { getPublicBranding } from "@/lib/utils/public-branding";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  // A signed-in user changes their password from Settings; the anonymous
  // reset flow only generates redundant emails for them.
  const session = await auth();
  if (session?.user?.isActive) {
    redirect("/dashboard");
  }

  const branding = await getPublicBranding();

  return <ForgotPasswordClient initialBranding={branding} />;
}
