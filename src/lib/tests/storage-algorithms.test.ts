import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveEndpoint,
  resolveRegion,
} from "@/lib/storage/providers/s3-compatible";
import {
  describeMissingCredentials,
  isSelectableProvider,
  storageProviderLabel,
  requiredCredentials,
  PROVIDER_META,
  STORAGE_PROVIDERS,
  STORAGE_PROVIDER_LABELS,
  STORAGE_CREDENTIAL_BLOCKS,
  CREDENTIAL_FIELD_LABELS,
  DEFAULT_STORAGE_PROVIDER,
} from "@/lib/storage/types";
import {
  extensionOf,
  generateStorageKey,
  isExcludedFromMediaLibrary,
  normalizeStorageFolder,
  STORAGE_ROOT_PREFIX,
} from "@/lib/storage/key";
import {
  extractObjectKey,
  isLegacyLocalUrl,
  isManagedStorageUrl,
} from "@/lib/storage/url";
import {
  isHostAllowedForImageOptimization,
  storagePublicHost,
} from "@/lib/remote-image-domains";

// ---------------------------------------------------------------------------
// Endpoint + region derivation
// ---------------------------------------------------------------------------

test("each provider derives its own endpoint", () => {
  assert.equal(
    resolveEndpoint({ provider: "cloudflare_r2", accountId: "acc123" }),
    "https://acc123.r2.cloudflarestorage.com",
  );

  // Spaces addresses every datacenter as <region>.digitaloceanspaces.com.
  assert.equal(
    resolveEndpoint({ provider: "digitalocean", region: "fra1" }),
    "https://fra1.digitaloceanspaces.com",
  );

  // MinIO is the only backend that supplies its own host.
  assert.equal(
    resolveEndpoint({ provider: "minio", endpoint: "https://minio.test:9000" }),
    "https://minio.test:9000",
  );

  // Real AWS: the SDK builds the endpoint from the region itself.
  assert.equal(resolveEndpoint({ provider: "s3", region: "eu-west-1" }), undefined);
});

test("endpoint derivation refuses to guess a missing host", () => {
  assert.throws(() => resolveEndpoint({ provider: "cloudflare_r2" }), /Account ID/);
  assert.throws(() => resolveEndpoint({ provider: "minio" }), /Endpoint URL/);
});

test('"auto" is normalised away for the providers that reject it', () => {
  // R2's convention can linger on a config migrated from it; AWS and MinIO
  // both reject "auto" as a region.
  assert.equal(resolveRegion({ provider: "s3", region: "auto" }), "us-east-1");
  assert.equal(resolveRegion({ provider: "minio", region: "auto" }), "us-east-1");
  assert.equal(resolveRegion({ provider: "digitalocean", region: "auto" }), "nyc3");

  // R2 itself always signs with "auto", whatever was stored.
  assert.equal(resolveRegion({ provider: "cloudflare_r2", region: "eu-west-1" }), "auto");

  assert.equal(resolveRegion({ provider: "s3", region: "ap-south-1" }), "ap-south-1");
  assert.equal(resolveRegion({ provider: "digitalocean", region: "sgp1" }), "sgp1");
});

// ---------------------------------------------------------------------------
// Required credentials
// ---------------------------------------------------------------------------

test("each provider reports the credentials it cannot work without", () => {
  const base = {
    accessKeyId: "key",
    secretAccessKey: "secret",
    bucketName: "bucket",
  };

  assert.deepEqual(describeMissingCredentials({ provider: "s3", ...base, region: "us-east-1" }), []);
  assert.deepEqual(describeMissingCredentials({ provider: "s3", ...base }), ["Region"]);
  assert.deepEqual(describeMissingCredentials({ provider: "minio", ...base }), ["Endpoint URL"]);
  assert.deepEqual(describeMissingCredentials({ provider: "digitalocean", ...base }), ["Region"]);

  assert.deepEqual(
    describeMissingCredentials({ provider: "s3", region: "us-east-1" }),
    ["Access Key ID", "Secret Access Key", "Bucket Name"],
  );
});

