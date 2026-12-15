"use client";

import { useMemo } from "react";
import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { auth } from "./better-auth";
import { safeCallbackUrl } from "./safe-callback-url";

/**
 * Browser-side auth client.
 *
 * The exported `useSession` / `signIn` / `signOut` deliberately mirror the
 * next-auth/react API the app was built against, so migrating the ~70 call
 * sites was an import-path change rather than a rewrite. Better Auth's own
 * client is exported as `authClient` for anything new — prefer it, and prefer
 * its richer return values (`error`, `isPending`, `refetch`) over the
 * lowest-common-denominator shapes below.
 */

// No baseURL: the client then talks to the origin the page was served from,
// which is always right. Pinning it to NEXT_PUBLIC_APP_URL broke deployments
// that upgraded from v2.3 without setting it — they had only NEXTAUTH_URL — and
// would silently send auth requests to the wrong host behind a reverse proxy.
export const authClient = createAuthClient({
  plugins: [inferAdditionalFields<typeof auth>()],
});

/** The session user as the dashboard consumes it. */
export interface AppSessionUser {
  id: string;
  email: string;
  name?: string;
  role: string;
  isActive: boolean;
  firstName?: string;
  lastName?: string;
  phone?: string;
  avatar?: string;
  image?: string;
}

export interface AppSession {
  user: AppSessionUser;
  sessionId?: string;
  expires?: string;
}

export type SessionStatus = "loading" | "authenticated" | "unauthenticated";

/**
 * next-auth-compatible `useSession`.
 *
 * Returns `{ data, status, update }`. Better Auth reports loading as a boolean
 * and has no notion of an "unauthenticated" state distinct from "no data", so
 * the three-way status the app branches on is reconstructed here.
 */
export function useSession(): {
  data: AppSession | null;
  status: SessionStatus;
  update: () => void;
} {
  const { data, isPending, error, refetch } = authClient.useSession();

  // "unauthenticated" is a verdict, not an absence: several layouts redirect
  // to sign-in the moment they see it. A transient get-session failure at
  // first paint (network blip, server restart) has data=null but is not that
  // verdict — report it as still loading rather than bouncing a genuinely
  // signed-in user to the login form. A 401 is the real thing.
  const status: SessionStatus = isPending
    ? "loading"
    : data?.user
      ? "authenticated"
      : error && error.status !== 401
        ? "loading"
        : "unauthenticated";

  // Memoized on the store snapshot: the underlying nanostores atom only
  // changes identity when the session actually changes, and ~16 dashboard
  // pages key data-fetch effects on this object — a fresh literal per render
  // would re-run them all on every render.
  const session = useMemo<AppSession | null>(() => data?.user
    ? {
        user: {
          id: String(data.user.id),
          email: data.user.email ?? "",
          role: (data.user as { role?: string }).role ?? "tenant",
          isActive: (data.user as { isActive?: boolean }).isActive !== false,
          firstName: (data.user as { firstName?: string }).firstName,
          lastName: (data.user as { lastName?: string }).lastName,
          phone: (data.user as { phone?: string }).phone,
          // The Mongoose model calls it `avatar`; Better Auth maps that column
          // onto `image`. Expose both so either spelling keeps working.
          avatar: data.user.image ?? undefined,
          image: data.user.image ?? undefined,
          name:
            data.user.name ||
            [
              (data.user as { firstName?: string }).firstName,
              (data.user as { lastName?: string }).lastName,
            ]
              .filter(Boolean)
              .join(" ") ||
            undefined,
        },
        sessionId: data.session?.id ? String(data.session.id) : undefined,
        expires: data.session?.expiresAt
          ? new Date(data.session.expiresAt).toISOString()
          : undefined,
      }
    : null, [data]);

  return { data: session, status, update: refetch };
}

/**
 * next-auth-compatible `signIn`.
 *
 * Only the credentials provider resolves rather than redirects, matching how
 * the sign-in page consumes the result: `{ ok, error }` with `error` holding a
 * message to display rather than throwing.
 */
export async function signIn(
  provider: "credentials" | "google" | "github",
  options?: {
    email?: string;
    password?: string;
    callbackUrl?: string;
    redirect?: boolean;
  }
): Promise<{
  ok: boolean;
  error: string | null;
  status: number | null;
  url: string | null;
}> {
  // Validated at every entry point, not just where the query string is read:
  // this wrapper is shared, and a caller that forwards an unchecked value must
  // not be able to turn the post-sign-in redirect into an open redirect.
  const callbackURL = safeCallbackUrl(options?.callbackUrl);

  if (provider === "credentials") {
    // No callbackURL in the body: /sign-in/email would echo it back with
    // redirect:true, and the client's default redirectPlugin then hard-
    // navigates (window.location.href), racing the router.replace the sign-in
    // form performs — a visible flash and a doubled dashboard render.
    // Navigation is the caller's job; `url` below is already sanitized.
    const { data, error } = await authClient.signIn.email({
      email: options?.email ?? "",
      password: options?.password ?? "",
    });

    return {
      ok: !error && Boolean(data),
      error: error?.message ?? (error ? "Unable to sign in" : null),
      // The HTTP status distinguishes refusals the form must word differently
      // — a 429 from the rate limiter is not "wrong password".
      status: error?.status ?? null,
      url: error ? null : callbackURL,
    };
  }

  // The social flow keeps callbackURL: OAuth leaves the site and relies on the
  // redirectPlugin to reach the provider and come back.
  const { error } = await authClient.signIn.social({ provider, callbackURL });
  return {
    ok: !error,
    error: error?.message ?? null,
    status: error?.status ?? null,
    url: error ? null : callbackURL,
  };
}

/** next-auth-compatible `signOut`. */
export async function signOut(options?: {
  callbackUrl?: string;
}): Promise<void> {
  try {
    await authClient.signOut();
  } catch (error) {
    // Navigate anyway: the user asked to leave and must get a definite
    // outcome. If the server call failed the session cookie survives, and the
    // sign-in page's real session check surfaces that immediately (by
    // bouncing back to the dashboard) instead of this failing silently.
    console.error("Sign out request failed:", error);
  }
  if (typeof window !== "undefined") {
    window.location.href = options?.callbackUrl ?? "/auth/signin";
  }
}

/**
 * Kept so the provider tree does not have to change. Better Auth's client holds
 * session state in a store rather than context, so there is nothing to provide.
 */
export function SessionProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactNode {
  return children;
}
