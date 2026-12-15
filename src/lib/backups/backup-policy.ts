import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_TICKET_TTL_MS = 2 * 60 * 1000;

export const BACKUP_TYPES = ["database", "application"] as const;
export type BackupType = (typeof BACKUP_TYPES)[number];

interface BackupTicketPayload {
  version: 1;
  userId: string;
  type: BackupType;
  expiresAt: number;
  nonce: string;
}

const EXCLUDED_DIRECTORY_NAMES = new Set([
  ".git",
  ".agents",
  ".codex",
  ".idea",
  ".next",
  ".turbo",
  ".vscode",
  ".cache",
  "node_modules",
]);

// Generic directory names that also occur inside legitimate source paths
// (src/lib/backups, src/app/api/backups), so they are only excluded when they
// sit directly at the application root.
const EXCLUDED_ROOT_DIRECTORY_NAMES = new Set([
  "coverage",
  "dist",
  "build",
  "backups",
  "tmp",
  "temp",
]);

const EXCLUDED_FILE_NAMES = new Set([
  ".DS_Store",
  ".env",
  ".env.local",
  "npm-debug.log",
  "pnpm-debug.log",
  "yarn-debug.log",
  "yarn-error.log",
  ".npmrc",
  ".netrc",
  "credentials.json",
  "service-account.json",
]);

export function isBackupType(value: unknown): value is BackupType {
  return BACKUP_TYPES.includes(value as BackupType);
}

export function getBackupSecret(): string {
  // Same resolution order as the auth secret in better-auth.ts: a fresh v4
  // install sets only BETTER_AUTH_SECRET (per .env.example), and the download
  // tickets must be signed by the same secret family that signs sessions.
  const secret =
    process.env.BETTER_AUTH_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET (or AUTH_SECRET / NEXTAUTH_SECRET) is required to issue secure backup downloads",
    );
  }
  return secret;
}

function sign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(encodedPayload).digest("base64url");
}

export function createBackupTicket(
  userId: string,
  type: BackupType,
  secret: string,
  now = Date.now(),
): string {
  const payload: BackupTicketPayload = {
    version: 1,
    userId,
    type,
    expiresAt: now + BACKUP_TICKET_TTL_MS,
    nonce: randomBytes(16).toString("base64url"),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  return `${encodedPayload}.${sign(encodedPayload, secret)}`;
}

export function verifyBackupTicket(
  token: string,
  expectedUserId: string,
  expectedType: BackupType,
  secret: string,
  now = Date.now(),
): boolean {
  const [encodedPayload, suppliedSignature, extra] = token.split(".");
  if (!encodedPayload || !suppliedSignature || extra) return false;

  const expectedSignature = sign(encodedPayload, secret);
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    return false;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<BackupTicketPayload>;

    return (
      payload.version === 1 &&
      payload.userId === expectedUserId &&
      payload.type === expectedType &&
      typeof payload.expiresAt === "number" &&
      payload.expiresAt >= now &&
      payload.expiresAt <= now + BACKUP_TICKET_TTL_MS &&
      typeof payload.nonce === "string" &&
      payload.nonce.length >= 16
    );
  } catch {
    return false;
  }
}

/**
 * Decide which deployment files belong in a portable application backup.
 * Paths are POSIX-style and relative to the application root.
 */
export function shouldIncludeApplicationPath(
  relativePath: string,
  isDirectory: boolean,
): boolean {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return true;

  if (segments.some((segment) => EXCLUDED_DIRECTORY_NAMES.has(segment))) {
    return false;
  }

  if (EXCLUDED_ROOT_DIRECTORY_NAMES.has(segments[0])) {
    return false;
  }

  if (isDirectory) return true;

  const filename = segments.at(-1) || "";
  if (EXCLUDED_FILE_NAMES.has(filename) || filename.endsWith(".log")) {
    return false;
  }

  if (/\.(pem|p12|pfx|jks)$/i.test(filename) || /^id_(rsa|ed25519)$/i.test(filename)) {
    return false;
  }

  // Keep the distributable template, but never package runtime environment
  // files such as .env.production or .env.development.local.
  if (filename.startsWith(".env") && filename !== ".env.example") {
    return false;
  }

  return true;
}

/** Prevent absolute paths and traversal entries inside generated ZIP files. */
export function toSafeArchivePath(value: string): string {
  return value
    .replaceAll("\\", "/")
    .replaceAll("\0", "")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .map((segment) => (segment === ".." ? "__parent__" : segment))
    .join("/");
}

export function getBackupFilename(type: BackupType, now = new Date()): string {
  const timestamp = now
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replaceAll(":", "-");
  return `propertypro-${type}-backup-${timestamp}.zip`;
}
