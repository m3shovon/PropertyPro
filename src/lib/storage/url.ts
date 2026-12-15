/**
 * PropertyPro - Stored-URL Recognition
 *
 * Before the app deletes an object, or persists a caller-supplied URL, it has
 * to answer "is this actually one of our files?". That used to be an R2-only
 * check against a build-time env var; with the backend now chosen at runtime
 * it is resolved against the active configuration instead.
 *
 * These helpers must **fail closed**. The original implementation was
 * `url.includes(publicUrl)` with the public URL defaulting to "" — and every
 * string contains "", so any install without the env var set accepted
 * arbitrary URLs. An unset host is treated here as "nothing to match", never
 * as a wildcard, and matching is done on the URL's host rather than as a
 * substring so `https://evil.test/?x=r2.cloudflarestorage.com` cannot slip
 * through.
 *
 * Pure string handling — no SDK, no DB. Callers pass the resolved config.
 */

import type { StorageCredentials, StoredStorageProvider } from "./types";

export interface StorageUrlContext {
  provider: StoredStorageProvider;
  credentials: StorageCredentials;
}

function hostOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Every hostname *this* deployment's bucket can legitimately be served from.
 *
 * Deliberately built from the configured account/bucket/region rather than
 * from provider-wide suffixes: `*.amazonaws.com` or `*.r2.dev` would match any
 * bucket on the internet, including one an attacker owns. Anyone can create a
 * free R2 or S3 bucket, so a suffix match proves nothing about ownership —
 * and these helpers gate SSRF, attachment storage and object deletion.
 */
function managedHosts(context: StorageUrlContext): Set<string> {
  const hosts = new Set<string>();
  const add = (host: string | null) => {
    if (host) hosts.add(host.toLowerCase());
  };

  const { accountId, bucketName, region, endpoint, publicUrl } =
    context.credentials;

  // A CDN / custom domain the admin configured, and a MinIO endpoint they
  // typed in full, are ours by definition.
  add(hostOf(publicUrl));
  add(hostOf(endpoint));

  switch (context.provider) {
    case "cloudflare_r2":
      // Only this account's S3 API host — not the whole r2.cloudflarestorage.com
      // space, and not the shared `*.r2.dev` public domain.
      if (accountId) add(`${accountId}.r2.cloudflarestorage.com`);
      break;

    case "s3": {
      // Path-style and virtual-hosted forms, global and regional.
      add("s3.amazonaws.com");
      if (region) add(`s3.${region}.amazonaws.com`);
      if (bucketName) {
        add(`${bucketName}.s3.amazonaws.com`);
        if (region) add(`${bucketName}.s3.${region}.amazonaws.com`);
      }
      break;
    }

    case "digitalocean": {
      const slug = region && region !== "auto" ? region : "nyc3";
      add(`${slug}.digitaloceanspaces.com`);
      if (bucketName) {
        add(`${bucketName}.${slug}.digitaloceanspaces.com`);
        // Spaces CDN alias for the same Space.
        add(`${bucketName}.${slug}.cdn.digitaloceanspaces.com`);
      }
      break;
    }

    case "minio":
    case "local":
      // MinIO has no derivable host beyond the endpoint added above; legacy
      // local storage is matched by path, not host.
      break;

    case "cloudinary":
      add("res.cloudinary.com");
      break;
  }

  return hosts;
}

/**
 * A root-relative `/uploads/...` path, i.e. a file written by the legacy local
 * storage backend of a pre-3.1 install.
 */
export function isLegacyLocalUrl(url: string): boolean {
  return url.startsWith("/uploads/") && !url.includes("..");
}

/**
 * True when `url` points at storage this deployment controls: the configured
 * public URL / custom endpoint, or a host derived from this install's own
 * account, bucket and region.
 *
 * Fails closed — an unconfigured install matches nothing but legacy local
 * paths.
 */
export function isManagedStorageUrl(
  url: string,
  context: StorageUrlContext
): boolean {
  if (!url) return false;
  if (isLegacyLocalUrl(url)) return true;

  const host = hostOf(url);
  if (!host) return false;

  return managedHosts(context).has(host);
}

/**
 * Recover the object key from a stored URL, or null when the URL is not ours.
 *
 * Path-style URLs (`https://<endpoint>/<bucket>/<key>`) are used for R2, MinIO
 * and Spaces, so the bucket segment is stripped when it leads the path.
 */
export function extractObjectKey(
  url: string,
  context: StorageUrlContext
): string | null {
  if (!isManagedStorageUrl(url, context)) return null;

  if (isLegacyLocalUrl(url)) {
    return url.replace(/^\/+/, "");
  }

  // Both the parse and the decode have to be guarded: decodeURIComponent
  // throws URIError on a stray escape like "%zz", and callers rely on this
  // returning null rather than blowing a route up with a 500.
  let key: string;
  try {
    key = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  if (!key) return null;

  const bucket = context.credentials.bucketName;
  if (context.provider === "cloudinary") {
    // Cloudinary delivery URLs look like:
    //   https://res.cloudinary.com/<cloud_name>/<resource_type>/upload/[v12345/]<key>
    const cloudPrefix = bucket ? `${bucket}/` : "";
    const strippedCloud =
      cloudPrefix && key.startsWith(cloudPrefix)
        ? key.slice(cloudPrefix.length)
        : key;
    const match = strippedCloud.match(
      /^(?:image|video|raw)\/upload\/(?:v\d+\/)?(.+)$/
    );
    return match ? match[1] : strippedCloud || null;
  }

  if (bucket && key.startsWith(`${bucket}/`)) {
    return key.slice(bucket.length + 1) || null;
  }

  return key;
}
