import { lstat, opendir, readlink } from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { Archiver } from "archiver";
import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

import {
  shouldIncludeApplicationPath,
  toSafeArchivePath,
} from "./backup-policy";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import { createS3Client } from "@/lib/storage/providers/s3-compatible";
import { STORAGE_ROOT_PREFIX } from "@/lib/storage/key";
import {
  storageProviderLabel,
  type StoredStorageProvider,
} from "@/lib/storage/types";

export interface ApplicationFileSummary {
  fileCount: number;
  symlinkCount: number;
  uncompressedBytes: number;
}

export interface ObjectStorageSummary {
  provider: StoredStorageProvider;
  included: boolean;
  objectCount: number;
  uncompressedBytes: number;
  error?: string;
}

export async function appendApplicationFiles(
  archive: Archiver,
  applicationRoot = process.cwd(),
  archiveRoot = "application",
): Promise<ApplicationFileSummary> {
  const summary: ApplicationFileSummary = {
    fileCount: 0,
    symlinkCount: 0,
    uncompressedBytes: 0,
  };

  async function walk(relativeDirectory: string): Promise<void> {
    const absoluteDirectory = path.join(applicationRoot, relativeDirectory);
    const directory = await opendir(absoluteDirectory);

    for await (const entry of directory) {
      const relativePath = path.join(relativeDirectory, entry.name);
      const posixRelativePath = relativePath.split(path.sep).join("/");
      if (!shouldIncludeApplicationPath(posixRelativePath, entry.isDirectory())) {
        continue;
      }

      if (entry.isDirectory()) {
        await walk(relativePath);
        continue;
      }

      const absolutePath = path.join(/*turbopackIgnore: true*/ applicationRoot, relativePath);
      const stats = await lstat(absolutePath);
      const entryName = `${toSafeArchivePath(archiveRoot)}/${toSafeArchivePath(
        posixRelativePath,
      )}`;

      if (stats.isSymbolicLink()) {
        // Preserve the link itself. Never follow a deployment symlink outside
        // the application root, which could accidentally package host secrets.
        archive.symlink(entryName, await readlink(absolutePath), stats.mode);
        summary.symlinkCount += 1;
      } else if (stats.isFile()) {
        archive.file(absolutePath, {
          name: entryName,
          date: stats.mtime,
          mode: stats.mode,
        });
        summary.fileCount += 1;
        summary.uncompressedBytes += stats.size;
      }
    }
  }

  await walk("");
  return summary;
}


/**
 * Include the active object store's media, because those objects do not exist
 * under public/. Works for every S3-compatible backend — the endpoint and
 * region are derived the same way the upload path derives them, so a backup
 * reads from exactly the bucket the app writes to.
 */
export async function appendObjectStorage(
  archive: Archiver,
): Promise<ObjectStorageSummary> {
  const storage = await getStorageConfig(true);

  // A legacy local install has no object store; its files are already captured
  // by the public/uploads walk above.
  if (storage.provider === "local") {
    return {
      provider: "local",
      included: true,
      objectCount: 0,
      uncompressedBytes: 0,
    };
  }

  if (!storage.configured) {
    return {
      provider: storage.provider,
      included: false,
      objectCount: 0,
      uncompressedBytes: 0,
      error: `${storageProviderLabel(
        storage.provider,
      )} is active but its credentials are incomplete.`,
    };
  }

  const bucketName = storage.credentials.bucketName!;
  // Built through the same helper the upload path uses, so a backup always
  // reads from exactly the bucket, region and addressing style the app writes
  // to. (Passing the resolved config directly here would silently sign every
  // request with the default region — `region` lives under `credentials`.)
  const client = createS3Client({
    provider: storage.provider,
    ...storage.credentials,
  });
  const objects: Array<{
    key: string;
    archivePath: string;
    size: number;
    etag?: string;
    lastModified?: string;
    contentType?: string;
  }> = [];
  let continuationToken: string | undefined;

  try {
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucketName,
          // Scoped to this app's own prefix, exactly as the media library is.
          // A bucket may be shared with another application; without this the
          // backup downloads and archives that application's objects too.
          Prefix: STORAGE_ROOT_PREFIX,
          ContinuationToken: continuationToken,
        }),
      );

      for (const item of page.Contents || []) {
        if (!item.Key) continue;
        const result = await client.send(
          new GetObjectCommand({
            Bucket: bucketName,
            Key: item.Key,
          }),
        );
        if (!result.Body) {
          throw new Error(
            `Storage returned an empty body for ${item.Key}`,
          );
        }

        // Archive layout kept as `storage/r2/…` whatever the backend, so
        // archives produced before multi-provider support still restore with
        // the same tooling.
        const archivePath = `storage/r2/${toSafeArchivePath(item.Key)}`;
        const body = result.Body as unknown as Readable;
        archive.append(body, {
          name: archivePath,
          date: item.LastModified,
        });
        await finished(body);

        objects.push({
          key: item.Key,
          archivePath,
          size: item.Size || 0,
          etag: item.ETag,
          lastModified: item.LastModified?.toISOString(),
          contentType: result.ContentType,
        });
      }

      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (continuationToken);

    archive.append(
      JSON.stringify(
        {
          provider: storage.provider,
          bucketName,
          generatedAt: new Date().toISOString(),
          objects,
        },
        null,
        2,
      ),
      { name: "storage/r2-manifest.json" },
    );

    return {
      provider: storage.provider,
      included: true,
      objectCount: objects.length,
      uncompressedBytes: objects.reduce((total, item) => total + item.size, 0),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    archive.append(
      `Object storage media could not be included: ${message}\n`,
      { name: "BACKUP-INCOMPLETE.txt" },
    );
    return {
      provider: storage.provider,
      included: false,
      objectCount: objects.length,
      uncompressedBytes: objects.reduce((total, item) => total + item.size, 0),
      error: message,
    };
  } finally {
    client.destroy();
  }
}
