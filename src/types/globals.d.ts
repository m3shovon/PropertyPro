import { MongoClient } from "mongodb";
import type { Mongoose } from "mongoose";

/**
 * Global caches for the MongoDB / Mongoose connections.
 *
 * The next-auth `Session` / `User` / `JWT` module augmentations that used to
 * live in this file are gone: auth is Better Auth now, and its session shape is
 * declared as real exported types in `src/lib/auth.ts` (server) and
 * `src/lib/auth-client.ts` (browser) rather than by augmenting a third-party
 * module — which is why swapping the library did not silently untype 70 call
 * sites.
 */
declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
  var _betterAuthMongoClient: MongoClient | undefined;
  var mongoose: {
    conn: Mongoose | null;
    promise: Promise<Mongoose> | null;
  };
}

export {};
