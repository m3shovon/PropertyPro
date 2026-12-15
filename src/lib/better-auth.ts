import "server-only";

import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { nextCookies } from "better-auth/next-js";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getSessionCookie } from "better-auth/cookies";
import { MongoClient, ObjectId, type Db } from "mongodb";
import bcrypt from "bcryptjs";

import { UserRole } from "@/types";
import { extractIpAddress, parseUserAgent } from "./session-tracker";
import { auditService } from "./audit-service";
import { getSchemaVersionState, schemaUpgradeMessage } from "./schema-version";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "./password-policy";
import {
  MAX_LOGIN_ATTEMPTS,
  clearedLockoutState,
  engagedLockState,
  isLockActive,
} from "./lockout-policy";

/**
 * Better Auth server instance.
 *
 * This file owns the auth library; `src/lib/auth.ts` wraps it in the session
 * shape the rest of the app already consumes, so route handlers and components
 * do not import from here directly.
 *
 * Two decisions shape everything below:
 *
 * 1. Better Auth is pointed at the EXISTING `users` collection rather than a
 *    collection of its own. Leases, payments, tenants and audit records all
 *    reference users by ObjectId, and the Mongo adapter stores `id` as the
 *    native `_id`, so an in-place mapping keeps every one of those references
 *    valid. A second user table would recreate exactly the split-brain the
 *    NextAuth MongoDBAdapter caused, where the adapter and the Mongoose model
 *    both wrote `users` in incompatible shapes.
 *
 * 2. Passwords stay bcrypt. Better Auth keeps the hash on the `account` record
 *    rather than the user, so the migration script moves each existing hash
 *    across, and the custom verify below reads it with the same bcrypt that
 *    wrote it. No customer has to reset a password.
 */

const BCRYPT_ROUNDS = 12;
const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24; // refresh at most daily

const uri = process.env.MONGODB_URI!;

// Reuse the client across hot reloads; a new MongoClient per reload exhausts
// the connection pool in development. `db()` does not require an established
// connection — the driver connects lazily on first use — so this stays
// synchronous and avoids a top-level await in a module the whole app imports.
declare global {
  // eslint-disable-next-line no-var
  var _betterAuthMongoClient: MongoClient | undefined;
}

const client: MongoClient =
  global._betterAuthMongoClient ??
  (global._betterAuthMongoClient = new MongoClient(uri, {
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 30000,
  }));

const db: Db = client.db();

/**
 * The deployment's public base URL, resolved once.
 *
 * The v2.3 names are read as a fallback so an upgraded deployment keeps working
 * without touching its environment — which is the upgrade path UPGRADE.md
 * promises. `baseURL` and `trustedOrigins` must both come from this: deriving
 * the origin list separately meant a deployment that set only NEXTAUTH_URL got
 * a baseURL from its real host and a trusted origin of "http://localhost:3000",
 * and every state-changing auth request failed the origin check in production.
 */
const APP_BASE_URL =
  process.env.BETTER_AUTH_URL ??
  process.env.NEXTAUTH_URL ??
  process.env.NEXT_PUBLIC_APP_URL ??
  "http://localhost:3000";

const socialProviders: Record<string, unknown> = {};

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  socialProviders.google = {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  };
}

if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
  socialProviders.github = {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
  };
}