test("R2 cannot be considered configured without a public URL", () => {
  const r2 = {
    provider: "cloudflare_r2" as const,
    accessKeyId: "key",
    secretAccessKey: "secret",
    bucketName: "bucket",
    accountId: "acc",
  };

  // R2's derived endpoint is the SigV4-only S3 API: a browser GET always
  // fails. Accepting a blank public URL would persist permanently unreachable
  // URLs into property, avatar and branding records.
  assert.deepEqual(describeMissingCredentials(r2), ["Public URL"]);
  assert.deepEqual(
    describeMissingCredentials({ ...r2, publicUrl: "https://files.example.com" }),
    [],
  );
  assert.deepEqual(describeMissingCredentials({ ...r2, accountId: undefined }), [
    "Account ID",
    "Public URL",
  ]);

  // Everywhere else it stays optional — those hosts can serve public objects.
  const others = { accessKeyId: "key", secretAccessKey: "secret", bucketName: "b" };
  assert.deepEqual(
    describeMissingCredentials({ provider: "s3", ...others, region: "eu-west-1" }),
    [],
  );
  assert.deepEqual(
    describeMissingCredentials({ provider: "minio", ...others, endpoint: "https://m.test" }),
    [],
  );
});

test("every provider-derived table stays in step with PROVIDER_META", () => {
  // The union, the ordered list, the labels, the settings keys and the
  // required-credential rules are all derived from one record. This is the
  // guard that keeps a fifth provider from being half-added.
  const ids = Object.keys(PROVIDER_META) as (keyof typeof PROVIDER_META)[];

  assert.deepEqual(STORAGE_PROVIDERS, ids);
  // Cloudflare R2 leads: it is the recommended backend and the default.
  assert.equal(STORAGE_PROVIDERS[0], DEFAULT_STORAGE_PROVIDER);

  for (const id of ids) {
    assert.equal(STORAGE_PROVIDER_LABELS[id], PROVIDER_META[id].label, id);
    assert.equal(STORAGE_CREDENTIAL_BLOCKS[id], PROVIDER_META[id].settingsKey, id);

    // Requirements are always the universal three plus this provider's extras,
    // and every one of them has a human label to report.
    const required = requiredCredentials(id);
    for (const field of ["accessKeyId", "secretAccessKey", "bucketName"]) {
      assert.ok(required.includes(field as never), `${id} requires ${field}`);
    }
    for (const field of PROVIDER_META[id].requires) {
      assert.ok(required.includes(field), `${id} requires ${field}`);
      assert.ok(CREDENTIAL_FIELD_LABELS[field], `label for ${field}`);
    }
  }

  // The legacy value has a label but no credential requirements to satisfy.
  assert.equal(STORAGE_PROVIDER_LABELS.local, "Local Storage (legacy)");
  assert.deepEqual(requiredCredentials("local"), []);
});

test("only the four backends are selectable; local survives as a label", () => {
  assert.equal(isSelectableProvider("cloudflare_r2"), true);
  assert.equal(isSelectableProvider("minio"), true);
  assert.equal(isSelectableProvider("local"), false);
  assert.equal(isSelectableProvider("dropbox"), false);
  assert.equal(isSelectableProvider(undefined), false);

  assert.equal(storageProviderLabel("local"), "Local Storage (legacy)");
  assert.equal(storageProviderLabel("s3"), "AWS S3");
});

// ---------------------------------------------------------------------------
// Object keys
// ---------------------------------------------------------------------------

test("every generated key lands under the app's own prefix", () => {
  assert.equal(normalizeStorageFolder("PropertyPro/media"), "PropertyPro/media");
  assert.equal(normalizeStorageFolder("media"), "PropertyPro/media");
  assert.equal(normalizeStorageFolder(undefined), "PropertyPro/uploads");
  assert.equal(normalizeStorageFolder(""), "PropertyPro/uploads");

  // A bucket shared with other apps must stay unreachable: traversal segments,
  // absolute paths and backslashes cannot climb out of the prefix.
  assert.equal(normalizeStorageFolder("../../etc"), "PropertyPro/etc");
  assert.equal(normalizeStorageFolder("/PropertyPro/../secrets"), "PropertyPro/secrets");
  assert.equal(normalizeStorageFolder("..\\..\\other-app"), "PropertyPro/other-app");
  assert.equal(normalizeStorageFolder("../.."), "PropertyPro/uploads");

  const key = generateStorageKey("Holiday Photo.JPEG", "../../other-app");
  assert.ok(key.startsWith(STORAGE_ROOT_PREFIX), key);
  // The stored name is generated, never the user's, so uploads cannot collide
  // and no user-controlled string reaches the storage path.
  assert.match(key, /^PropertyPro\/other-app\/\d+_[a-z0-9]{6}\.jpeg$/);
});

