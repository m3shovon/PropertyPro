import { Readable } from "node:stream";
import { ZipArchive, type Archiver, type ArchiverError } from "archiver";
import type { Db } from "mongodb";

import type { BackupType } from "./backup-policy";
import { BACKUP_FORMAT_VERSION } from "./backup-policy";
import { appendDatabaseExport } from "./database-export";
import {
  appendApplicationFiles,
  appendObjectStorage,
} from "./application-export";

const APPLICATION_RESTORE_GUIDE = `# Restore this PropertyPro application backup

The \`application/\` folder contains the portable project files available to the
running deployment. Reinstall dependencies with the lockfile, recreate runtime
environment variables from your secret manager, then build the application.

The \`database/\` folder is a logical MongoDB export. Follow
\`database/RESTORE.md\` and always restore into a separate test database first.
Objects from the active storage provider (Cloudflare R2, AWS S3, DigitalOcean
Spaces or MinIO) are stored under \`storage/r2/\` and their original keys are
listed in \`storage/r2-manifest.json\`, which also records which provider and
bucket they came from. Files left on disk by the retired local-storage backend
are already under \`application/public/uploads/\`.

Excluded intentionally: .git history, node_modules, .next/build output, caches,
logs, generated backup folders, and every runtime .env file except .env.example.
`;

export interface BackupArchive {
  archive: Archiver;
  body: ReadableStream<Uint8Array>;
  completion: Promise<void>;
}

export function createBackupArchive(
  type: BackupType,
  db: Db,
  signal?: AbortSignal,
): BackupArchive {
  const archive = new ZipArchive({
    zlib: { level: 6 },
    forceZip64: true,
  });

  // The route adds its own reporting listener, but keep one attached from the
  // first tick so an early filesystem/stream failure cannot become an
  // unhandled EventEmitter error before the Response is returned.
  archive.on("error", () => undefined);
  const abort = () => archive.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  archive.on("warning", (error: ArchiverError) => {
    // A missing/changing deployment file means a supposed full backup is not
    // complete, so surface warnings as failures instead of silently skipping.
    archive.destroy(error);
  });

  const completion = (async () => {
    if (type === "database") {
      await appendDatabaseExport(archive, db, "database", signal);
    } else {
      const generatedAt = new Date().toISOString();
      const application = await appendApplicationFiles(archive);
      const database = await appendDatabaseExport(
        archive,
        db,
        "database",
        signal,
      );
      const objectStorage = await appendObjectStorage(archive);

      archive.append(APPLICATION_RESTORE_GUIDE, { name: "RESTORE.md" });
      archive.append(
        JSON.stringify(
          {
            format: "propertypro-full-application-backup",
            formatVersion: BACKUP_FORMAT_VERSION,
            generatedAt,
            contents: {
              application,
              database: {
                databaseName: database.databaseName,
                collectionCount: database.collectionCount,
                documentCount: database.documentCount,
                uncompressedBytes: database.uncompressedBytes,
              },
              objectStorage,
            },
            exclusions: [
              "Runtime .env files and secret files",
              ".git history",
              "Local editor and agent-tool metadata",
              "node_modules",
              ".next and other rebuildable output",
              "caches, logs, and generated backup directories",
            ],
          },
          null,
          2,
        ),
        { name: "manifest.json" },
      );
    }

    await archive.finalize();
  })()
    .catch((error) => {
      archive.abort();
      throw error;
    })
    .finally(() => signal?.removeEventListener("abort", abort));

  return {
    archive,
    body: Readable.toWeb(archive) as ReadableStream<Uint8Array>,
    completion,
  };
}
