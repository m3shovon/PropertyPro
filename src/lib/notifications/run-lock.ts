import mongoose from "mongoose";

/**
 * PropertyPro - Cross-instance job lock
 *
 * A lease-based mutex stored in MongoDB so only one process runs a given job at
 * a time. Deliberately not Redis: this product ships to self-hosted buyers who
 * are guaranteed a database and nothing else, and a lock that requires extra
 * infrastructure is a lock most installs would not have.
 *
 * The lease expires on its own, so a process that dies mid-run cannot wedge the
 * job forever — the next run takes over once `ttlMs` has elapsed.
 */

const COLLECTION = "job_locks";

interface JobLock {
  _id: string;
  holder: string;
  acquiredAt: Date;
  expiresAt: Date;
}

export interface RunLockResult<T> {
  acquired: boolean;
  result?: T;
}

function locks() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  return db.collection<JobLock>(COLLECTION);
}

/**
 * Run `task` while holding `name`, or report that someone else holds it.
 *
 * Acquisition is a single conditional upsert: it succeeds only when no lock row
 * exists or the existing lease has expired. A concurrent acquirer loses the
 * upsert race with a duplicate-key error, which is the "not acquired" answer,
 * not a failure.
 */
export async function withRunLock<T>(
  name: string,
  ttlMs: number,
  task: () => Promise<T>
): Promise<RunLockResult<T>> {
  const holder = new mongoose.Types.ObjectId().toString();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  const collection = locks();

  try {
    await collection.updateOne(
      { _id: name, expiresAt: { $lte: now } },
      { $set: { holder, acquiredAt: now, expiresAt } },
      { upsert: true }
    );
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      return { acquired: false };
    }
    throw error;
  }

  // Confirm we are the holder: an upsert that matched an expired lease and a
  // concurrent one can both report success on some server versions.
  const current = await collection.findOne({ _id: name });
  if (current?.holder !== holder) {
    return { acquired: false };
  }

  try {
    const result = await task();
    return { acquired: true, result };
  } finally {
    // Only release our own lease — never a lease a later run has taken over.
    await collection
      .deleteOne({ _id: name, holder })
      .catch(() => undefined);
  }
}
