export const DATABASE_RESTORE_SCRIPT = String.raw`#!/usr/bin/env node
import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, BSON } from "mongodb";

const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const uri = valueAfter("--uri") || process.env.MONGODB_URI;
const targetDbName = valueAfter("--db");
const shouldDrop = args.includes("--drop");
const root = path.resolve(valueAfter("--backup-dir") || path.dirname(fileURLToPath(import.meta.url)));

if (!uri) {
  console.error("Provide --uri <mongodb-uri> or set MONGODB_URI.");
  process.exit(1);
}

const manifestPath = path.join(root, "manifest.json");
if (!existsSync(manifestPath)) {
  console.error("manifest.json was not found. Point --backup-dir at the extracted database directory.");
  process.exit(1);
}

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const client = new MongoClient(uri);
await client.connect();

try {
  const db = client.db(targetDbName || manifest.databaseName);
  const collections = manifest.collections.filter((item) => item.type === "collection");
  const views = manifest.collections.filter((item) => item.type === "view");

  for (const item of collections) {
    const metadata = BSON.EJSON.parse(await readFile(path.join(root, item.metadataPath), "utf8"));
    const exists = (await db.listCollections({ name: item.name }, { nameOnly: true }).toArray()).length > 0;
    if (exists && shouldDrop) await db.collection(item.name).drop();
    if (!exists || shouldDrop) await db.createCollection(item.name, metadata.options || {});

    const batch = [];
    const lines = createInterface({
      input: createReadStream(path.join(root, item.dataPath)),
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      if (!line.trim()) continue;
      batch.push(BSON.EJSON.parse(line, { relaxed: false }));
      if (batch.length === 500) {
        await db.collection(item.name).insertMany(batch, { ordered: false });
        batch.length = 0;
      }
    }
    if (batch.length) await db.collection(item.name).insertMany(batch, { ordered: false });

    const indexes = (metadata.indexes || [])
      .filter((index) => index.name !== "_id_")
      .map(({ v, ns, ...index }) => index);
    if (indexes.length) await db.collection(item.name).createIndexes(indexes);
    console.log("Restored " + item.name + " (" + item.documentCount + " documents)");
  }

  for (const item of views) {
    const metadata = BSON.EJSON.parse(await readFile(path.join(root, item.metadataPath), "utf8"));
    const exists = (await db.listCollections({ name: item.name }, { nameOnly: true }).toArray()).length > 0;
    if (exists && shouldDrop) await db.collection(item.name).drop();
    if (!exists || shouldDrop) await db.createCollection(item.name, metadata.options || {});
    console.log("Restored view " + item.name);
  }
} finally {
  await client.close();
}
`;

export const DATABASE_RESTORE_GUIDE = `# Restore this PropertyPro database backup

This is a logical MongoDB backup in Canonical Extended JSON format. It preserves
BSON value types, collection options, views, and secondary index definitions.

1. Extract the ZIP file.
2. Use Node.js 20+ in a folder where the \`mongodb\` package is installed
   (the PropertyPro project already includes it).
3. Run:

   \`node database/restore.mjs --uri "<mongodb-uri>" --db "<target-database>"\`

Add \`--drop\` only when you intentionally want to replace collections that
already exist. Test every restore in a separate database before using it in
production. Runtime environment secrets are not stored as separate files in an
application backup; recreate them from your secure secret manager.

Important: this on-demand logical export reads a live database. For guaranteed
point-in-time recovery and continuous disaster protection, also configure your
MongoDB provider's scheduled snapshots / point-in-time backup.
`;
