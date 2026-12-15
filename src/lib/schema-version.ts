import type { Db } from "mongodb";

// Deliberately NOT marked "server-only": the migration script imports
// setSchemaVersion from here and runs under tsx, outside Next.js, where that
// module does not resolve. Nothing in this file touches a secret — it reads and
// writes a single integer — so the constraint costs nothing.

/**
 * Database schema version gate.
 *
 * PropertyPro ships as source that customers deploy themselves, so a new
 * release arrives as replaced files against a database that has not moved. When
 * a release needs a data migration, the failure mode without this check is
 * miserable and misleading: v4.0 moved every password onto a Better Auth
 * `account` record, so an un-migrated deployment answers every correct password
 * with "Invalid email or password". The operator concludes the upgrade broke
 * their login rather than that they have a migration left to run.
 *
 * Blocking API requests with an instruction is the whole point. It mirrors the
 * database-restore lock in `./backups/operation-lock` — same 503, same shape —
 * because operators have already met that message during a restore.
 */

/**
 * Bump this whenever a release needs a migration, and have that migration call
 * `setSchemaVersion` on success.
 *
 * It is a plain counter, deliberately not tied to the application version:
 * most releases need no migration, so coupling the two would force a bump on
 * every release and make "which schema does this database have" ambiguous. A
 * database that predates this mechanism reads as 0.
 */
export const REQUIRED_SCHEMA_VERSION = 1;

const SCHEMA_CONTROL_COLLECTION = "app_schema";
const STATE_CACHE_MS = 10_000;

export interface SchemaVersionState {
  /** Whether the recorded version meets `REQUIRED_SCHEMA_VERSION`. */
  satisfied: boolean;
  /**
   * Whether the gate must refuse to serve. Not simply `!satisfied` — see
   * `hasUnmigratedAuthData`.
   */
  upgradeRequired: boolean;
  current: number;
  required: number;
}

let cachedState: { value: SchemaVersionState; checkedAt: number } | null = null;

/**
 * Whether this database actually holds anything the migration has yet to move.
 *
 * A version below the requirement is not on its own proof of outstanding work.
 * A database created by this release has never been stamped, so it reads as v0
 * while having nothing whatsoever to migrate — and blocking it would greet
 * every fresh install with an instruction to run a migration against an empty
 * database, which is the exact "broken release" impression the gate exists to
 * avoid. So look for the evidence instead:
 *
 *   - No users at all: a database nobody has set up yet. Nothing to move.
 *   - Users but no `auth_accounts` row: nobody's credential has ever been
 *     written the new way, so this predates the migration. Block. This catches
 *     the OAuth-only deployment too, where no user carries a `password` but the
 *     derived fields and indexes still need building.
 *   - Users and credentials, but a password still sitting on a user document: a
 *     migration that died partway, or one whose final stamp never landed. Block
 *     — a second run is idempotent and finishes the job.
 *
 * That leaves the fresh install (users and credentials, no stray passwords) as
 * the one shape that passes, which is precisely the intent.
 */
async function hasUnmigratedAuthData(db: Db): Promise<boolean> {
  const users = await db.collection("users").countDocuments({}, { limit: 1 });
  if (users === 0) return false;

  const credentials = await db
    .collection("auth_accounts")
    .countDocuments({ providerId: "credential" }, { limit: 1 });
  if (credentials === 0) return true;

  const legacyPasswords = await db
    .collection("users")
    .countDocuments({ password: { $exists: true } }, { limit: 1 });
  return legacyPasswords > 0;
}

/**
 * Read the recorded schema version.
 *
 * Cached briefly: this runs ahead of every authenticated API handler, and the
 * value only changes when a migration script writes it. The evidence probe
 * above rides the same cache — it only runs while the version is short, which
 * on a healthy deployment is never.
 */
export async function getSchemaVersionState(
  db: Db | undefined
): Promise<SchemaVersionState> {
  if (!db) {
    // Nothing to check against yet — never block on an absent connection.
    return {
      satisfied: true,
      upgradeRequired: false,
      current: REQUIRED_SCHEMA_VERSION,
      required: REQUIRED_SCHEMA_VERSION,
    };
  }

  const now = Date.now();
  if (cachedState && now - cachedState.checkedAt < STATE_CACHE_MS) {
    return cachedState.value;
  }

  const doc = await db
    .collection<{ _id: string; version: number }>(SCHEMA_CONTROL_COLLECTION)
    .findOne({ _id: "global" }, { projection: { version: 1 } });

  const current = typeof doc?.version === "number" ? doc.version : 0;
  const satisfied = current >= REQUIRED_SCHEMA_VERSION;
  const value: SchemaVersionState = {
    satisfied,
    upgradeRequired: satisfied ? false : await hasUnmigratedAuthData(db),
    current,
    required: REQUIRED_SCHEMA_VERSION,
  };

  cachedState = { value, checkedAt: now };
  return value;
}

/**
 * Record the schema version for a database that was created by this release.
 *
 * Called by the seed scripts and by first-run admin creation. Refuses to stamp
 * anything that has real work outstanding, so it can never be the thing that
 * masks a pending migration: the gate above would already be letting a genuine
 * fresh install through, and this only spares it from re-proving that on every
 * request.
 */
export async function stampSchemaVersionForNewDatabase(
  db: Db
): Promise<boolean> {
  const state = await getSchemaVersionState(db);
  if (state.satisfied) return false;
  if (state.upgradeRequired) return false;

  await setSchemaVersion(db, REQUIRED_SCHEMA_VERSION);
  return true;
}

/** Record the schema version. Called by the migration scripts on success. */
export async function setSchemaVersion(
  db: Db,
  version: number = REQUIRED_SCHEMA_VERSION
): Promise<void> {
  await db
    .collection<{ _id: string; version: number; updatedAt: Date }>(
      SCHEMA_CONTROL_COLLECTION
    )
    .updateOne(
      { _id: "global" },
      { $set: { version, updatedAt: new Date() } },
      { upsert: true }
    );
  cachedState = null;
}


export function schemaUpgradeMessage(state: SchemaVersionState): string {
  return (
    `This deployment is running database schema v${state.current} but the ` +
    `application requires v${state.required}. Run "pnpm db:migrate-better-auth" ` +
    `to finish the upgrade — see UPGRADE.md. No data is lost in the meantime.`
  );
}
