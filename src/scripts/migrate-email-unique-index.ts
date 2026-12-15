/**
 * Replace the legacy `email_1` unique index on users with a partial unique
 * index scoped to live accounts (`deletedAt: null`).
 *
 * Why: the plain unique index counts soft-deleted rows, so a deleted tenant
 * kept its email address reserved forever. Re-creating that tenant failed with
 * E11000 even though every application-level check passed — those checks run
 * through Mongoose, whose `pre(/^find/)` hook hides soft-deleted rows.
 *
 * Safe to re-run: it only acts when the old index is present or the new one is
 * missing. Duplicate live emails abort the migration rather than being guessed
 * at, so nothing is deleted or merged behind your back.
 *
 * Usage: npm run db:migrate-email-index
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

async function main() {
  // Imported dynamically, after dotenv has run: @/lib/mongodb snapshots
  // MONGODB_URI at module scope, and static imports are hoisted above the
  // dotenv.config() call above.
  const { default: connectDB } = await import("@/lib/mongodb");
  const { User, EMAIL_UNIQUE_INDEX_NAME, LEGACY_EMAIL_UNIQUE_INDEX_NAME } =
    await import("@/models");

  await connectDB();
  const collection = User.collection;

  const indexes = await collection.indexes();
  const names = indexes.map((index) => index.name);
  console.log(`Existing user indexes: ${names.join(", ")}`);

  // Refuse to create a unique index that would fail halfway through.
  const duplicates = await collection
    .aggregate([
      { $match: { deletedAt: null } },
      { $group: { _id: "$email", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  if (duplicates.length > 0) {
    console.error(
      `Aborting: ${duplicates.length} email address(es) are used by more than one live account.`
    );
    for (const duplicate of duplicates) {
      console.error(`  ${duplicate._id} — ${duplicate.count} accounts`);
    }
    console.error(
      "Resolve these first (delete or re-address the extras), then re-run."
    );
    process.exitCode = 1;
    return;
  }

  if (names.includes(EMAIL_UNIQUE_INDEX_NAME)) {
    console.log(`${EMAIL_UNIQUE_INDEX_NAME} already present — nothing to create.`);
  } else {
    await collection.createIndex(
      { email: 1 },
      {
        unique: true,
        partialFilterExpression: { deletedAt: null },
        name: EMAIL_UNIQUE_INDEX_NAME,
      }
    );
    console.log(`Created ${EMAIL_UNIQUE_INDEX_NAME}.`);
  }

  if (names.includes(LEGACY_EMAIL_UNIQUE_INDEX_NAME)) {
    await collection.dropIndex(LEGACY_EMAIL_UNIQUE_INDEX_NAME);
    console.log(`Dropped legacy ${LEGACY_EMAIL_UNIQUE_INDEX_NAME}.`);
  } else {
    console.log(`No legacy ${LEGACY_EMAIL_UNIQUE_INDEX_NAME} to drop.`);
  }

  const finalNames = (await collection.indexes()).map((index) => index.name);
  console.log(`Final user indexes: ${finalNames.join(", ")}`);
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
