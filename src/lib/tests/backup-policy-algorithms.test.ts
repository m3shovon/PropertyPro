import assert from "node:assert/strict";
import test from "node:test";

import {
  createBackupTicket,
  getBackupFilename,
  shouldIncludeApplicationPath,
  toSafeArchivePath,
  verifyBackupTicket,
} from "@/lib/backups/backup-policy";
import {
  createRestoreTicket,
  isInternalRestoreCollection,
  isSafeDatabaseArchivePath,
  isSafeRestoreCollectionName,
  verifyRestoreTicket,
} from "@/lib/backups/database-restore-policy";

test("backup tickets are scoped to user, type, signature, and expiry", () => {
  const now = Date.parse("2026-07-18T12:00:00.000Z");
  const token = createBackupTicket("admin-1", "database", "test-secret", now);

  assert.equal(
    verifyBackupTicket(token, "admin-1", "database", "test-secret", now),
    true,
  );
  assert.equal(
    verifyBackupTicket(token, "admin-2", "database", "test-secret", now),
    false,
  );
  assert.equal(
    verifyBackupTicket(token, "admin-1", "application", "test-secret", now),
    false,
  );
  assert.equal(
    verifyBackupTicket(token, "admin-1", "database", "wrong-secret", now),
    false,
  );
  assert.equal(
    verifyBackupTicket(
      token,
      "admin-1",
      "database",
      "test-secret",
      now + 2 * 60 * 1000 + 1,
    ),
    false,
  );
});

test("application backup policy excludes secrets and rebuildable directories", () => {
  assert.equal(shouldIncludeApplicationPath("src/app/page.tsx", false), true);
  assert.equal(shouldIncludeApplicationPath("public/uploads/photo.jpg", false), true);
  assert.equal(shouldIncludeApplicationPath(".env.example", false), true);
  assert.equal(shouldIncludeApplicationPath(".env.production", false), false);
  assert.equal(shouldIncludeApplicationPath("deploy/private-key.pem", false), false);
  assert.equal(shouldIncludeApplicationPath(".npmrc", false), false);
  assert.equal(shouldIncludeApplicationPath("node_modules/pkg/index.js", false), false);
  assert.equal(shouldIncludeApplicationPath(".next/server/app.js", false), false);
  assert.equal(shouldIncludeApplicationPath(".agents/skills/verify/SKILL.md", false), false);
  assert.equal(shouldIncludeApplicationPath("logs/server.log", false), false);
});

test("application backup keeps source paths that reuse generated-folder names", () => {
  // The backup feature's own source lives in directories named "backups";
  // excluding those names at any depth once shipped incomplete backups.
  assert.equal(shouldIncludeApplicationPath("src/lib/backups", true), true);
  assert.equal(
    shouldIncludeApplicationPath("src/lib/backups/backup-policy.ts", false),
    true,
  );
  assert.equal(
    shouldIncludeApplicationPath("src/app/api/backups/restore/route.ts", false),
    true,
  );
  assert.equal(
    shouldIncludeApplicationPath(
      "src/app/dashboard/settings/backups/page.tsx",
      false,
    ),
    true,
  );
  assert.equal(
    shouldIncludeApplicationPath("public/uploads/temp/photo.jpg", false),
    true,
  );

  // The same names directly at the application root stay excluded.
  assert.equal(shouldIncludeApplicationPath("backups", true), false);
  assert.equal(shouldIncludeApplicationPath("backups/old.zip", false), false);
  assert.equal(shouldIncludeApplicationPath("tmp/scratch.bin", false), false);
  assert.equal(shouldIncludeApplicationPath("temp/scratch.bin", false), false);
  assert.equal(shouldIncludeApplicationPath("dist/server.js", false), false);
  assert.equal(shouldIncludeApplicationPath("build/output.js", false), false);
  assert.equal(shouldIncludeApplicationPath("coverage/lcov.info", false), false);

  // Dependency and VCS directories remain excluded at any depth.
  assert.equal(
    shouldIncludeApplicationPath("packages/ui/node_modules/pkg/index.js", false),
    false,
  );
  assert.equal(shouldIncludeApplicationPath("vendor/.git/config", false), false);
});

test("archive paths cannot be absolute or traverse out of the ZIP root", () => {
  assert.equal(toSafeArchivePath("../../etc/passwd"), "__parent__/__parent__/etc/passwd");
  assert.equal(toSafeArchivePath("/uploads\\2026/photo.jpg"), "uploads/2026/photo.jpg");
});

test("backup filenames are stable, portable, and timestamped", () => {
  assert.equal(
    getBackupFilename("database", new Date("2026-07-18T12:34:56.000Z")),
    "propertypro-database-backup-2026-07-18T12-34-56Z.zip",
  );
});

test("restore tickets are scoped to the administrator, file size, and expiry", () => {
  const now = Date.parse("2026-07-18T12:00:00.000Z");
  const ticket = createRestoreTicket("admin-1", 42_000, "test-secret", now);

  assert.equal(
    verifyRestoreTicket(ticket, "admin-1", 42_000, "test-secret", now),
    true,
  );
  assert.equal(
    verifyRestoreTicket(ticket, "admin-2", 42_000, "test-secret", now),
    false,
  );
  assert.equal(
    verifyRestoreTicket(ticket, "admin-1", 42_001, "test-secret", now),
    false,
  );
  assert.equal(
    verifyRestoreTicket(
      ticket,
      "admin-1",
      42_000,
      "test-secret",
      now + 5 * 60 * 1000 + 1,
    ),
    false,
  );
});

test("restore archive policy only accepts the database backup layout", () => {
  assert.equal(isSafeDatabaseArchivePath("database/manifest.json"), true);
  assert.equal(
    isSafeDatabaseArchivePath(
      "database/collections/dXNlcnM/metadata.ejson",
    ),
    true,
  );
  assert.equal(
    isSafeDatabaseArchivePath(
      "database/collections/dXNlcnM/documents.ejsonl",
    ),
    true,
  );
  assert.equal(isSafeDatabaseArchivePath("manifest.json"), false);
  assert.equal(isSafeDatabaseArchivePath("application/package.json"), false);
  assert.equal(isSafeDatabaseArchivePath("database/../.env"), false);
  assert.equal(isSafeDatabaseArchivePath("database\\manifest.json"), false);
});

test("restore collection names reject MongoDB and PropertyPro internals", () => {
  assert.equal(isSafeRestoreCollectionName("users"), true);
  assert.equal(isSafeRestoreCollectionName("system.users"), false);
  assert.equal(isSafeRestoreCollectionName("bad$name"), false);
  assert.equal(isSafeRestoreCollectionName("__propertypro_restore_job"), false);
  assert.equal(isInternalRestoreCollection("__propertypro_rollback_job"), true);
});
