import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

const PREFIX = "enc:v1:";

function getKey(): Buffer {
  const secret =
    process.env.DATA_ENCRYPTION_KEY || process.env.ENCRYPTION_KEY || "";
  if (secret.length < 32) {
    throw new Error(
      "DATA_ENCRYPTION_KEY (or ENCRYPTION_KEY) must contain at least 32 characters"
    );
  }
  return createHash("sha256").update(secret).digest();
}

export function isEncryptedSensitiveValue(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptSensitiveValue(value?: string | null): string | undefined {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  if (isEncryptedSensitiveValue(normalized)) return normalized;

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(normalized, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSensitiveValue(value?: string | null): string | undefined {
  if (!value) return undefined;
  if (!isEncryptedSensitiveValue(value)) return value;

  const [ivPart, tagPart, encryptedPart] = value.slice(PREFIX.length).split(".");
  if (!ivPart || !tagPart || !encryptedPart) {
    throw new Error("Invalid encrypted sensitive value");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    getKey(),
    Buffer.from(ivPart, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
