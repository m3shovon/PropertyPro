import { SetupPasswordClient } from "./setup-password-client";
import { getPublicBranding } from "@/lib/utils/public-branding";

export const dynamic = "force-dynamic";

export default async function SetupPasswordPage() {
  const branding = await getPublicBranding();

  return <SetupPasswordClient initialBranding={branding} />;
}
