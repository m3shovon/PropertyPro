import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { hasAnyPermission } from "@/lib/permissions-manager";

// Any-of, matching /api/public-site. `system_settings` is the fallback grant:
// a custom admin role built before this module shipped cannot possibly carry
// public_site_management yet, and showing it a sidebar entry that bounces
// straight back to /dashboard is a worse failure than being slightly generous.
// Server-side and defense-in-depth — the API enforces the same pair on every
// read and write, so this gate only decides whether the shell renders.
const PUBLIC_SITE_AREA_PERMISSIONS = [
  "public_site_management",
  "system_settings",
];

export default async function PublicSiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  // Not signed in (or deactivated mid-session) -> back to sign-in.
  if (!session?.user || session.user.isActive === false) {
    redirect("/auth/signin");
  }

  const profile = await resolveAccessProfile(session.user.role);
  if (!hasAnyPermission(profile.permissions, PUBLIC_SITE_AREA_PERMISSIONS)) {
    redirect("/dashboard");
  }

  return <>{children}</>;
}