export const auth = betterAuth({
  appName: "PropertyPro",
  secret:
    process.env.BETTER_AUTH_SECRET ??
    process.env.AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET,
  baseURL: APP_BASE_URL,

  database: mongodbAdapter(db, { client }),

  emailAndPassword: {
    enabled: true,
    // Registration goes through /api/auth/register, which files a tenant
    // application awaiting staff approval. The library's own /sign-up/email
    // endpoint would mint users with no tenantStatus at all — a shape the
    // pending-application gate below never sees — so it stays off.
    disableSignUp: true,
    // Verification is enforced per-role in the sign-in gate rather than here,
    // because tenants are onboarded by staff and must be able to sign in before
    // they have clicked anything.
    requireEmailVerification: false,
    autoSignIn: false,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
    password: {
      hash: async (password) => bcrypt.hash(password, BCRYPT_ROUNDS),
      verify: async ({ password, hash }) => {
        // Migrated hashes are the same bcrypt written by the pre-v4 model, so
        // an existing password keeps working with no reset.
        if (await bcrypt.compare(password, hash)) return true;

        // A miss on a deployment that still has pre-v4 hashes on the user
        // almost certainly means the migration has not been run. The sign-in
        // route is not behind withAccessAndDB, so the schema gate there never
        // fires — say so here instead of letting the operator conclude that
        // the release broke their login.
        await assertSchemaMigrated();
        return false;
      },
    },
  },

  socialProviders,

  user: {
    modelName: "users",
    fields: {
      // The Mongoose model stores an avatar URL; Better Auth calls it `image`.
      image: "avatar",
      // The app's own `emailVerified` is a Date and is read all over the
      // dashboard. Better Auth wants a boolean, so give it its own field
      // instead of overwriting a column other code depends on.
      emailVerified: "emailVerifiedFlag",
    },
    additionalFields: {
      // `input: false` is the security-relevant part: without it these are
      // accepted from the sign-up request body, which is how a self-registering
      // user would hand themselves an admin role.
      role: { type: "string", required: false, defaultValue: UserRole.TENANT, input: false },
      isActive: { type: "boolean", required: false, defaultValue: true, input: false },
      isLocked: { type: "boolean", required: false, defaultValue: false, input: false },
      tenantStatus: { type: "string", required: false, input: false },
      deletedAt: { type: "date", required: false, input: false },
      passwordChangedAt: { type: "date", required: false, input: false },
      firstName: { type: "string", required: false },
      lastName: { type: "string", required: false },
      phone: { type: "string", required: false },
    },
  },

  session: {
    // Reuses the collection the admin "active sessions" screen already reads.
    // Better Auth owns the lifecycle, so there is exactly one source of truth —
    // unlike the previous setup, where a UserSession row was bookkeeping beside
    // a JWT that stayed valid whether or not the row still existed.
    modelName: "user_sessions",
    fields: { token: "sessionToken" },
    expiresIn: SESSION_EXPIRES_IN_SECONDS,
    updateAge: SESSION_UPDATE_AGE_SECONDS,
    additionalFields: {
      // Written by the session hook below and displayed by the sessions screen.
      deviceType: { type: "string", required: false, input: false },
      browser: { type: "string", required: false, input: false },
      os: { type: "string", required: false, input: false },
    },
  },

  account: {
    modelName: "auth_accounts",
    accountLinking: {
      enabled: true,
      // An OAuth identity may only attach to an existing local account when the
      // provider is one we trust to have verified the address. Linking on a
      // bare email match is the classic pre-account-takeover: register a GitHub
      // account against someone's address and inherit their account.
      trustedProviders: ["google"],
      allowDifferentEmails: false,
    },
  },

  verification: { modelName: "auth_verifications" },

  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    storage: "database",
    modelName: "auth_rate_limits",
    customRules: {
      "/sign-in/email": { window: 300, max: 10 },
      "/sign-up/email": { window: 3600, max: 5 },
      "/forget-password": { window: 3600, max: 5 },
      "/reset-password": { window: 3600, max: 10 },
    },
  },

  advanced: {
    // Cookies must not be readable by scripts, and must not ride along on
    // cross-site requests.
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  },

  // Same source as baseURL — see APP_BASE_URL. NEXT_PUBLIC_APP_URL is included
  // as well because it is what the browser bundle is built against, and the two
  // are allowed to differ (a reverse proxy, a custom domain).
  trustedOrigins: Array.from(
    new Set(
      [
        APP_BASE_URL,
        process.env.NEXT_PUBLIC_APP_URL,
        process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
        "https://*.vercel.app",
      ].filter(Boolean)
    )
  ) as string[],

  databaseHooks: {
    session: {
      create: {
        /**
         * The sign-in gate. Runs after credentials or OAuth have been accepted
         * but before a session exists, so it is the one place that covers every
         * provider — the NextAuth version only guarded the credentials path,
         * which let a locked or deactivated user in through Google.
         */
        before: async (session) => {
          const user = await db
            .collection("users")
            .findOne({ _id: toObjectId(session.userId) });

          if (!user) throw new APIError("FORBIDDEN", { message: "Account not found" });
          if (user.deletedAt)
            throw new APIError("FORBIDDEN", { message: "Account not found" });
          if (user.isActive === false)
            throw new APIError("FORBIDDEN", {
              message: "Account is deactivated",
            });

          if (isLockActive(user.isLocked, user.lockedUntil)) {
            throw new APIError("FORBIDDEN", {
              message: user.lockedUntil
                ? "Account is temporarily locked after too many failed sign-in attempts"
                : "Account is blocked. Please contact an administrator",
            });
          }

          // A tenant with no status at all is treated as pending, not let
          // through: the only writers that skip the field are paths outside
          // the application flow, and absence of approval must never read as
          // approval.
          if (
            user.role === UserRole.TENANT &&
            (!user.tenantStatus || PENDING_TENANT_STATUSES.has(user.tenantStatus))
          ) {
            throw new APIError("FORBIDDEN", {
              message: "Your application is still pending approval",
            });
          }
          if (user.role === UserRole.TENANT && user.tenantStatus === "terminated") {
            throw new APIError("FORBIDDEN", {
              message: "Your tenancy application was not approved",
            });
          }

          // Decorate the row with what the admin sessions screen displays.
          const { deviceType, browser, os } = parseUserAgent(session.userAgent);

          return { data: { ...session, deviceType, browser, os } };
        },

        /**
         * Audit the successful sign-in.
         *
         * Runs here rather than on the sign-in endpoint because this is the one
         * point every provider passes through, and it fires only after the gate
         * above has accepted the account — so the log records real sign-ins, not
         * attempts that were about to be refused.
         */
        after: async (session) => {
          try {
            const user = await db
              .collection("users")
              .findOne(
                { _id: toObjectId(session.userId) },
                { projection: { email: 1, role: 1 } }
              );

            await auditService.logLogin(String(session.userId), {
              userId: String(session.userId),
              userEmail: user?.email,
              userRole: user?.role,
              ipAddress: session.ipAddress || undefined,
              userAgent: session.userAgent || undefined,
            });

            // Clear the lockout counter and stamp the login. The Mongoose
            // model's updateLastLogin/resetLoginAttempts used to do this from
            // NextAuth's authorize(); Better Auth never calls them, so doing it
            // here is what keeps lockout and the admin dashboard's "active in
            // the last 24 hours" working.
            await db.collection("users").updateOne(
              { _id: toObjectId(session.userId) },
              { $set: { lastLogin: new Date(), ...clearedLockoutState() } }
            );
          } catch (error) {
            // Never let an audit write break a sign-in.
            console.error("Failed to audit login:", error);
          }
        },
      },
    },
  },

  hooks: {
    /**
     * Sign-out is audited here rather than in the `after` hook below: by the
     * time the response is being returned the session has already been
     * destroyed, leaving nobody to attribute the event to.
     */
    before: createAuthMiddleware(async (ctx) => {
      // The library's own change-password endpoint writes a correct hash but
      // skips the app's invariants: no passwordChangedAt stamp and, unless the
      // caller opts in, no session revocation — so a stolen session would
      // survive the very password change meant to kill it. The app's route
      // (/api/user/change-password) holds those guarantees; this one is closed.
      if (ctx.path === "/change-password") {
        throw new APIError("FORBIDDEN", {
          message: "Password changes go through the account settings screen",
        });
      }

      if (ctx.path !== "/sign-out") return;
      try {
        // Resolve the session straight from the cookie rather than calling
        // auth.api.getSession from inside auth's own configuration, which is
        // re-entrant and silently returned nothing here. getSessionCookie is
        // the library's own reader: unlike a hand-rolled prefix match it also
        // finds the `__Secure-`-prefixed name the cookie carries in
        // production, where a literal "better-auth.session_token=" search
        // matches nothing and silently drops every sign-out audit.
        const raw = ctx.headers ? getSessionCookie(ctx.headers) : null;
        if (!raw) return;

        // The cookie carries "<token>.<signature>"; the row stores the token.
        const token = raw.split(".")[0];
        const row = await db
          .collection("user_sessions")
          .findOne({ sessionToken: token }, { projection: { userId: 1 } });
        if (!row?.userId) return;

        const user = await db
          .collection("users")
          .findOne(
            { _id: toObjectId(row.userId) },
            { projection: { email: 1, role: 1 } }
          );

        await auditService.logLogout(String(row.userId), {
          userId: String(row.userId),
          userEmail: user?.email,
          userRole: user?.role,
          ipAddress: extractIpAddress(ctx.headers as Headers),
          userAgent: ctx.headers?.get("user-agent") ?? undefined,
        });
      } catch (error) {
        console.error("Failed to audit logout:", error);
      }
    }),

    /**
     * The two auth events that never create a session, and so cannot be caught
     * by the session hooks above: a rejected sign-in and a sign-out. Both were
     * audited before the migration and the security overview reads them, so
     * losing them would quietly blind the activity log to failed logins.
     */
    after: createAuthMiddleware(async (ctx) => {
      try {
        const returned = ctx.context.returned;
        const failed = returned instanceof APIError;

        if (ctx.path === "/sign-in/email" && failed) {
          const email =
            typeof ctx.body?.email === "string" ? ctx.body.email : "unknown";
          const reason = String(returned.body?.message ?? "Sign-in refused");
          await auditService.logLoginFailed(email, reason, {
            ipAddress: extractIpAddress(ctx.headers as Headers),
            userAgent: ctx.headers?.get("user-agent") ?? undefined,
          });

          // Only a genuine credential failure (401) counts toward lockout.
          // The sign-in gate's refusals — locked, pending, deactivated — are
          // 403s thrown AFTER the password verified; counting them locked
          // pending tenants out of their own accounts for signing in with the
          // right password. Every refusal is still audited above.
          if (returned.statusCode === 401) {
            await registerFailedLoginAttempt(email);
          }
        }

      } catch (error) {
        // Auditing must never turn a successful request into a failure.
        console.error("Failed to audit auth event:", error);
      }
    }),
  },

  // Must stay last: it lets Better Auth set cookies from server actions.
  plugins: [nextCookies()],
});

