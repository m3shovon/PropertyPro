/**
 * PropertyPro - NextAuth -> Better Auth data migration
 *
 * Usage: pnpm db:migrate-better-auth [--dry-run]
 *
 * Better Auth keeps a credential's password hash on an `account` record rather
 * than on the user, so an existing deployment has every hash in the wrong place
 * the moment the library is swapped. This script moves them.
 *
 * It is deliberately additive and idempotent: it writes `auth_accounts` rows and
 * two derived fields onto `users`, and never deletes or rewrites an existing
 * password. Running it twice changes nothing the second time, and running it
 * against a half-migrated database finishes the job.
 *
 * Because the bcrypt hashes are carried across verbatim — and `better-auth.ts`
 * verifies with the same bcrypt that wrote them — no user has to reset a
 * password. Existing sessions are not migrated: JWT sessions have no server-side
 * record to convert, so everyone signs in once more after the upgrade.
 */

import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import { MongoClient, ObjectId } from "mongodb";

import {
  REQUIRED_SCHEMA_VERSION,
  setSchemaVersion,
} from "@/lib/schema-version";

const DRY_RUN = process.argv.includes("--dry-run");

interface Summary {
  usersScanned: number;
  accountsCreated: number;
  accountsAlreadyPresent: number;
  usersWithoutPassword: number;
  emailVerifiedFlagsSet: number;
  namesBackfilled: number;
  staleSessionsRemoved: number;
}

