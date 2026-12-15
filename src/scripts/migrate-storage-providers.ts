/**
 * Move Cloudflare R2 credentials into the multi-provider storage settings.
 *
 * Why: before 3.1 the only object store was R2, and its credentials lived at
 * `integrations.r2` with a separate `integrations.storage.provider` flag that
 * could also be `"local"`. 3.1 supports Cloudflare R2, AWS S3, DigitalOcean
 * Spaces and MinIO, each with its own credential block under
 * `integrations.storage.<provider>` — so the old flat block is copied to
 * `integrations.storage.r2`.
 *
 * The app reads the old location as a fallback, so running this is not urgent;
 * it just stops the settings UI from looking empty on first open.
 *
 * Local storage was retired. An install still set to `"local"` is reported
 * rather than switched: its files are on the server's disk and stay readable,
 * but an admin has to pick a real provider (and move the files) before new
 * uploads work. This script will not guess which bucket that should be.
 *
 * Safe to re-run: it only writes fields that are missing.
 *
 * Usage: pnpm db:migrate-storage-providers [--dry-run]
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const DRY_RUN = process.argv.includes("--dry-run");

const CREDENTIAL_FIELDS = [
  "accountId",
  "accessKeyId",
  "secretAccessKey",
  "bucketName",
  "publicUrl",
] as const;

function mask(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  if (!text) return "(empty)";
  return text.length <= 6 ? "***" : `${text.slice(0, 3)}***`;
}

async function main() {
  // Imported dynamically, after dotenv has run: @/lib/mongodb snapshots
  // MONGODB_URI at module scope, and static imports are hoisted above the
  // dotenv.config() call above.
  const { default: connectDB } = await import("@/lib/mongodb");
  const { default: SystemSettingsNew } = await import(
    "@/models/SystemSettingsNew"
  );

  await connectDB();

  const settings = await SystemSettingsNew.getSettings();
  if (!settings) {
    console.log("No system settings document found — nothing to migrate.");
    return;
  }

  if (DRY_RUN) console.log("Dry run — no changes will be written.\n");

  const integrations: any = settings.integrations || {};
  const legacyR2: any = integrations.r2 || {};
  const storage: any = integrations.storage || {};
  const currentProvider = storage.provider || "(unset)";

  console.log(`Active storage provider: ${currentProvider}`);

  // ---- Copy the legacy R2 block into storage.r2 --------------------------
  const targetR2: any = storage.r2 || {};
  const copied: string[] = [];

  for (const field of CREDENTIAL_FIELDS) {
    const existing = targetR2[field];
    const legacy = legacyR2[field];
    if (!existing && legacy) {
      targetR2[field] = legacy;
      copied.push(`${field}=${field === "secretAccessKey" ? "***" : mask(legacy)}`);
    }
  }

  if (copied.length > 0) {
    console.log(
      `Copying ${copied.length} field(s) from integrations.r2 -> integrations.storage.r2:`
    );
    for (const entry of copied) console.log(`  ${entry}`);
  } else {
    console.log(
      "integrations.storage.r2 already populated (or nothing to copy) — no credential changes."
    );
  }

  // ---- Report, but never silently switch, a legacy local install ---------
  if (currentProvider === "local") {
    console.warn(
      "\n⚠  This install is still set to the retired local-disk backend.\n" +
        "   Files under public/uploads stay readable and listed in the media\n" +
        "   library, but NEW UPLOADS WILL BE REFUSED until you choose a\n" +
        "   provider in Settings -> Storage (Cloudflare R2, AWS S3,\n" +
        "   DigitalOcean Spaces or MinIO) and save.\n" +
        "   Existing local files are not copied to the new bucket — move them\n" +
        "   yourself if you need them served from there."
    );
  }

  if (DRY_RUN) {
    console.log("\nDry run complete — nothing written.");
    return;
  }

  if (copied.length === 0) {
    console.log("\nNothing to write.");
    return;
  }

  if (!settings.integrations) settings.integrations = {} as any;
  if (!settings.integrations.storage) {
    settings.integrations.storage = {} as any;
  }
  (settings.integrations.storage as any).r2 = targetR2;
  settings.markModified("integrations");
  await settings.save();

  console.log("\nStorage settings migrated.");
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
