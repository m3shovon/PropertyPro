import "server-only";

import { cache } from "react";
import { headers } from "next/headers";

import { auth as betterAuth } from "./better-auth";
import connectDB from "./mongodb";
import User from "@/models/User";
import { UserRole } from "@/types";
import { isLockActive } from "./lockout-policy";
import {
  hasRequiredRole,
  isAdminRole,
  isManagerRole,
  isTenantRole,
} from "./role-utils";

/**
 * Compatibility layer over Better Auth.
 *
 * `auth()` returns the same session shape the app has always consumed —
 * `session.user.{id,role,isActive,…}` plus `session.sessionId` — so the ~30
 * route handlers and `withAccessAndDB` that call it did not have to change when
 * the underlying library did. Anything new should prefer importing the Better
 * Auth instance from `./better-auth` directly.
 *
 * The profile fields below are read fresh from the Mongoose model on every
 * call, exactly as the old NextAuth `session` callback did, so deactivating or
 * deleting a user takes effect on their next request instead of whenever their
 * token happened to rotate.
 */

export interface AppSessionUser {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  name?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  bio?: string;
  location?: string;
  city?: string;
  website?: string;
  address?: string;
  phone?: string;
  createdAt?: Date;
}

export interface AppSession {
  user: AppSessionUser;
  sessionId?: string;
  expires?: string;
}

/**
 * Request-memoised via React cache(): a single render pass may ask for the
 * session from several components (the marketing header, the page body, the
 * sign-in gate), and each bare call is a session read plus a user read. cache()
 * collapses them to one resolution per request and is a no-op outside a render
 * pass, so the ~30 route handlers calling this are unaffected.
 */
export const auth = cache(async (): Promise<AppSession | null> => {
  const result = await betterAuth.api.getSession({
    headers: await headers(),
  });

  if (!result?.user) return null;

  const userId = String(result.user.id);

  const session: AppSession = {
    user: {
      id: userId,
      email: result.user.email ?? "",
      // Falls back to the least-privileged role rather than trusting a missing
      // value, and is overwritten from the database immediately below.
      role: (result.user as { role?: string }).role ?? UserRole.TENANT,
      isActive: (result.user as { isActive?: boolean }).isActive !== false,
    },
    sessionId: result.session?.id ? String(result.session.id) : undefined,
    expires: result.session?.expiresAt
      ? new Date(result.session.expiresAt).toISOString()
      : undefined,
  };

  try {
    await connectDB();
    const dbUser = await User.findById(userId).select("-password");

    if (dbUser) {
      session.user.role = dbUser.role ?? UserRole.TENANT;
      session.user.isActive = dbUser.isActive ?? false;
      // A blocked account must stop working NOW, not at its next sign-in.
      // The sign-in gate only runs when a session is created, so an admin
      // blocking a compromised account would otherwise change nothing for the
      // sessions it already holds — fold the lock into isActive, which every
      // access wrapper already refuses.
      if (isLockActive(dbUser.isLocked, dbUser.lockedUntil)) {
        session.user.isActive = false;
      }
      session.user.firstName = dbUser.firstName;
      session.user.lastName = dbUser.lastName;
      session.user.name = `${dbUser.firstName || ""} ${dbUser.lastName || ""}`.trim();
      session.user.avatar = dbUser.avatar;
      session.user.bio = dbUser.bio;
      session.user.location = dbUser.location;
      session.user.city = dbUser.city;
      session.user.website = dbUser.website;
      session.user.address = dbUser.address;
      session.user.phone = dbUser.phone;
      session.user.createdAt = dbUser.createdAt;
    } else {
      // No row (deleted, or soft-deleted — the model's find middleware filters
      // deletedAt:null). Revoke rather than fall back to the session copy,
      // otherwise a deleted account keeps working until its session expires.
      session.user.isActive = false;
    }
  } catch (error) {
    console.error("Session user fetch error:", error);
  }

  return session;
});


export { betterAuth };

// ---------------------------------------------------------------------------
// Role helpers — unchanged, and independent of the auth library.
// ---------------------------------------------------------------------------


export function isAdmin(userRole: string): boolean {
  return isAdminRole(userRole);
}

export function canManageProperties(userRole: string): boolean {
  return isAdminRole(userRole) || isManagerRole(userRole);
}

export function canAccessTenantFeatures(userRole: string): boolean {
  return (
    isAdminRole(userRole) || isManagerRole(userRole) || isTenantRole(userRole)
  );
}


export function canManageUsers(userRole: string): boolean {
  return isAdminRole(userRole);
}

