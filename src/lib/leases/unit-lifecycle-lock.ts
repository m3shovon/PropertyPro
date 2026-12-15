import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

interface UnitLifecycleLockDocument {
  _id: string;
  token: string;
  expiresAt: Date;
}

let indexPromise: Promise<void> | null = null;

function collection() {
  return mongoose.connection.collection<UnitLifecycleLockDocument>(
    "lease_unit_lifecycle_locks"
  );
}

async function ensureIndex(): Promise<void> {
  indexPromise ??= collection()
    .createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "lease_unit_lifecycle_lock_ttl" }
    )
    .then(() => undefined)
    .catch((error) => {
      // The unique _id still provides locking and stale locks are reclaimed on
      // acquisition. TTL is cleanup-only, so restricted DB users remain usable.
      console.warn("Could not create lifecycle lock TTL index:", error);
    });
  await indexPromise;
}

export function unitLifecycleLockKey(
  propertyId: unknown,
  unitId: unknown
): string {
  return `${String(propertyId)}:${String(unitId)}`;
}

export async function withUnitLifecycleLock<T>(
  propertyId: unknown,
  unitId: unknown,
  operation: () => Promise<T>
): Promise<T> {
  await ensureIndex();
  const key = unitLifecycleLockKey(propertyId, unitId);
  const token = randomUUID();
  const expiresAt = new Date(Date.now() + 5 * 60_000);
  const locks = collection();

  try {
    try {
      await locks.insertOne({ _id: key, token, expiresAt });
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      // TTL cleanup is asynchronous. Reclaim a lock whose deadline has already
      // elapsed before reporting a real concurrent operation.
      const stale = await locks.deleteOne({
        _id: key,
        expiresAt: { $lte: new Date() },
      });
      if (stale.deletedCount !== 1) {
        throw Object.assign(
          new Error(
            "Another lease lifecycle operation is in progress for this unit. Refresh and retry."
          ),
          { statusCode: 409 }
        );
      }
      await locks.insertOne({ _id: key, token, expiresAt });
    }
    return await operation();
  } finally {
    await locks.deleteOne({ _id: key, token }).catch(() => undefined);
  }
}
