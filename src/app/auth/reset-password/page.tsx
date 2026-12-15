import { ResetPasswordClient } from "./reset-password-client";
import { getPublicBranding } from "@/lib/utils/public-branding";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  const branding = await getPublicBranding();

  return <ResetPasswordClient initialBranding={branding} />;
}
