import { createHash, randomBytes } from "node:crypto";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { StringDecoder } from "node:string_decoder";
import { BSON, type Db, type Document, type IndexDescription } from "mongodb";
import { Parse, type Entry } from "unzipper";

import { BACKUP_FORMAT_VERSION } from "./backup-policy";
import {
  getMaxRestoreUncompressedBytes,
  isInternalRestoreCollection,
  isSafeDatabaseArchivePath,
  isSafeRestoreCollectionName,
  RESTORE_CONTROL_COLLECTION,
} from "./database-restore-policy";

const MAX_ARCHIVE_ENTRIES = 5_000;
const MAX_COLLECTIONS = 500;
const MAX_DOCUMENTS = 20_000_000;
const MAX_METADATA_BYTES = 5 * 1024 * 1024;
const MAX_AUXILIARY_ENTRY_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENT_LINE_BYTES = 32 * 1024 * 1024;
const INSERT_BATCH_SIZE = 500;
const DISTRIBUTED_LOCK_TTL_MS = 2 * 60 * 60 * 1000;

interface CollectionMetadata {
  name: string;
  type: "collection" | "view";
  options?: Document;
  indexes?: Document[];
}

interface ManifestCollection {
  name: string;
  type: "collection" | "view";
  metadataPath: string;
  dataPath?: string;
  documentCount: number;
  uncompressedBytes: number;
}

interface RestoreManifest {
  format: string;
  formatVersion: number;
  databaseName?: string;
  collectionCount: number;
  documentCount: number;
  uncompressedBytes: number;
  collections: ManifestCollection[];
}

interface StagedCollection {
  encodedName: string;
  metadataPath: string;
  dataPath?: string;
  metadata: CollectionMetadata;
  stagingName?: string;
  documentCount: number;
  uncompressedBytes: number;
}

interface ExistingCollectionInfo {
  name: string;
  type?: string;
  options?: Document;
}

interface RestoreControlDocument {
  _id: string;
  token: string;
  state: "active" | "complete";
  startedAt: Date;
  expiresAt: Date;
  completedAt?: Date;
}

export interface DatabaseRestoreSummary {
  sourceDatabaseName?: string;
  targetDatabaseName: string;
  collectionCount: number;
  documentCount: number;
  uncompressedBytes: number;
  compressedBytes: number;
  warnings: string[];
}

export class DatabaseRestoreError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "DatabaseRestoreError";
    this.statusCode = statusCode;
  }
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 18);
}

function encodeCollectionName(name: string): string {
  return Buffer.from(name, "utf8").toString("base64url") || "unnamed";
}

function collectionPathParts(path: string):
  | { encodedName: string; kind: "metadata" | "documents" }
  | null {
  const match = path.match(
    /^database\/collections\/([A-Za-z0-9_-]+)\/(metadata\.ejson|documents\.ejsonl)$/,
  );
  if (!match) return null;
  return {
    encodedName: match[1],
    kind: match[2] === "metadata.ejson" ? "metadata" : "documents",
  };
}

function assertNotAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new DatabaseRestoreError("Database restore upload was cancelled", 499);
  error.name = "AbortError";
  throw error;
}

