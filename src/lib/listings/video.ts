/**
 * PropertyPro - Listing video tours (shared, dependency-free)
 *
 * A property or unit carries one optional `videoUrl`. Owners paste whatever
 * link they already have — a YouTube watch page, a Vimeo page, or a direct
 * file they uploaded somewhere — and this module is the single place that
 * decides what such a link actually *is*, so the admin form, the public detail
 * pages and the API all agree on which links work.
 *
 * Lives beside `types.ts` (no mongoose, no React) because the validation
 * schema, the server pages and the browser modal all need it.
 */

export type VideoKind = "youtube" | "vimeo" | "file";

export interface ParsedVideo {
  kind: VideoKind;
  /**
   * What the modal loads: an embed URL for the two hosts, or the file URL
   * itself for a direct upload. Never the raw input — an owner's watch-page
   * link refuses to load in an iframe.
   */
  src: string;
  /** The link as given, for an "open in new tab" escape hatch. */
  href: string;
}

/** Extensions a browser `<video>` element can actually play. */
const FILE_EXTENSIONS = ["mp4", "webm", "ogg", "ogv", "m4v", "mov"];

/**
 * YouTube ids are 11 chars of the URL-safe base64 alphabet. Matching the shape
 * rather than accepting anything after the slash keeps a mistyped link out of
 * an iframe that would render a YouTube error page.
 */
const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{6,12}$/;

function youtubeId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "");
  const segments = url.pathname.split("/").filter(Boolean);

  // youtu.be/<id>
  if (host === "youtu.be") {
    return YOUTUBE_ID.test(segments[0] ?? "") ? segments[0] : null;
  }

  if (host !== "youtube.com" && host !== "m.youtube.com" && host !== "youtube-nocookie.com") {
    return null;
  }

  // youtube.com/watch?v=<id>
  const query = url.searchParams.get("v");
  if (query && YOUTUBE_ID.test(query)) return query;

  // youtube.com/{embed,shorts,live,v}/<id>
  if (["embed", "shorts", "live", "v"].includes(segments[0] ?? "")) {
    return YOUTUBE_ID.test(segments[1] ?? "") ? segments[1] : null;
  }

  return null;
}

function vimeoId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "");
  if (host !== "vimeo.com" && host !== "player.vimeo.com") return null;

  // vimeo.com/<id> and player.vimeo.com/video/<id>; an unlisted video adds a
  // privacy hash (vimeo.com/<id>/<hash>) that the player needs as `h`.
  const segments = url.pathname.split("/").filter(Boolean);
  const index = segments[0] === "video" ? 1 : 0;
  const id = segments[index];
  return id && VIMEO_ID.test(id) ? id : null;
}

/**
 * What kind of video is this link, and what should the player load?
 *
 * Returns null for anything unplayable — a blank field, a non-http scheme, a
 * page on a host we cannot embed, or a file the browser cannot decode. Every
 * caller treats null as "this listing has no video", which is what keeps the
 * Video Tour button off a listing whose link would only open a broken frame.
 */
export function parseVideoUrl(raw: string | null | undefined): ParsedVideo | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  // `javascript:` and `data:` reach an iframe's src as executable content, and
  // this string is admin-supplied but ends up in every visitor's browser.
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const youtube = youtubeId(url);
  if (youtube) {
    return {
      kind: "youtube",
      src: `https://www.youtube-nocookie.com/embed/${youtube}?rel=0`,
      href: trimmed,
    };
  }

  const vimeo = vimeoId(url);
  if (vimeo) {
    const hash = url.searchParams.get("h") ?? url.pathname.split("/").filter(Boolean)[1];
    const privacy = hash && /^[a-z0-9]{6,20}$/i.test(hash) ? `?h=${hash}` : "";
    return {
      kind: "vimeo",
      src: `https://player.vimeo.com/video/${vimeo}${privacy}`,
      href: trimmed,
    };
  }

  const extension = url.pathname.split(".").pop()?.toLowerCase() ?? "";
  if (FILE_EXTENSIONS.includes(extension)) {
    return { kind: "file", src: trimmed, href: trimmed };
  }

  return null;
}

/** Is this something the Video Tour button can open? */
export const isPlayableVideoUrl = (raw: string | null | undefined): boolean =>
  parseVideoUrl(raw) !== null;

/**
 * Help text shared by every video field in the admin, so the form's promise
 * and `parseVideoUrl`'s answer are written down once.
 */
export const VIDEO_URL_HINT =
  "YouTube, Vimeo, or a direct video file link (.mp4, .webm, .mov).";
