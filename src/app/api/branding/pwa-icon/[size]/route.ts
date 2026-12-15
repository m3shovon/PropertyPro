import { readFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import {
  DEFAULT_PUBLIC_BRANDING,
  getPublicBranding,
} from "@/lib/utils/public-branding";
import { PWA_ICON_SIZES } from "@/lib/utils/branding-icons";
import { isStoredFileUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const ALLOWED_ICON_SIZES = new Set<number>(PWA_ICON_SIZES);

/**
 * Only fetch the favicon from this deployment's own object store — this runs
 * server-side, so anything else would make the route an SSRF gadget.
 *
 * Resolved against the configured backend rather than the R2 environment
 * variables: storage is chosen at runtime, so an install on S3, Spaces or
 * MinIO would otherwise fall back to the stock icon. (The previous version
 * also `return`ed on the env branch, skipping its own suffix fallback
 * whenever R2_PUBLIC_URL happened to be set.)
 */
async function isAllowedRemoteUrl(url: URL): Promise<boolean> {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return isStoredFileUrl(url.toString());
}

async function readPublicAsset(assetUrl: string): Promise<Buffer> {
  const publicDir = path.resolve(process.cwd(), "public");
  const pathname = new URL(assetUrl, "https://propertypro.local").pathname;
  const relativePath = decodeURIComponent(pathname).replace(/^\/+/, "");
  const assetPath = path.resolve(publicDir, relativePath);

  if (!assetPath.startsWith(`${publicDir}${path.sep}`)) {
    throw new Error("Invalid public asset path");
  }

  return readFile(assetPath);
}

async function loadFaviconBuffer(faviconUrl: string): Promise<Buffer> {
  if (!faviconUrl || faviconUrl.startsWith("/")) {
    return readPublicAsset(faviconUrl || DEFAULT_PUBLIC_BRANDING.favicon);
  }

  const url = new URL(faviconUrl);
  if (!(await isAllowedRemoteUrl(url))) {
    throw new Error("Unsupported favicon host");
  }

  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to fetch favicon: ${response.status}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

async function renderPngIcon(size: number, faviconUrl: string): Promise<Buffer> {
  const buffer = await loadFaviconBuffer(faviconUrl);

  return sharp(buffer)
    .resize(size, size, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ size: string }> }
) {
  const { size: rawSize } = await params;
  const size = Number(rawSize);

  if (!Number.isInteger(size) || !ALLOWED_ICON_SIZES.has(size)) {
    return new Response("Unsupported icon size", { status: 400 });
  }

  const branding = await getPublicBranding();

  try {
    const icon = await renderPngIcon(size, branding.favicon);

    return new Response(new Uint8Array(icon), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("PWA branding icon error:", error);

    if (branding.favicon !== DEFAULT_PUBLIC_BRANDING.favicon) {
      try {
        const fallbackIcon = await renderPngIcon(
          size,
          DEFAULT_PUBLIC_BRANDING.favicon
        );

        return new Response(new Uint8Array(fallbackIcon), {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=60",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (fallbackError) {
        console.error("Default PWA icon fallback error:", fallbackError);
      }
    }

    return new Response("Unable to render icon", { status: 500 });
  }
}
