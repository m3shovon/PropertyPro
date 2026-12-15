type ReferenceRecord = Record<string, unknown> & {
  toHexString?: () => string;
};

function safeObjectIdString(value: ReferenceRecord): string | null {
  if (typeof value.toHexString !== "function") {
    return null;
  }

  try {
    const result = value.toHexString();
    return result.trim() ? result : null;
  } catch {
    return null;
  }
}

/**
 * Resolve ids from strings, ObjectIds, and populated Mongoose references.
 *
 * MongoDB ObjectIds expose an `_id` getter that returns the ObjectId itself.
 * Recursing through that getter without cycle protection causes a stack
 * overflow on tenant-scoped lease routes.
 */
export function resolveReferenceId(value: unknown): string | null {
  const visited = new WeakSet<object>();

  const resolve = (candidate: unknown): string | null => {
    if (candidate === null || candidate === undefined || candidate === "") {
      return null;
    }

    if (
      typeof candidate === "string" ||
      typeof candidate === "number" ||
      typeof candidate === "bigint"
    ) {
      return String(candidate);
    }

    if (typeof candidate !== "object") {
      return null;
    }

    if (visited.has(candidate)) {
      return null;
    }
    visited.add(candidate);

    const record = candidate as ReferenceRecord;
    const objectId = safeObjectIdString(record);
    if (objectId) {
      return objectId;
    }

    for (const field of ["_id", "id", "userId"] as const) {
      const nested = record[field];
      if (nested === undefined || nested === null || nested === candidate) {
        continue;
      }

      const resolved = resolve(nested);
      if (resolved) {
        return resolved;
      }
    }

    if (typeof record.toString === "function") {
      try {
        const stringValue = record.toString();
        if (
          stringValue &&
          stringValue !== "[object Object]" &&
          stringValue !== "[object Undefined]"
        ) {
          return stringValue;
        }
      } catch {
        return null;
      }
    }

    return null;
  };

  return resolve(value);
}
