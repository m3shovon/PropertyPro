import bcrypt from "bcryptjs";
import mongoose from "mongoose";

import connectDB from "./mongodb";
import {
  WeakPasswordError,
  validatePasswordStrength,
} from "./password-policy";

/**
 * The single read/write path for a user's password.
 *
 * Better Auth keeps a credential's hash on its `account` record, not on the
 * user, so every place that used to assign `user.password` and lean on the
 * Mongoose pre-save hook now goes through here. Centralising it also means the
 * two things that must accompany a password change — stamping
 * `passwordChangedAt` and destroying existing sessions — cannot be forgotten at
 * one call site and remembered at another, which is how a stolen session used
 * to survive the victim resetting their password.
 *
 * Deliberately NOT marked "server-only", and deliberately not the module the
 * application imports: the seed scripts run under tsx, outside Next.js, where
 * `server-only` does not resolve — and a seed that cannot reach this file is a
 * seed that writes passwords the wrong way, which is exactly the bug this
 * split exists to prevent. Application code must import `./auth-credentials`
 * instead, which re-exports everything below behind that guard.
 */

const BCRYPT_ROUNDS = 12;
const CREDENTIAL_PROVIDER = "credential";

function accountsCollection() {
  return mongoose.connection.collection("auth_accounts");
}

function sessionsCollection() {
  return mongoose.connection.collection("user_sessions");
}

function toObjectId(userId: string | mongoose.Types.ObjectId) {
  return typeof userId === "string"
    ? new mongoose.Types.ObjectId(userId)
    : userId;
}

/**
 * Replace a user's password.
 *
 * Revokes every existing session by default: a password change is the standard
 * response to "someone else is in my account", and it is worthless if the
 * intruder's session keeps working. Pass `revokeSessions: false` only when
 * creating a brand-new account that has no sessions to lose.
 */
export async function setUserPassword(
  userId: string | mongoose.Types.ObjectId,
  plaintextPassword: string,
  options: { revokeSessions?: boolean } = {}
): Promise<void> {
  const { revokeSessions = true } = options;

  const weakness = validatePasswordStrength(plaintextPassword);
  if (weakness) throw new WeakPasswordError(weakness);

  await connectDB();

  const id = toObjectId(userId);
  const hash = await bcrypt.hash(plaintextPassword, BCRYPT_ROUNDS);
  const now = new Date();

  await accountsCollection().updateOne(
    { providerId: CREDENTIAL_PROVIDER, accountId: id.toString() },
    {
      $set: { password: hash, updatedAt: now },
      $setOnInsert: {
        userId: id,
        accountId: id.toString(),
        providerId: CREDENTIAL_PROVIDER,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  await mongoose.connection.collection("users").updateOne(
    { _id: id },
    {
      $set: { passwordChangedAt: now },
      // Clear the pre-migration hash so it cannot linger as a second, stale
      // credential after the real one has moved on.
      $unset: { password: "" },
    }
  );

  if (revokeSessions) {
    await revokeAllUserSessions(id);
  }
}

/**
 * Remove a user's stored credential and sessions.
 *
 * Exists for compensating rollback: `setUserPassword` writes through the raw
 * driver and cannot join a Mongoose transaction, so a flow that creates an
 * account and then fails downstream has to undo the credential itself. Leaving
 * it behind would hold the email address hostage — the applicant's retry would
 * be refused as a duplicate by an account they cannot sign in to.
 *
 * The demo seeds use it for the same reason in reverse: they delete and
 * recreate their accounts, and a credential left behind by the previous run
 * would outlive the user it belonged to.
 */
export async function deleteUserCredentials(
  userId: string | mongoose.Types.ObjectId
): Promise<void> {
  await connectDB();

  const id = toObjectId(userId);
  await accountsCollection().deleteMany({ accountId: id.toString() });
  await sessionsCollection().deleteMany({ userId: id });
}

/** Check a plaintext password against the stored credential. */
export async function verifyUserPassword(
  userId: string | mongoose.Types.ObjectId,
  plaintextPassword: string
): Promise<boolean> {
  await connectDB();

  const id = toObjectId(userId);
  const account = await accountsCollection().findOne({
    providerId: CREDENTIAL_PROVIDER,
    accountId: id.toString(),
  });

  const hash = account?.password;
  if (typeof hash !== "string" || hash.length === 0) return false;

  return bcrypt.compare(plaintextPassword, hash);
}

/** Whether the user has a password at all (OAuth-only accounts do not). */
export async function hasPasswordCredential(
  userId: string | mongoose.Types.ObjectId
): Promise<boolean> {
  await connectDB();

  const account = await accountsCollection().findOne({
    providerId: CREDENTIAL_PROVIDER,
    accountId: toObjectId(userId).toString(),
  });

  return typeof account?.password === "string" && account.password.length > 0;
}

/**
 * Destroy every session belonging to a user.
 *
 * Deleting the rows is what ends the sessions — Better Auth resolves the
 * session token against this collection on each request, so a missing row means
 * the next request is rejected immediately.
 */
export async function revokeAllUserSessions(
  userId: string | mongoose.Types.ObjectId
): Promise<number> {
  await connectDB();

  const result = await sessionsCollection().deleteMany({
    userId: toObjectId(userId),
  });

  return result.deletedCount ?? 0;
}