const PENDING_TENANT_STATUSES = new Set([
  "application_submitted",
  "under_review",
]);

/**
 * Surface an unfinished upgrade instead of a misleading credential error.
 *
 * Only speaks up when the database still holds pre-v4 password hashes on the
 * user document, which is the unambiguous signature of a deployment whose files
 * were replaced without running the migration. On a correctly migrated
 * deployment this is a single indexed lookup that finds nothing.
 */
/**
 * Count a failed sign-in against the account, locking it at the threshold.
 *
 * Mirrors UserSchema.methods.incrementLoginAttempts, which NextAuth's
 * authorize() used to call and Better Auth does not — without this the
 * per-account lockout the sign-in gate still checks would never engage, leaving
 * only the IP-based rate limit between an attacker and unlimited guesses.
 *
 * Deliberately silent about whether the address exists: the update simply
 * matches nothing for an unknown email, so this cannot be used as an oracle.
 */
async function registerFailedLoginAttempt(email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;

  const users = db.collection("users");
  const now = Date.now();

  // Three individually-atomic steps replace a read-then-$set that lost
  // concurrent updates: K parallel wrong guesses all read the same count and
  // wrote the same count+1, multiplying the guesses an account absorbed
  // before locking by K. `deletedAt: null` both targets the live account and
  // makes each query eligible for the partial email_unique_active index
  // instead of scanning the collection.

  // A lapsed timed lock means this failure starts a fresh streak. Without the
  // reset the counter never came back down, so one typo after the lock
  // expired re-locked the account instantly — and kept doing so forever.
  await users.updateOne(
    {
      email: normalized,
      deletedAt: null,
      isLocked: true,
      lockedUntil: { $lte: new Date(now) },
    },
    { $set: clearedLockoutState() }
  );

  // Count only while no lock is in force: during an active lock the gate is
  // already refusing sign-ins, and counting retries would push the lock's
  // deadline out indefinitely. An admin's manual block (isLocked with no
  // expiry) is excluded by the same clause and survives untouched.
  const counted = await users.findOneAndUpdate(
    { email: normalized, deletedAt: null, isLocked: { $ne: true } },
    { $inc: { failedLoginAttempts: 1 } },
    { returnDocument: "after", projection: { failedLoginAttempts: 1 } }
  );
  if (!counted) return;

  if ((counted.failedLoginAttempts as number) >= MAX_LOGIN_ATTEMPTS) {
    await users.updateOne(
      { _id: counted._id, isLocked: { $ne: true } },
      { $set: engagedLockState(now) }
    );
  }
}

async function assertSchemaMigrated(): Promise<void> {
  // The "is there really anything to migrate" probe that used to live here now
  // sits in getSchemaVersionState, so this gate and the API gate in
  // `api-utils.ts` can no longer disagree — which they did: sign-in let a fresh
  // install through while every API route behind it answered 503.
  const state = await getSchemaVersionState(db);
  if (!state.upgradeRequired) return;

  throw new APIError("SERVICE_UNAVAILABLE", {
    message: schemaUpgradeMessage(state),
  });
}

function toObjectId(value: unknown): ObjectId {
  // The adapter hands ids back as hex strings; the raw driver needs ObjectIds.
  return typeof value === "string" ? new ObjectId(value) : (value as ObjectId);
}

