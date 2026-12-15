/**
 * PropertyPro - Remote Image Domains
 *
 * `next/image` can only optimise hosts named at build time, but the storage
 * backend is now chosen at runtime from Settings → Storage. This module holds
 * the hostnames every supported provider can serve from, so a bucket on S3,
 * Spaces or R2 works without editing next.config.ts.
 *
 * A self-hosted MinIO instance (or a custom CDN domain) has a hostname only
 * the deployment knows, so it is picked up from `STORAGE_PUBLIC_URL` /
 * `STORAGE_ENDPOINT`. Those are read in next.config.ts at build/startup.
 *
 * A host configured *only* through Settings → Storage is therefore not in the
 * list, and Next does not degrade gracefully: `/_next/image` answers 400
 * ("url" parameter is not allowed) rather than serving the image unoptimised.
 * `isHostAllowedForImageOptimization` exists so the storage settings screen
 * can warn about exactly that instead of leaving broken images unexplained.
 *
 * Imported by next.config.ts, so it must stay dependency-free.
 */

export interface RemoteImagePattern {
  protocol: "https" | "http";
  hostname: string;
  pathname: string;
}

/** Hostnames the supported object stores serve from. */
export const DEFAULT_REMOTE_IMAGE_PATTERNS: RemoteImagePattern[] = [
  // Cloudflare R2
  { protocol: "https", hostname: "**.r2.dev", pathname: "/**" },
  { protocol: "https", hostname: "**.r2.cloudflarestorage.com", pathname: "/**" },
  // AWS S3 — path-style, virtual-hosted, and regional variants of each
  { protocol: "https", hostname: "s3.amazonaws.com", pathname: "/**" },
  { protocol: "https", hostname: "s3.*.amazonaws.com", pathname: "/**" },
  { protocol: "https", hostname: "**.s3.amazonaws.com", pathname: "/**" },
  { protocol: "https", hostname: "**.s3.*.amazonaws.com", pathname: "/**" },
  // CloudFront, the usual CDN in front of an S3 bucket
  { protocol: "https", hostname: "**.cloudfront.net", pathname: "/**" },
  // DigitalOcean Spaces, direct and through its CDN
  { protocol: "https", hostname: "**.digitaloceanspaces.com", pathname: "/**" },
  // Cloudinary
  { protocol: "https", hostname: "res.cloudinary.com", pathname: "/**" },
  // Seed/demo imagery
  { protocol: "https", hostname: "picsum.photos", pathname: "/**" },
];

/** Env vars that may name a storage host, most specific first. */
const HOST_ENV_VARS = [
  "STORAGE_PUBLIC_URL",
  "STORAGE_ENDPOINT",
  // Deprecated R2-era names, still honoured so an existing .env keeps working.
  "NEXT_PUBLIC_R2_PUBLIC_URL",
  "R2_PUBLIC_URL",
];

/**
 * Extra patterns for hosts this deployment configured through the environment
 * — a custom CDN domain or a self-hosted MinIO endpoint. MinIO is commonly
 * served over plain http on an internal host, so the URL's own protocol is
 * honoured rather than forced to https.
 */
export function getEnvRemoteImagePatterns(): RemoteImagePattern[] {
  const patterns: RemoteImagePattern[] = [];
  const seen = new Set<string>();

  for (const name of HOST_ENV_VARS) {
    const value = process.env[name]?.trim();
    if (!value) continue;

    try {
      const url = new URL(value);
      const protocol = url.protocol === "http:" ? "http" : "https";
      const key = `${protocol}//${url.hostname}`;
      if (seen.has(key)) continue;
      seen.add(key);
      patterns.push({ protocol, hostname: url.hostname, pathname: "/**" });
    } catch {
      // Not a URL — nothing to whitelist, and next.config must not throw.
    }
  }

  return patterns;
}

/** The full remotePatterns list for next.config.ts. */
export function getRemoteImagePatterns(): RemoteImagePattern[] {
  return [...getEnvRemoteImagePatterns(), ...DEFAULT_REMOTE_IMAGE_PATTERNS];
}

/**
 * Turn one of the hostname globs above into a matcher: `*` spans a single
 * label, `**` spans any number of them (matching how Next interprets them).
 */
function hostnameGlobToRegExp(pattern: string): RegExp {
  const source = pattern
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((literal) => literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^.]*")
    )
    .join(".*");
  return new RegExp(`^${source}$`, "i");
}

/**
 * Would `/_next/image` accept this host? Used to warn an admin whose storage
 * host was configured in the database and therefore never reached the
 * build-time allowlist — without this they just see broken images everywhere.
 */
export function isHostAllowedForImageOptimization(host: string): boolean {
  if (!host) return false;
  const hostname = host.toLowerCase().split(":")[0];
  return getRemoteImagePatterns().some((pattern) =>
    hostnameGlobToRegExp(pattern.hostname).test(hostname)
  );
}

/**
 * The public host images will actually be served from, or null when the
 * credentials name none.
 */
export function storagePublicHost(credentials: {
  publicUrl?: string;
  endpoint?: string;
}): string | null {
  for (const value of [credentials.publicUrl, credentials.endpoint]) {
    if (!value) continue;
    try {
      return new URL(value).host.toLowerCase();
    } catch {
      // Not a URL — nothing to check.
    }
  }
  return null;
}
