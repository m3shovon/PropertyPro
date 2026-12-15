import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * Route-level sign-in redirects (Next 16's proxy — the renamed middleware).
 *
 * This is a cookie-presence check only. getSessionCookie reads the better-auth
 * session cookie — including its `__Secure-` production name — without touching
 * the database, which is all a proxy should do: the absence of the cookie is
 * proof the visitor is signed out, so bouncing them to sign-in here saves a
 * full dashboard render that would only discover the same thing client-side.
 *
 * The presence of the cookie proves nothing (it may be expired or revoked), so
 * the affirmative checks stay where they always were: every API route resolves
 * the session for real, and the dashboard layout falls back to sign-in when the
 * session turns out to be dead. For the same reason the proxy does NOT bounce
 * cookie-holders away from /auth/signin — a stale cookie would loop them
 * between the two redirects forever. The sign-in page does that with a real
 * session lookup instead.
 *
 * callbackUrl carries the intercepted path so sign-in can return the visitor
 * to the page they actually asked for. It is validated on the way back out
 * (see safe-callback-url.ts), not here — this side only ever writes a path the
 * router itself produced.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (getSessionCookie(request)) return NextResponse.next();

  const signIn = new URL("/auth/signin", request.url);
  signIn.searchParams.set("callbackUrl", pathname + search);
  return NextResponse.redirect(signIn);
}

export const config = {
  // Everything behind authentication, and nothing public: running on public
  // pages would buy nothing (they render for everyone) and would put a
  // redirect hop in front of every marketing visit.
  matcher: ["/dashboard/:path*"],
};
