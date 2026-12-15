import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const RESTORE_CONFIRMATION = "RESTORE DATABASE";
export const RESTORE_TICKET_TTL_MS = 5 * 60 * 1000;
export const RESTORE_CONTROL_COLLECTION = "__propertypro_restore_control";
export const DEFAULT_MAX_RESTORE_UPLOAD_BYTES = 1024 * 1024 * 1024;
export const DEFAULT_MAX_RESTORE_UNCOMPRESSED_BYTES = 10 * 1024 * 1024 * 1024;
export const RESTORE_INTERNAL_PREFIXES = [
  "__propertypro_restore_",
  "__propertypro_rollback_",
] as const;

interface RestoreTicketPayload {
  version: 1;
  userId: string;
  fileSize: number;
  expiresAt: number;
  nonce: string;
}

function positiveMegabytesFromEnv(name: string, fallbackBytes: number): number {
  const raw = process.env[name];
  if (!raw) return fallbackBytes;
  const megabytes = Number(raw);
  if (!Number.isFinite(megabytes) || megabytes <= 0) return fallbackBytes;
  return Math.floor(megabytes * 1024 * 1024);
}

export function getMaxRestoreUploadBytes(): number {
  return positiveMegabytesFromEnv(
    "RESTORE_MAX_UPLOAD_MB",
    DEFAULT_MAX_RESTORE_UPLOAD_BYTES,
  );
}

export function getMaxRestoreUncompressedBytes(): number {
  return positiveMegabytesFromEnv(
    "RESTORE_MAX_UNCOMPRESSED_MB",
    DEFAULT_MAX_RESTORE_UNCOMPRESSED_BYTES,
  );
}

function signature(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`database-restore:${encodedPayload}`)
    .digest("base64url");
}

export function createRestoreTicket(
  userId: string,
  fileSize: number,
  secret: string,
  now = Date.now(),
): string {
  const payload: RestoreTicketPayload = {
    version: 1,
    userId,
    fileSize,
    expiresAt: now + RESTORE_TICKET_TTL_MS,
    nonce: randomBytes(16).toString("base64url"),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  return `${encodedPayload}.${signature(encodedPayload, secret)}`;
}

export function verifyRestoreTicket(
  token: string,
  expectedUserId: string,
  expectedFileSize: number,
  secret: string,
  now = Date.now(),
): boolean {
  const [encodedPayload, suppliedSignature, extra] = token.split(".");
  if (!encodedPayload || !suppliedSignature || extra) return false;

  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(signature(encodedPayload, secret));
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    return false;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<RestoreTicketPayload>;
    return (
      payload.version === 1 &&
      payload.userId === expectedUserId &&
      payload.fileSize === expectedFileSize &&
      Number.isSafeInteger(payload.fileSize) &&
      payload.fileSize! > 0 &&
      typeof payload.expiresAt === "number" &&
      payload.expiresAt >= now &&
      payload.expiresAt <= now + RESTORE_TICKET_TTL_MS &&
      typeof payload.nonce === "string" &&
      payload.nonce.length >= 16
    );
  } catch {
    return false;
  }
}

export function isInternalRestoreCollection(name: string): boolean {
  return RESTORE_INTERNAL_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export function isSafeRestoreCollectionName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    Buffer.byteLength(name, "utf8") <= 120 &&
    !name.includes("\0") &&
    !name.includes("$") &&
    !name.startsWith("system.") &&
    !isInternalRestoreCollection(name)
  );
}

export function isSafeDatabaseArchivePath(path: string): boolean {
  if (
    !path ||
    path.includes("\0") ||
    path.includes("\\") ||
    path.startsWith("/") ||
    path.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    return false;
  }

  if (
    path === "database/manifest.json" ||
    path === "database/restore.mjs" ||
    path === "database/RESTORE.md"
  ) {
    return true;
  }

  return /^database\/collections\/[A-Za-z0-9_-]+\/(metadata\.ejson|documents\.ejsonl)$/.test(
    path,
  );
}