async function migrate(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("❌ MONGODB_URI is not set. Check .env.local.");
    process.exit(1);
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 30000 });
  const summary: Summary = {
    usersScanned: 0,
    accountsCreated: 0,
    accountsAlreadyPresent: 0,
    usersWithoutPassword: 0,
    emailVerifiedFlagsSet: 0,
    namesBackfilled: 0,
    staleSessionsRemoved: 0,
  };

  try {
    await client.connect();
    const db = client.db();
    const users = db.collection("users");
    const accounts = db.collection("auth_accounts");

    // One credential account per user. The unique index is what makes a second
    // run a no-op rather than a source of duplicate logins.
    if (!DRY_RUN) {
      await accounts.createIndex(
        { providerId: 1, accountId: 1 },
        { unique: true, name: "provider_account_unique" }
      );
      await accounts.createIndex({ userId: 1 }, { name: "account_user" });

      // Read by key on every rate-limited auth request, pruned by lastRequest
      // range. Not unique: Better Auth handles create-vs-update itself, and a
      // unique key would turn a first-hit race into a storage error. No TTL —
      // lastRequest is a millisecond number, not a Date, so a TTL index would
      // simply never fire.
      const rateLimits = db.collection("auth_rate_limits");
      await rateLimits.createIndex({ key: 1 }, { name: "rate_limit_key" });
      await rateLimits.createIndex(
        { lastRequest: 1 },
        { name: "rate_limit_last_request" }
      );

      const verifications = db.collection("auth_verifications");
      await verifications.createIndex(
        { identifier: 1 },
        { name: "verification_identifier" }
      );
      await verifications.createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0, name: "verification_expiry_ttl" }
      );

      // Better Auth's own sign-in resolves users by bare { email } equality,
      // which the partial unique index (filtered on deletedAt: null) cannot
      // serve — without this, every credential sign-in collection-scans users.
      // Plain and non-unique: uniqueness stays with the partial index.
      await users.createIndex({ email: 1 }, { name: "email_lookup" });
    }

    // Drop every pre-migration session row. They were written by the old
    // tracker alongside a JWT, so their tokens are ones Better Auth never
    // issued and no browser can present — they cannot authenticate, but left in
    // place they show up on the admin "active sessions" screen as live logins
    // until they expire. Everyone is signed out by this upgrade anyway, so
    // there is nothing to preserve.
    //
    // `isRevoked` is the discriminator: it came from the old Mongoose schema's
    // default, so every legacy row carries it and no Better Auth row does. Do
    // NOT key this off `token` — the session model maps `token` onto the
    // `sessionToken` column, so that field is absent from new rows too and the
    // filter would match live sessions and sign everyone out on every run.
    const STALE_SESSION_FILTER = { isRevoked: { $exists: true } };
    const staleSessions = await db
      .collection("user_sessions")
      .countDocuments(STALE_SESSION_FILTER);
    summary.staleSessionsRemoved = staleSessions;
    if (!DRY_RUN && staleSessions > 0) {
      await db.collection("user_sessions").deleteMany(STALE_SESSION_FILTER);
    }

    // The hot-path session indexes must exist at cutover, not whenever
    // Mongoose autoIndex happens to build them (it races first traffic and is
    // off in hardened deployments): every authenticated request resolves the
    // cookie against sessionToken, the sessions screen lists by userId, and
    // the TTL keeps dead rows from accumulating. Built AFTER the stale-row
    // purge above so the unique build can never trip over legacy duplicates,
    // and named as Mongoose would name them so a later autoIndex pass finds
    // them in place instead of erroring on a same-keys-different-name
    // conflict. createIndex is idempotent, so re-runs are no-ops.
    if (!DRY_RUN) {
      const sessions = db.collection("user_sessions");
      await sessions.createIndex({ sessionToken: 1 }, { unique: true });
      await sessions.createIndex({ userId: 1 });
      await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    }

    const cursor = users.find({}, {
      projection: {
        _id: 1,
        email: 1,
        password: 1,
        firstName: 1,
        lastName: 1,
        name: 1,
        emailVerified: 1,
        emailVerifiedFlag: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    });

    // One round trip for every existing credential account, checked in memory
    // inside the loop: the previous per-user findOne cost ~N sequential round
    // trips, which is minutes of avoidable wall-clock on a large install while
    // the app sits behind the schema gate. Idempotency is unchanged — the
    // unique index above still backstops a concurrent or repeated run.
    const existingCredentialIds = new Set<string>(
      (
        await accounts
          .find({ providerId: "credential" }, { projection: { accountId: 1 } })
          .toArray()
      ).map((account) => String(account.accountId))
    );

    for await (const user of cursor) {
      summary.usersScanned += 1;
      const userId = user._id as ObjectId;
      const now = new Date();

      // ---- 1. Move the password hash into a credential account -------------
      if (typeof user.password === "string" && user.password.length > 0) {
        if (existingCredentialIds.has(userId.toString())) {
          summary.accountsAlreadyPresent += 1;
        } else {
          summary.accountsCreated += 1;
          if (!DRY_RUN) {
            await accounts.insertOne({
              userId,
              // Better Auth stores the provider's own identifier here; for a
              // credential account that is the user itself.
              accountId: userId.toString(),
              providerId: "credential",
              // Carried over verbatim: still bcrypt, still the same cost, so the
              // user's existing password keeps working.
              password: user.password,
              createdAt: user.createdAt ?? now,
              updatedAt: now,
            });
          }
        }
      } else {
        summary.usersWithoutPassword += 1;
      }

      // ---- 2. Derive the fields Better Auth needs ---------------------------
      const updates: Record<string, unknown> = {};

      // The app's `emailVerified` is a Date and other code reads it, so Better
      // Auth was pointed at its own boolean field instead of overwriting it.
      if (user.emailVerifiedFlag === undefined) {
        updates.emailVerifiedFlag = Boolean(user.emailVerified);
        summary.emailVerifiedFlagsSet += 1;
      }

      // Better Auth requires `name`; the model only ever stored the halves.
      if (!user.name) {
        const composed = [user.firstName, user.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (composed) {
          updates.name = composed;
          summary.namesBackfilled += 1;
        }
      }

      if (Object.keys(updates).length > 0 && !DRY_RUN) {
        await users.updateOne({ _id: userId }, { $set: updates });
      }
    }

    console.log(
      `\n${DRY_RUN ? "DRY RUN — nothing was written" : "Migration complete"}\n`
    );
    console.log(`  users scanned .............. ${summary.usersScanned}`);
    console.log(`  credential accounts created  ${summary.accountsCreated}`);
    console.log(`  already migrated ........... ${summary.accountsAlreadyPresent}`);
    console.log(`  users without a password ... ${summary.usersWithoutPassword}`);
    console.log(`  emailVerifiedFlag set ...... ${summary.emailVerifiedFlagsSet}`);
    console.log(`  names backfilled ........... ${summary.namesBackfilled}`);
    console.log(`  stale sessions removed ..... ${summary.staleSessionsRemoved}`);

    if (summary.usersWithoutPassword > 0) {
      console.log(
        `\n  Note: ${summary.usersWithoutPassword} user(s) have no password — ` +
          `OAuth-only or invited-but-never-activated accounts. They sign in via ` +
          `their provider or the invitation link, so they need no credential row.`
      );
    }

    // Stamped last: until this is written the app refuses to serve API
    // requests, so a run that dies halfway leaves the gate closed and the
    // operator is told to run the migration again rather than being handed a
    // half-migrated deployment that looks healthy.
    if (!DRY_RUN) {
      await setSchemaVersion(db, REQUIRED_SCHEMA_VERSION);
      console.log(`  schema version ............. v${REQUIRED_SCHEMA_VERSION}`);
      console.log(
        "\n  Everyone will be signed out once: JWT sessions have no server-side\n" +
          "  record to carry over. Passwords are unchanged.\n"
      );
    }
  } catch (error) {
    console.error("❌ Migration failed:", error);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

migrate();
