/**
 * PropertyPro - Optional MongoDB transaction helper
 *
 * MongoDB multi-document transactions require a replica set or mongos. On a
 * standalone mongod (a common self-hosted setup), `session.withTransaction()`
 * throws as soon as a write runs inside it, which would break any feature that
 * relies on it.
 *
 * `withOptionalTransaction` runs the work atomically when transactions are
 * available, and falls back to a best-effort, non-transactional run when they
 * are not. The callback receives the session (or `undefined` in the fallback) —
 * thread it through to your model/query calls (`.session(session || null)`,
 * `doc.save({ session })`, `{ session }` on updates) so the writes join the
 * transaction when there is one.
 */

import mongoose from "mongoose";

/**
 * Detect the "transactions require a replica set" class of errors so we can
 * gracefully fall back to a non-transactional execution on standalone MongoDB.
 */
export function isTransactionUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: number | string })?.code;
  return (
    code === 20 ||
    code === 40415 ||
    /Transaction numbers are only allowed/i.test(message) ||
    /replica set/i.test(message) ||
    /transactions? (are|is) not supported/i.test(message) ||
    /Transaction .* not supported/i.test(message)
  );
}

export async function withOptionalTransaction<T>(
  fn: (session?: mongoose.ClientSession) => Promise<T>,
  options: {
    onFallback?: (error: unknown) => void;
  } = {}
): Promise<T> {
  let session: mongoose.ClientSession | undefined;
  try {
    session = await mongoose.startSession();
    let result: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    // withTransaction resolves only after the callback ran successfully.
    return result!;
  } catch (error) {
    if (isTransactionUnsupported(error)) {
      // Standalone MongoDB: re-run without a transaction. The failed attempt
      // could not have persisted partial writes (the first write is what throws
      // the unsupported-transaction error), so this is safe to re-run.
      options.onFallback?.(error);
      return fn(undefined);
    }
    throw error;
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}