test("extensions are normalised, with a fallback for nameless files", () => {
  assert.equal(extensionOf("photo.PNG"), "png");
  assert.equal(extensionOf("archive.tar.gz"), "gz");
  assert.equal(extensionOf("noextension"), "bin");
  assert.equal(extensionOf("noextension", "png"), "png");
  assert.equal(extensionOf("weird.p!n!g"), "png");
});

test("tenant documents stay out of the browsable media library", () => {
  assert.equal(isExcludedFromMediaLibrary("PropertyPro/tenant-documents/u1/x.pdf"), true);
  // Written by a pre-3.1 install to disk — same privacy rule, different key
  // scheme, and the legacy listing merges into the same library.
  assert.equal(isExcludedFromMediaLibrary("uploads/tenant-documents/u1/x.pdf"), true);

  assert.equal(isExcludedFromMediaLibrary("PropertyPro/media/photo.jpg"), false);
  assert.equal(isExcludedFromMediaLibrary("uploads/media/2026/07/photo.jpg"), false);
  // Lease documents remain visible, as they were before multi-provider support.
  assert.equal(isExcludedFromMediaLibrary("PropertyPro/lease-documents/l1/x.pdf"), false);
});

// ---------------------------------------------------------------------------
// Recognising our own URLs — must fail closed
// ---------------------------------------------------------------------------

const r2Context = {
  provider: "cloudflare_r2" as const,
  credentials: {
    accountId: "acc",
    bucketName: "my-bucket",
    publicUrl: "https://files.example.com",
  },
};

test("an unconfigured public URL is not a wildcard", () => {
  // The original check was `url.includes(publicUrl)` with publicUrl defaulting
  // to "" — and every string contains "", so an install without the env var
  // accepted arbitrary URLs. An unset host must match nothing.
  const empty = { provider: "s3" as const, credentials: {} };
  assert.equal(isManagedStorageUrl("https://evil.test/x.png", empty), false);
  assert.equal(extractObjectKey("https://evil.test/x.png", empty), null);
});

test("matching is on the host, not a substring", () => {
  assert.equal(
    isManagedStorageUrl("https://evil.test/?x=r2.cloudflarestorage.com", r2Context),
    false,
  );
  assert.equal(
    isManagedStorageUrl("https://files.example.com.evil.test/x.png", r2Context),
    false,
  );
  assert.equal(isManagedStorageUrl("not-a-url", r2Context), false);
  assert.equal(isManagedStorageUrl("", r2Context), false);
});

test("the configured public host and this account's own endpoint are recognised", () => {
  assert.equal(isManagedStorageUrl("https://files.example.com/a/b.png", r2Context), true);
  // This account's own R2 S3 endpoint.
  assert.equal(
    isManagedStorageUrl("https://acc.r2.cloudflarestorage.com/my-bucket/a.png", r2Context),
    true,
  );
});

test("someone else's bucket is never treated as ours", () => {
  // Anyone can create a free R2/S3/Spaces bucket, so a provider-wide suffix
  // match proves nothing about ownership. These helpers gate SSRF, ticket
  // attachments rendered to staff, and object deletion in our own bucket.
  for (const foreign of [
    "https://attacker.s3.amazonaws.com/PropertyPro/x.png",
    "https://attacker-bucket.s3.us-east-1.amazonaws.com/x.png",
    "https://ec2-203-0-113-9.compute-1.amazonaws.com/x",
    "https://evil.execute-api.us-east-1.amazonaws.com/x",
    "https://pub-someone-else.r2.dev/x.png",
    "https://other.r2.cloudflarestorage.com/bucket/x.png",
    "https://someone.nyc3.digitaloceanspaces.com/x.png",
  ]) {
    assert.equal(isManagedStorageUrl(foreign, r2Context), false, foreign);
    assert.equal(extractObjectKey(foreign, r2Context), null, foreign);
  }
});

