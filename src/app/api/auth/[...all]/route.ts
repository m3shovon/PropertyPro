/**
 * PropertyPro - Better Auth request handler
 *
 * Serves every Better Auth endpoint (sign-in, sign-out, callbacks, session,
 * password reset) under /api/auth/*. The sibling routes in this directory —
 * register, forgot-password, reset-password, setup-password — are the app's own
 * flows and are matched ahead of this catch-all by the router.
 */

import { auth } from "@/lib/better-auth";
import { toNextJsHandler } from "better-auth/next-js";

export const { GET, POST } = toNextJsHandler(auth);
