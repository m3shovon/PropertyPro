/**
 * PropertyPro - Legacy Local Disk Storage (read-only)
 *
 * Local disk is no longer a selectable storage backend — every install now
 * uses an S3-compatible provider (Cloudflare R2, AWS S3, DigitalOcean Spaces
 * or MinIO). This module remains so files written by an earlier install under
 * `public/uploads/` stay listable, downloadable and deletable instead of
 * turning into dead links. Nothing here writes new files.
 *
 * Server-side only — imports Node's fs. Import from API routes only.
 */

import { readFile, unlink, readdir, stat } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

const PUBLIC_DIR = path.join(process.cwd(), "public");
/** Root of legacy uploads, relative to `public/`. */
const UPLOADS_ROOT = "uploads";

export interface LocalListedObject {
  key: string;
  size: number;
  lastModified?: Date;
}

/**
 * Resolve a stored key to an absolute path inside `public/uploads/`, or null
 * when it escapes that directory. Both the prefix and the resolved path are
 * checked, so neither `../` nor a symlink-shaped key can reach outside.
 */
function resolveUploadPath(objectKey: string): string | null {
  const normalized = objectKey.replace(/^\/+/, "").replaceAll("\\", "/");
  if (!normalized.startsWith(`${UPLOADS_ROOT}/`) || normalized.includes("..")) {
    return null;
  }

  const absolute = path.resolve(PUBLIC_DIR, normalized);
  const uploadsRoot = path.resolve(PUBLIC_DIR, UPLOADS_ROOT);
  if (absolute !== uploadsRoot && !absolute.startsWith(uploadsRoot + path.sep)) {
    return null;
  }
  return absolute;
}

/** True when this key looks like a legacy local upload. */
export function isLegacyLocalKey(objectKey: string): boolean {
  return resolveUploadPath(objectKey) !== null;
}

/** Recursively list every file under `public/uploads/` (relative keys). */
export async function listLocalObjects(): Promise<LocalListedObject[]> {
  const root = path.join(PUBLIC_DIR, UPLOADS_ROOT);
  if (!existsSync(root)) return [];

  const out: LocalListedObject[] = [];
  async function walk(absDir: string) {
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        await walk(abs);
      } else if (entry.isFile()) {
        const st = await stat(abs);
        const key = path.relative(PUBLIC_DIR, abs).split(path.sep).join("/");
        out.push({ key, size: st.size, lastModified: st.mtime });
      }
    }
  }
  await walk(root);
  return out;
}

/** Read a legacy local file. Throws when the key escapes `public/uploads/`. */
export async function readLocalFile(objectKey: string): Promise<Buffer> {
  const absolute = resolveUploadPath(objectKey);
  if (!absolute) throw new Error("Invalid local file path");
  return readFile(absolute);
}

/** Delete a legacy local file. Only files inside `uploads/` may be removed. */
export async function deleteLocalFile(objectKey: string): Promise<boolean> {
  try {
    const absolute = resolveUploadPath(objectKey);
    if (!absolute) return false;
    if (!existsSync(absolute)) return false;
    await unlink(absolute);
    return true;
  } catch {
    return false;
  }
}
