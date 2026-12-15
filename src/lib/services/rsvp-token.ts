import "server-only";

import { createHmac, timingSafeEqual } from "crypto";

/**
 * Signed RSVP/invitation tokens.
 *
 * The previous format was bare base64 JSON — anyone who could produce an
 * ObjectId could mint a "token", read event details and a registered
 * attendee's name and email, and flip anyone's RSVP, all unauthenticated.
 * ObjectIds are not secrets: they appear in URLs, exports and logs.
 *
 * The payload is now HMAC-signed with the deployment's auth secret, so only
 * tokens this server issued verify. Tokens issued before the upgrade stop
 * working — deliberately, since anything unsigned is indistinguishable from a
 * forgery; the invitee asks for a fresh invitation and loses nothing else.
 */

const SEPARATOR = ".";

function rsvpSecret(): string {
  // Same resolution order as better-auth.ts: the token must be signed by the
  // same secret family that signs sessions.
  const secret =
    process.env.BETTER_AUTH_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET (or AUTH_SECRET / NEXTAUTH_SECRET) is required to sign RSVP tokens"
    );
  }
  return secret;
}

export function signRsvpPayload(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", rsvpSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}${SEPARATOR}${signature}`;
}

/** The verified payload, or null for anything unsigned, tampered or garbled. */
export function verifyRsvpToken(
  token: string
): Record<string, unknown> | null {
  const separatorIndex = token.lastIndexOf(SEPARATOR);
  if (separatorIndex <= 0) return null;

  const encoded = token.slice(0, separatorIndex);
  const provided = Buffer.from(token.slice(separatorIndex + 1), "base64url");
  const expected = createHmac("sha256", rsvpSecret())
    .update(encoded)
    .digest();

  // timingSafeEqual throws on length mismatch, so compare lengths first —
  // length is not a secret.
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(provided, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString());
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
