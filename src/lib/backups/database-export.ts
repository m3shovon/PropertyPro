import { once } from "node:events";
import { PassThrough } from "node:stream";
import type { Archiver } from "archiver";
import { BSON, type Db, type Document } from "mongodb";

import { BACKUP_FORMAT_VERSION, toSafeArchivePath } from "./backup-policy";
import { isInternalRestoreCollection } from "./database-restore-policy";
import {
  DATABASE_RESTORE_GUIDE,
  DATABASE_RESTORE_SCRIPT,
} from "./restore-script";

interface ExportedCollection {
  name: string;
  type: string;
  metadataPath: string;
  dataPath?: string;
  documentCount: number;
  uncompressedBytes: number;
}

export interface DatabaseExportSummary {
  databaseName: string;
  collectionCount: number;
  documentCount: number;
  uncompressedBytes: number;
  collections: ExportedCollection[];
}

function encodeCollectionName(name: string): string {
  return Buffer.from(name, "utf8").toString("base64url") || "unnamed";
}

function canonicalEjson(value: unknown): string {
  return BSON.EJSON.stringify(value, { relaxed: false });
}

async function appendCollectionDocuments(
  archive: Archiver,
  db: Db,
  collectionName: string,
  archivePath: string,
  signal?: AbortSignal,
): Promise<{ documentCount: number; uncompressedBytes: number }> {
  const output = new PassThrough({ highWaterMark: 256 * 1024 });
  // Archiver may attach its listener on a later tick. Keep stream failures from
  // becoming an unhandled EventEmitter error while the export promise reports
  // the original MongoDB/filesystem failure to the route.
  output.on("error", () => undefined);
  archive.append(output, { name: archivePath });

  const cursor = db.collection(collectionName).find(
    {},
    {
      // Large enough to avoid thousands of network round-trips for high-volume
      // collections, while keeping each raw MongoDB batch to a few MB for the
      // typical PropertyPro document size.
      batchSize: 5_000,
      noCursorTimeout: true,
      readConcern: { level: "majority" },
    },
  );

  let documentCount = 0;
  let uncompressedBytes = 0;
  const abort = () => {
    const error = new Error("Backup download was cancelled");
    error.name = "AbortError";
    output.destroy(error);
    void cursor.close();
  };
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  try {
    for await (const document of cursor) {
      const line = `${canonicalEjson(document)}\n`;
      documentCount += 1;
      uncompressedBytes += Buffer.byteLength(line);
      if (!output.write(line)) {
        await once(output, "drain");
      }
    }
    output.end();
  } catch (error) {
    output.destroy(error as Error);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    await cursor.close().catch(() => undefined);
  }

  return { documentCount, uncompressedBytes };
}

/**
 * Append a restore-capable logical MongoDB export to an existing ZIP archive.
 * Documents are streamed as newline-delimited Canonical Extended JSON so BSON
 * types survive without buffering a collection in application memory.
 */
export async function appendDatabaseExport(
  archive: Archiver,
  db: Db,
  root = "database",
  signal?: AbortSignal,
): Promise<DatabaseExportSummary> {
  const safeRoot = toSafeArchivePath(root) || "database";
  const collectionInfos = (await db
    .listCollections({}, { nameOnly: false })
    .toArray()) as Array<{
    name: string;
    type?: string;
    options?: Document;
    info?: Document;
    idIndex?: Document;
  }>;

  collectionInfos.sort((left, right) => left.name.localeCompare(right.name));
  const safeCollectionInfos = collectionInfos.filter(
    (collection) =>
      !collection.name.startsWith("system.") &&
      !isInternalRestoreCollection(collection.name),
  );
  const exportedCollections: ExportedCollection[] = [];

  for (const collectionInfo of safeCollectionInfos) {
    if (signal?.aborted) {
      const error = new Error("Backup download was cancelled");
      error.name = "AbortError";
      throw error;
    }
    const name = collectionInfo.name;
    const type = collectionInfo.type || "collection";
    if (type !== "collection" && type !== "view") {
      throw new Error(
        `MongoDB object ${name} has unsupported type ${type}; backup stopped instead of creating an incomplete archive`,
      );
    }
    if (collectionInfo.options?.timeseries) {
      throw new Error(
        `Time-series collection ${name} is not supported by the in-app logical backup format`,
      );
    }
    const encodedName = encodeCollectionName(name);
    const relativeBase = `collections/${encodedName}`;
    const metadataPath = `${relativeBase}/metadata.ejson`;
    const dataPath = `${relativeBase}/documents.ejsonl`;

    let indexes: Document[] = [];
    if (type === "collection") {
      indexes = await db
        .collection(name)
        .indexes()
        .catch(() => [] as Document[]);
    }

    const metadata = {
      name,
      type,
      options: collectionInfo.options || {},
      info: collectionInfo.info || {},
      idIndex: collectionInfo.idIndex || null,
      indexes,
    };
    archive.append(canonicalEjson(metadata), {
      name: `${safeRoot}/${metadataPath}`,
    });

    if (type === "collection") {
      const result = await appendCollectionDocuments(
        archive,
        db,
        name,
        `${safeRoot}/${dataPath}`,
        signal,
      );
      exportedCollections.push({
        name,
        type,
        metadataPath,
        dataPath,
        ...result,
      });
    } else {
      exportedCollections.push({
        name,
        type,
        metadataPath,
        documentCount: 0,
        uncompressedBytes: 0,
      });
    }
  }

  const summary: DatabaseExportSummary = {
    databaseName: db.databaseName,
    collectionCount: exportedCollections.length,
    documentCount: exportedCollections.reduce(
      (total, item) => total + item.documentCount,
      0,
    ),
    uncompressedBytes: exportedCollections.reduce(
      (total, item) => total + item.uncompressedBytes,
      0,
    ),
    collections: exportedCollections,
  };

  archive.append(
    JSON.stringify(
      {
        format: "propertypro-mongodb-canonical-ejson",
        formatVersion: BACKUP_FORMAT_VERSION,
        generatedAt: new Date().toISOString(),
        consistency:
          "Live logical export using majority reads; writes during export can span different collection snapshots.",
        ...summary,
      },
      null,
      2,
    ),
    { name: `${safeRoot}/manifest.json` },
  );
  archive.append(DATABASE_RESTORE_SCRIPT, {
    name: `${safeRoot}/restore.mjs`,
    mode: 0o755,
  });
  archive.append(DATABASE_RESTORE_GUIDE, {
    name: `${safeRoot}/RESTORE.md`,
  });

  return summary;
}
