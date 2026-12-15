/**
 * PropertyPro - Global Display/Branding Owner (server-side)
 *
 * Display & branding is ONE app-wide setting managed by admins. Every reader
 * (in-app settings UI, login page, PWA manifest, favicon, emails, invoice &
 * receipt PDFs) must resolve the SAME owner so branding never diverges between
 * surfaces or between accounts.
 *
 * The owner is the oldest active admin resolved by ACCESS PROFILE, so custom
 * roles that carry admin-level access also qualify (not just the literal
 * `UserRole.ADMIN`). Returns null only when no active admin exists (e.g. a
 * fresh install), letting callers fall back to sane defaults.
 */

import connectDB from "@/lib/mongodb";
import { User } from "@/models";
import { resolveAccessProfile } from "@/lib/server-permissions";

export async function resolveGlobalDisplayOwnerId(): Promise<string | null> {
  await connectDB();

  const activeUsers = await User.find({ isActive: true })
    .select("_id role createdAt")
    .sort({ createdAt: 1 })
    .lean();

  for (const activeUser of activeUsers as Array<{
    _id: { toString(): string };
    role?: string;
  }>) {
    const accessProfile = await resolveAccessProfile(activeUser.role);
    if (accessProfile.isAdmin) {
      return activeUser._id.toString();
    }
  }

  return null;
}
