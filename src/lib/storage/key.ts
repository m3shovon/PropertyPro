/**
 * PropertyPro - Storage Key Generation
 *
 * Every object this app writes lives under the `PropertyPro/` prefix, whatever
 * the backend. That prefix is what makes it safe to point the Media library at
 * a bucket shared with other apps: listing is scoped to our own folder and
 * nothing else in the bucket is ever surfaced.
 *
 * Pure string handling — safe to import anywhere.
 */

/** Root prefix for everything this app stores. */
export const STORAGE_ROOT_PREFIX = "PropertyPro/";

/** Folders the app writes to, so no route has to spell one out by hand. */
export const STORAGE_FOLDERS = {
  media: "PropertyPro/media",
  uploads: "PropertyPro/uploads",
  properties: "PropertyPro/properties",
  attachments: "PropertyPro/attachments",
  brandingLogos: "PropertyPro/branding/logos",
  brandingFavicons: "PropertyPro/branding/favicons",
  tenantDocuments: "PropertyPro/tenant-documents",
  leaseDocuments: "PropertyPro/lease-documents",
} as const;

/**
 * Prefixes holding private/sensitive files that must NOT be surfaced in the
 * browsable media library (tenant legal documents). Lease documents stay
 * visible, as they were before — admins manage them from the media library.
 *
 * Both key schemes are listed: objects in the bucket are prefixed
 * `PropertyPro/`, while files a pre-3.1 install wrote to disk are keyed
 * `uploads/tenant-documents/...`. Missing the second one would surface every
 * legacy tenant identity/income document in the admin library.
 */
export const MEDIA_LIBRARY_EXCLUDED_PREFIXES = [
  `${STORAGE_FOLDERS.tenantDocuments}/`,
  "uploads/tenant-documents/",
];

/** True when a key is hidden from the browsable media library. */
export function isExcludedFromMediaLibrary(objectKey: string): boolean {
  return MEDIA_LIBRARY_EXCLUDED_PREFIXES.some((prefix) =>
    objectKey.startsWith(prefix)
  );
}

/**
 * Normalise a caller-supplied folder into something that can only ever land
 * inside our own prefix. Traversal segments, absolute paths and backslashes are
 * stripped; anything that does not already start with `PropertyPro/` is nested
 * under it, so a bad `folder` value cannot write into a sibling app's data.
 */
export function normalizeStorageFolder(folder?: string): string {
  const raw = (folder || STORAGE_FOLDERS.uploads).replaceAll("\\", "/");
  const segments = raw
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..");

  const cleaned = segments.join("/");
  if (!cleaned) return STORAGE_FOLDERS.uploads;

  return cleaned.startsWith(STORAGE_ROOT_PREFIX)
    ? cleaned
    : `${STORAGE_ROOT_PREFIX}${cleaned}`;
}

/** File extension from a name, lowercased, without the dot. */
export function extensionOf(filename: string, fallback = "bin"): string {
  const ext = filename.split(".").pop();
  if (!ext || ext === filename) return fallback;
  return ext.toLowerCase().replace(/[^a-z0-9]/g, "") || fallback;
}

/**
 * Build the object key for a new upload:
 * `PropertyPro/<folder>/<timestamp>_<random>.<ext>`.
 *
 * The generated name (rather than the user's) is what goes in the bucket, so
 * two people uploading `photo.jpg` never collide and no user-controlled string
 * reaches the storage path.
 */
export function generateStorageKey(
  originalFilename: string,
  folder?: string
): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 8);
  const extension = extensionOf(originalFilename);
  return `${normalizeStorageFolder(folder)}/${timestamp}_${random}.${extension}`;
}

/**
 * Key for a branding asset. Named rather than randomised so the logo/favicon
 * history in a bucket stays readable, with a timestamp for cache-busting.
 */
export function generateBrandingKey(
  type: "logo" | "favicon",
  extension: string,
  variant?: "light" | "dark"
): string {
  const folder =
    type === "logo"
      ? STORAGE_FOLDERS.brandingLogos
      : STORAGE_FOLDERS.brandingFavicons;
  const variantSuffix = variant ? `_${variant}` : "";
  return `${folder}/${type}${variantSuffix}_${Date.now()}.${extension}`;
}