async function readSmallEntry(
  entry: Entry,
  maxBytes: number,
  addUncompressedBytes: (bytes: number) => void,
): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const rawChunk of entry) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    bytes += chunk.length;
    addUncompressedBytes(chunk.length);
    if (bytes > maxBytes) {
      throw new DatabaseRestoreError(`Archive entry ${entry.path} is too large`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseMetadata(value: string, encodedName: string): CollectionMetadata {
  let parsed: unknown;
  try {
    parsed = BSON.EJSON.parse(value, { relaxed: false });
  } catch {
    throw new DatabaseRestoreError(`Invalid Extended JSON metadata for ${encodedName}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new DatabaseRestoreError(`Invalid collection metadata for ${encodedName}`);
  }
  const metadata = parsed as CollectionMetadata;
  if (!isSafeRestoreCollectionName(metadata.name)) {
    throw new DatabaseRestoreError("The backup contains an unsafe collection name");
  }
  if (encodeCollectionName(metadata.name) !== encodedName) {
    throw new DatabaseRestoreError(`Collection metadata path does not match ${metadata.name}`);
  }
  if (metadata.type !== "collection" && metadata.type !== "view") {
    throw new DatabaseRestoreError(`Unsupported MongoDB object type for ${metadata.name}`);
  }
  if (metadata.type === "collection" && metadata.options?.timeseries) {
    throw new DatabaseRestoreError(
      `Time-series collection ${metadata.name} cannot be safely swapped in-place`,
    );
  }
  if (metadata.indexes !== undefined && !Array.isArray(metadata.indexes)) {
    throw new DatabaseRestoreError(`Invalid index metadata for ${metadata.name}`);
  }
  return metadata;
}

function parseManifest(value: string): RestoreManifest {
  let manifest: unknown;
  try {
    manifest = JSON.parse(value);
  } catch {
    throw new DatabaseRestoreError("The database manifest is not valid JSON");
  }
  if (!manifest || typeof manifest !== "object") {
    throw new DatabaseRestoreError("The database manifest is invalid");
  }
  const candidate = manifest as RestoreManifest;
  if (
    candidate.format !== "propertypro-mongodb-canonical-ejson" ||
    candidate.formatVersion !== BACKUP_FORMAT_VERSION
  ) {
    throw new DatabaseRestoreError(
      "This is not a supported PropertyPro database backup",
    );
  }
  if (
    !Array.isArray(candidate.collections) ||
    !Number.isSafeInteger(candidate.collectionCount) ||
    !Number.isSafeInteger(candidate.documentCount) ||
    !Number.isSafeInteger(candidate.uncompressedBytes) ||
    candidate.collectionCount < 1 ||
    candidate.collectionCount > MAX_COLLECTIONS ||
    candidate.documentCount < 0 ||
    candidate.documentCount > MAX_DOCUMENTS ||
    candidate.uncompressedBytes < 0
  ) {
    throw new DatabaseRestoreError("The database manifest contains invalid totals");
  }
  return candidate;
}

async function streamDocuments(
  entry: Entry,
  db: Db,
  stagingName: string,
  addUncompressedBytes: (bytes: number) => void,
): Promise<{ documentCount: number; uncompressedBytes: number }> {
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let documentCount = 0;
  let uncompressedBytes = 0;
  let batch: Document[] = [];

  const insertBatch = async () => {
    if (batch.length === 0) return;
    await db.collection(stagingName).insertMany(batch, { ordered: true });
    batch = [];
  };
  const acceptLine = async (line: string) => {
    if (!line.trim()) return;
    if (Buffer.byteLength(line, "utf8") > MAX_DOCUMENT_LINE_BYTES) {
      throw new DatabaseRestoreError(`A document in ${entry.path} is too large`);
    }
    let document: unknown;
    try {
      document = BSON.EJSON.parse(line, { relaxed: false });
    } catch {
      throw new DatabaseRestoreError(`Invalid Extended JSON document in ${entry.path}`);
    }
    if (!document || typeof document !== "object" || Array.isArray(document)) {
      throw new DatabaseRestoreError(`Invalid MongoDB document in ${entry.path}`);
    }
    batch.push(document as Document);
    documentCount += 1;
    if (documentCount > MAX_DOCUMENTS) {
      throw new DatabaseRestoreError("The backup contains too many documents");
    }
    if (batch.length >= INSERT_BATCH_SIZE) await insertBatch();
  };

  for await (const rawChunk of entry) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    uncompressedBytes += chunk.length;
    addUncompressedBytes(chunk.length);
    pending += decoder.write(chunk);

    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline).replace(/\r$/, "");
      pending = pending.slice(newline + 1);
      await acceptLine(line);
      newline = pending.indexOf("\n");
    }
    if (Buffer.byteLength(pending, "utf8") > MAX_DOCUMENT_LINE_BYTES) {
      throw new DatabaseRestoreError(`A document in ${entry.path} is too large`);
    }
  }
  pending += decoder.end();
  if (pending.trim()) await acceptLine(pending.replace(/\r$/, ""));
  await insertBatch();
  return { documentCount, uncompressedBytes };
}

function validateManifest(
  manifest: RestoreManifest,
  staged: Map<string, StagedCollection>,
): void {
  if (
    manifest.collectionCount !== manifest.collections.length ||
    manifest.collectionCount !== staged.size
  ) {
    throw new DatabaseRestoreError("Backup collection totals do not match the archive");
  }

  const manifestNames = new Set<string>();
  let documents = 0;
  let documentBytes = 0;
  for (const item of manifest.collections) {
    if (!isSafeRestoreCollectionName(item.name) || manifestNames.has(item.name)) {
      throw new DatabaseRestoreError("The manifest contains duplicate or unsafe names");
    }
    manifestNames.add(item.name);
    const encodedName = encodeCollectionName(item.name);
    const actual = staged.get(encodedName);
    if (!actual || actual.metadata.name !== item.name || actual.metadata.type !== item.type) {
      throw new DatabaseRestoreError(`Manifest metadata mismatch for ${item.name}`);
    }
    const expectedMetadataPath = `collections/${encodedName}/metadata.ejson`;
    const expectedDataPath = `collections/${encodedName}/documents.ejsonl`;
    if (
      item.metadataPath !== expectedMetadataPath ||
      actual.metadataPath !== `database/${expectedMetadataPath}` ||
      !Number.isSafeInteger(item.documentCount) ||
      !Number.isSafeInteger(item.uncompressedBytes) ||
      item.documentCount < 0 ||
      item.uncompressedBytes < 0
    ) {
      throw new DatabaseRestoreError(`Manifest paths or totals are invalid for ${item.name}`);
    }
    if (item.type === "collection") {
      if (
        item.dataPath !== expectedDataPath ||
        actual.dataPath !== `database/${expectedDataPath}` ||
        actual.documentCount !== item.documentCount ||
        actual.uncompressedBytes !== item.uncompressedBytes
      ) {
        throw new DatabaseRestoreError(`Document totals do not match for ${item.name}`);
      }
    } else if (
      item.dataPath !== undefined ||
      actual.dataPath !== undefined ||
      item.documentCount !== 0 ||
      item.uncompressedBytes !== 0
    ) {
      throw new DatabaseRestoreError(`View data is invalid for ${item.name}`);
    }
    documents += item.documentCount;
    documentBytes += item.uncompressedBytes;
  }

  if (
    documents !== manifest.documentCount ||
    documentBytes !== manifest.uncompressedBytes
  ) {
    throw new DatabaseRestoreError("Backup document totals do not match the manifest");
  }
}

function cleanIndex(index: Document): IndexDescription {
  const { v: _v, ns: _ns, ...cleaned } = index;
  return cleaned as IndexDescription;
}

async function buildStagedIndexes(
  db: Db,
  stagedCollections: StagedCollection[],
): Promise<void> {
  for (const staged of stagedCollections) {
    if (!staged.stagingName || staged.metadata.type !== "collection") continue;
    const indexes = (staged.metadata.indexes || [])
      .filter((index) => index && index.name !== "_id_")
      .map(cleanIndex);
    if (indexes.length) {
      await db.collection(staged.stagingName).createIndexes(indexes);
    }
    const count = await db.collection(staged.stagingName).countDocuments({});
    if (count !== staged.documentCount) {
      throw new DatabaseRestoreError(
        `Staging verification failed for ${staged.metadata.name}`,
      );
    }
  }
}

async function createViews(
  db: Db,
  views: Array<{ name: string; options?: Document }>,
): Promise<string[]> {
  const remaining = [...views];
  const created: string[] = [];
  let lastError: unknown;
  while (remaining.length) {
    let progress = false;
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const view = remaining[index];
      try {
        await db.createCollection(view.name, view.options || {});
        created.push(view.name);
        remaining.splice(index, 1);
        progress = true;
      } catch (error) {
        lastError = error;
      }
    }
    if (!progress) {
      const message = lastError instanceof Error ? lastError.message : "unknown error";
      const error = new DatabaseRestoreError(
        `Could not create restored views: ${message}`,
        500,
      ) as DatabaseRestoreError & { createdViews: string[] };
      error.createdViews = created;
      throw error;
    }
  }
  return created;
}

async function dropIfExists(db: Db, name: string): Promise<void> {
  await db.collection(name).drop().catch((error: unknown) => {
    if ((error as { codeName?: string })?.codeName !== "NamespaceNotFound") throw error;
  });
}

async function acquireDistributedLock(
  db: Db,
  token: string,
): Promise<(completed: boolean) => Promise<void>> {
  const control = db.collection<RestoreControlDocument>(
    RESTORE_CONTROL_COLLECTION,
  );
  const now = new Date();
  try {
    const acquired = await control.findOneAndUpdate(
      {
        _id: "global",
        $or: [{ state: { $ne: "active" } }, { expiresAt: { $lte: now } }],
      },
      {
        $set: {
          token,
          state: "active",
          startedAt: now,
          expiresAt: new Date(now.getTime() + DISTRIBUTED_LOCK_TTL_MS),
        },
        $unset: { completedAt: "" },
      },
      { upsert: true, returnDocument: "after" },
    );
    if (!acquired || acquired.token !== token) {
      throw new DatabaseRestoreError(
        "Another application instance is already restoring this database",
        409,
      );
    }
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      throw new DatabaseRestoreError(
        "Another application instance is already restoring this database",
        409,
      );
    }
    throw error;
  }

  const heartbeat = setInterval(() => {
    void control.updateOne(
      { _id: "global", token, state: "active" },
      { $set: { expiresAt: new Date(Date.now() + DISTRIBUTED_LOCK_TTL_MS) } },
    );
  }, 60_000);
  heartbeat.unref();

  return async (completed: boolean) => {
    clearInterval(heartbeat);
    if (completed) {
      const completedAt = new Date();
      await control.updateOne(
        { _id: "global", token, state: "active" },
        {
          $set: {
            state: "complete",
            completedAt,
            expiresAt: completedAt,
          },
        },
      );
    } else {
      await control.deleteOne({ _id: "global", token, state: "active" });
    }
  };
}

async function cleanupStaging(db: Db, stagedNames: Iterable<string>): Promise<void> {
  await Promise.all(
    [...stagedNames].map((name) => dropIfExists(db, name).catch(() => undefined)),
  );
}

async function commitStagedRestore(
  db: Db,
  jobId: string,
  stagedCollections: StagedCollection[],
): Promise<string[]> {
  const existing = (await db
    .listCollections({}, { nameOnly: false })
    .toArray()) as ExistingCollectionInfo[];
  const current = existing.filter(
    (item) =>
      !item.name.startsWith("system.") &&
      !isInternalRestoreCollection(item.name),
  );
  const unsupported = current.find(
    (item) => item.type !== "collection" && item.type !== "view",
  );
  if (unsupported) {
    throw new DatabaseRestoreError(
      `Existing MongoDB object ${unsupported.name} cannot be safely restored over`,
      409,
    );
  }
  const timeseries = current.find((item) => item.options?.timeseries);
  if (timeseries) {
    throw new DatabaseRestoreError(
      `Existing time-series collection ${timeseries.name} cannot be safely swapped`,
      409,
    );
  }

  const currentViews = current
    .filter((item) => item.type === "view")
    .map((item) => ({ name: item.name, options: item.options || {} }));
  const currentCollections = current.filter((item) => item.type === "collection");
  const rollbackNames = new Map<string, string>();
  const droppedCurrentViews: Array<{ name: string; options?: Document }> = [];
  const movedOldCollections: string[] = [];
  const restoredTargets: string[] = [];
  let restoredViews: string[] = [];

  try {
    for (const view of currentViews) {
      await dropIfExists(db, view.name);
      droppedCurrentViews.push(view);
    }

    for (const item of currentCollections) {
      const rollbackName = `__propertypro_rollback_${jobId}_${shortHash(item.name)}`;
      rollbackNames.set(item.name, rollbackName);
      await db.collection(item.name).rename(rollbackName, { dropTarget: false });
      movedOldCollections.push(item.name);
    }

    for (const staged of stagedCollections) {
      if (!staged.stagingName || staged.metadata.type !== "collection") continue;
      await db
        .collection(staged.stagingName)
        .rename(staged.metadata.name, { dropTarget: false });
      restoredTargets.push(staged.metadata.name);
    }

    restoredViews = await createViews(
      db,
      stagedCollections
        .filter((item) => item.metadata.type === "view")
        .map((item) => ({
          name: item.metadata.name,
          options: item.metadata.options || {},
        })),
    );

    for (const staged of stagedCollections) {
      if (staged.metadata.type !== "collection") continue;
      const count = await db.collection(staged.metadata.name).countDocuments({});
      if (count !== staged.documentCount) {
        throw new DatabaseRestoreError(
          `Final verification failed for ${staged.metadata.name}`,
          500,
        );
      }
    }
  } catch (commitError) {
    if (
      commitError instanceof DatabaseRestoreError &&
      "createdViews" in commitError &&
      Array.isArray(commitError.createdViews)
    ) {
      restoredViews = commitError.createdViews as string[];
    }
    const rollbackErrors: string[] = [];
    for (const viewName of restoredViews.reverse()) {
      await dropIfExists(db, viewName).catch((error: unknown) =>
        rollbackErrors.push(
          `drop restored view ${viewName}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        ),
      );
    }
    for (const target of restoredTargets.reverse()) {
      await dropIfExists(db, target).catch((error: unknown) =>
        rollbackErrors.push(
          `drop restored collection ${target}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        ),
      );
    }
    for (const originalName of movedOldCollections.reverse()) {
      const rollbackName = rollbackNames.get(originalName);
      if (rollbackName) {
        await db
          .collection(rollbackName)
          .rename(originalName, { dropTarget: false })
          .catch((error: unknown) =>
            rollbackErrors.push(
              `restore original collection ${originalName}: ${
                error instanceof Error ? error.message : "unknown error"
              }`,
            ),
          );
      }
    }
    await createViews(db, droppedCurrentViews).catch((error: unknown) =>
      rollbackErrors.push(
        `restore original views: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      ),
    );
    if (rollbackErrors.length) {
      const originalMessage =
        commitError instanceof Error ? commitError.message : "unknown commit error";
      throw new DatabaseRestoreError(
        `Restore swap failed and automatic rollback was incomplete (${originalMessage}). ` +
          `Do not retry until the rollback collections are inspected. ${rollbackErrors.join("; ")}`,
        500,
      );
    }
    throw commitError;
  }

  const warnings: string[] = [];
  for (const rollbackName of rollbackNames.values()) {
    try {
      await dropIfExists(db, rollbackName);
    } catch {
      warnings.push(`Old rollback collection ${rollbackName} could not be removed`);
    }
  }
  return warnings;
}

/**
 * Stream, stage, validate, and atomically swap a PropertyPro database backup.
 * The live collections are not touched until every document and index has
 * passed validation. Same-database renames provide the rollback boundary.
 */
export async function restoreDatabaseBackup(options: {
  db: Db;
  body: ReadableStream<Uint8Array>;
  expectedCompressedBytes: number;
  maxCompressedBytes: number;
  signal?: AbortSignal;
}): Promise<DatabaseRestoreSummary> {
  const { db, body, expectedCompressedBytes, maxCompressedBytes, signal } = options;
  const jobId = randomBytes(9).toString("hex");
  const staged = new Map<string, StagedCollection>();
  const stagedNames = new Set<string>();
  const seenPaths = new Set<string>();
  let manifest: RestoreManifest | null = null;
  let entryCount = 0;
  let compressedBytes = 0;
  let totalUncompressedBytes = 0;
  let restoreCommitted = false;
  const maxUncompressedBytes = getMaxRestoreUncompressedBytes();
  const releaseDistributedLock = await acquireDistributedLock(db, jobId);

  const addUncompressedBytes = (bytes: number) => {
    totalUncompressedBytes += bytes;
    if (totalUncompressedBytes > maxUncompressedBytes) {
      throw new DatabaseRestoreError(
        "The expanded backup exceeds the configured restore limit",
        413,
      );
    }
  };

  const compressedLimit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      compressedBytes += chunk.length;
      if (compressedBytes > maxCompressedBytes) {
        callback(new DatabaseRestoreError("The backup upload is too large", 413));
        return;
      }
      callback(null, chunk);
    },
  });

  let source: Readable | undefined;
  let parser: ReturnType<typeof Parse> | undefined;
  try {
    assertNotAborted(signal);
    source = Readable.fromWeb(body as unknown as NodeReadableStream<Uint8Array>);
    parser = Parse({ forceStream: true });
    source.on("error", (error) => parser?.destroy(error));
    compressedLimit.on("error", (error) => parser?.destroy(error));
    source.pipe(compressedLimit).pipe(parser);

    for await (const rawEntry of parser as unknown as AsyncIterable<Entry>) {
      assertNotAborted(signal);
      const entry = rawEntry as Entry;
      entryCount += 1;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new DatabaseRestoreError("The backup contains too many ZIP entries");
      }
      if (
        entry.type !== "File" ||
        !isSafeDatabaseArchivePath(entry.path) ||
        seenPaths.has(entry.path)
      ) {
        entry.autodrain();
        throw new DatabaseRestoreError(
          "Only a valid PropertyPro database backup ZIP can be restored",
        );
      }
      seenPaths.add(entry.path);

      const parts = collectionPathParts(entry.path);
      if (parts?.kind === "metadata") {
        if (staged.has(parts.encodedName) || staged.size >= MAX_COLLECTIONS) {
          throw new DatabaseRestoreError("The backup contains too many or duplicate collections");
        }
        const metadataText = await readSmallEntry(
          entry,
          MAX_METADATA_BYTES,
          addUncompressedBytes,
        );
        const metadata = parseMetadata(metadataText, parts.encodedName);
        let stagingName: string | undefined;
        if (metadata.type === "collection") {
          stagingName = `__propertypro_restore_${jobId}_${shortHash(metadata.name)}`;
          await db.createCollection(stagingName, metadata.options || {});
          stagedNames.add(stagingName);
        }
        staged.set(parts.encodedName, {
          encodedName: parts.encodedName,
          metadataPath: entry.path,
          metadata,
          stagingName,
          documentCount: 0,
          uncompressedBytes: 0,
        });
      } else if (parts?.kind === "documents") {
        const collection = staged.get(parts.encodedName);
        if (
          !collection ||
          collection.metadata.type !== "collection" ||
          !collection.stagingName ||
          collection.dataPath
        ) {
          throw new DatabaseRestoreError(
            "Collection documents must follow their matching metadata",
          );
        }
        const totals = await streamDocuments(
          entry,
          db,
          collection.stagingName,
          addUncompressedBytes,
        );
        collection.dataPath = entry.path;
        collection.documentCount = totals.documentCount;
        collection.uncompressedBytes = totals.uncompressedBytes;
      } else if (entry.path === "database/manifest.json") {
        if (manifest) throw new DatabaseRestoreError("Duplicate database manifest");
        manifest = parseManifest(
          await readSmallEntry(entry, MAX_METADATA_BYTES, addUncompressedBytes),
        );
      } else {
        await readSmallEntry(entry, MAX_AUXILIARY_ENTRY_BYTES, addUncompressedBytes);
      }
    }

    if (compressedBytes !== expectedCompressedBytes) {
      throw new DatabaseRestoreError("The uploaded backup size did not match its ticket");
    }
    if (!manifest) throw new DatabaseRestoreError("The database manifest is missing");
    validateManifest(manifest, staged);
    const stagedCollections = [...staged.values()];
    await buildStagedIndexes(db, stagedCollections);
    assertNotAborted(signal);

    // From this point onward, finish the swap or rollback even if the browser
    // disconnects. Aborting midway could otherwise strand renamed collections.
    const warnings = await commitStagedRestore(db, jobId, stagedCollections);
    restoreCommitted = true;
    return {
      sourceDatabaseName: manifest.databaseName,
      targetDatabaseName: db.databaseName,
      collectionCount: manifest.collectionCount,
      documentCount: manifest.documentCount,
      uncompressedBytes: manifest.uncompressedBytes,
      compressedBytes,
      warnings,
    };
  } catch (error) {
    if (error instanceof DatabaseRestoreError) throw error;
    const message = error instanceof Error ? error.message : "Unknown restore error";
    throw new DatabaseRestoreError(`Database restore failed: ${message}`, 500);
  } finally {
    source?.destroy();
    compressedLimit.destroy();
    parser?.destroy();
    // Renamed staging collections no longer exist after a successful swap;
    // leftovers from validation or a failed swap are safe to remove.
    await cleanupStaging(db, stagedNames);
    await releaseDistributedLock(restoreCommitted).catch((error) =>
      console.error("Failed to release database restore lock:", error),
    );
  }
}