test("S3 and Spaces hosts are derived from the configured bucket and region", () => {
  const s3 = {
    provider: "s3" as const,
    credentials: { bucketName: "my-bucket", region: "eu-west-1" },
  };
  assert.equal(
    isManagedStorageUrl("https://my-bucket.s3.eu-west-1.amazonaws.com/a.png", s3),
    true,
  );
  assert.equal(isManagedStorageUrl("https://s3.eu-west-1.amazonaws.com/a.png", s3), true);
  // Right provider family, wrong bucket / wrong region.
  assert.equal(
    isManagedStorageUrl("https://other-bucket.s3.eu-west-1.amazonaws.com/a.png", s3),
    false,
  );
  assert.equal(
    isManagedStorageUrl("https://my-bucket.s3.us-east-1.amazonaws.com/a.png", s3),
    false,
  );

  const spaces = {
    provider: "digitalocean" as const,
    credentials: { bucketName: "my-space", region: "fra1" },
  };
  assert.equal(
    isManagedStorageUrl("https://my-space.fra1.digitaloceanspaces.com/a.png", spaces),
    true,
  );
  assert.equal(
    isManagedStorageUrl("https://my-space.fra1.cdn.digitaloceanspaces.com/a.png", spaces),
    true,
  );
  assert.equal(
    isManagedStorageUrl("https://my-space.nyc3.digitaloceanspaces.com/a.png", spaces),
    false,
  );
});

// ---------------------------------------------------------------------------
// next/image allowlist
// ---------------------------------------------------------------------------

test("the image allowlist covers each provider's own hostnames", () => {
  // Storage is chosen at runtime but remotePatterns is fixed at build time, so
  // this is what decides whether a stored image renders or /_next/image 400s.
  for (const host of [
    "pub-abc123.r2.dev",
    "my-bucket.s3.amazonaws.com",
    "my-bucket.s3.eu-west-1.amazonaws.com",
    "s3.us-east-1.amazonaws.com",
    "my-space.fra1.digitaloceanspaces.com",
    "d111111abcdef8.cloudfront.net",
  ]) {
    assert.equal(isHostAllowedForImageOptimization(host), true, host);
  }

  // A self-hosted MinIO or custom CDN host cannot be known at build time —
  // these are exactly the cases the settings screen has to warn about.
  for (const host of ["minio.example.com", "files.acme.internal", ""]) {
    assert.equal(isHostAllowedForImageOptimization(host), false, host);
  }

  // Ports are ignored when matching.
  assert.equal(isHostAllowedForImageOptimization("pub-x.r2.dev:443"), true);
});

test("the warned-about host is the one images are actually served from", () => {
  assert.equal(
    storagePublicHost({ publicUrl: "https://cdn.example.com/" }),
    "cdn.example.com",
  );
  // No public URL: MinIO serves straight from its endpoint.
  assert.equal(
    storagePublicHost({ endpoint: "https://minio.internal:9000" }),
    "minio.internal:9000",
  );
  assert.equal(storagePublicHost({}), null);
  assert.equal(storagePublicHost({ publicUrl: "not-a-url" }), null);
});

test("a malformed percent-escape returns null instead of throwing", () => {
  // decodeURIComponent throws URIError on a stray escape; callers rely on a
  // null so the route answers 400/403 rather than a 500.
  assert.equal(extractObjectKey("https://files.example.com/a%zz.png", r2Context), null);
  assert.equal(extractObjectKey("https://files.example.com/%E0%A4.png", r2Context), null);
});

test("a custom MinIO endpoint is recognised from the config alone", () => {
  const minio = {
    provider: "minio" as const,
    credentials: { endpoint: "https://minio.internal:9000", bucketName: "assets" },
  };
  assert.equal(isManagedStorageUrl("https://minio.internal:9000/assets/a.png", minio), true);
  assert.equal(isManagedStorageUrl("https://minio.internal/assets/a.png", minio), false);

  // Path-style URLs carry the bucket as the first segment; it is not part of
  // the object key used to delete the object later.
  assert.equal(
    extractObjectKey("https://minio.internal:9000/assets/PropertyPro/media/a.png", minio),
    "PropertyPro/media/a.png",
  );
});

test("keys are recovered from public and legacy-local URLs", () => {
  assert.equal(
    extractObjectKey("https://files.example.com/PropertyPro/media/a.png", r2Context),
    "PropertyPro/media/a.png",
  );
  // Percent-encoded paths decode back to the stored key.
  assert.equal(
    extractObjectKey("https://files.example.com/PropertyPro/media/a%20b.png", r2Context),
    "PropertyPro/media/a b.png",
  );

  // Files written by the retired local backend stay addressable.
  assert.equal(isLegacyLocalUrl("/uploads/media/2026/07/a.png"), true);
  assert.equal(isLegacyLocalUrl("/uploads/../etc/passwd"), false);
  assert.equal(isLegacyLocalUrl("/media/a.png"), false);
  assert.equal(
    extractObjectKey("/uploads/media/2026/07/a.png", r2Context),
    "uploads/media/2026/07/a.png",
  );
});
