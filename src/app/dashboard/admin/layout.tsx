import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { hasAnyPermission } from "@/lib/permissions-manager";

// Any capability that gives a reason to be inside the admin area. This is a
// server-side, defense-in-depth gate so a non-admin account cannot render the
// admin shell simply by navigating to /dashboard/admin/* directly. Fine-grained
// actions (create user, manage roles, view audit logs) remain enforced per-page
// by their own API permission guards.
const ADMIN_AREA_PERMISSIONS = [
  "user_view",
  "user_management",
  "role_management",
  "audit_logs",
];

export default async function AdminLayout({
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
  if (!hasAnyPermission(profile.permissions, ADMIN_AREA_PERMISSIONS)) {
    redirect("/dashboard");
  }

  return <>{children}</>;
}
