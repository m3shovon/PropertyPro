/**
 * Releasing an email address held by a soft-deleted account.
 *
 * The correct fix is the partial unique index on User (`email_unique_active`,
 * scoped to `deletedAt: null`), which lets a deleted tenant's address be reused
 * immediately. Databases created before that index still carry the legacy
 * `email_1` index, where a soft-deleted row reserves its address forever and
 * creation fails with E11000 — even though every app-level check passed,
 * because the `pre(/^find/)` hook hides soft-deleted rows from Mongoose.
 *
 * These helpers are the fallback for those databases: on a duplicate-email
 * error, tombstone the dead account's address and let the caller retry once.
 * Once `npm run db:migrate-email-index` has run, this path stops being reached.
 */

import { User } from "@/models";

/** True for a MongoDB duplicate-key error raised by the email index. */
export function isDuplicateEmailError(error: unknown): boolean {
  const err = error as
    | { code?: number; keyPattern?: Record<string, unknown>; message?: string }
    | undefined;
  if (!err || err.code !== 11000) return false;
  if (err.keyPattern && typeof err.keyPattern === "object") {
    return Object.prototype.hasOwnProperty.call(err.keyPattern, "email");
  }
  return Boolean(err.message?.includes("email"));
}

/**
 * Rewrite a soft-deleted account's email so the address becomes free.
 *
 * Reads and writes through the native collection on purpose: the schema's
 * `pre(/^find/)` hook appends `deletedAt: null` to every Mongoose query, so a
 * soft-deleted document is unreachable through the model.
 *
 * Returns true when an address was actually released.
 */
export async function releaseSoftDeletedEmail(
  email: string
): Promise<boolean> {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;

  const collection = User.collection;
  const dead = await collection.findOne({
    email: normalized,
    deletedAt: { $ne: null },
  });
  if (!dead) return false;

  // Keep the tombstone schema-valid (the email `match` regex allows dots but
  // not `+`), so the row stays readable through the model if it is ever loaded.
  const [localPart, domain] = String(dead.email).split("@");
  const stamp = Date.now();
  const tombstone = domain
    ? `deleted.${stamp}.${localPart}@${domain}`
    : `deleted.${stamp}.${localPart}`;

  await collection.updateOne(
    { _id: dead._id },
    {
      $set: {
        email: tombstone,
        // Only set on the first release, so a twice-recycled address still
        // reports the address the account originally signed up with.
        originalEmail: dead.originalEmail ?? dead.email,
      },
    }
  );

  return true;
}
