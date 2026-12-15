"use client";

import { useState } from "react";
import { User } from "lucide-react";

/**
 * The signed-in visitor's face in the marketing header, filling whichever
 * circle the header draws around it.
 *
 * A plain `<img>`, not `next/image`: avatars are uploaded to the configured
 * object store, so their host is whatever the installer pointed the app at and
 * cannot be enumerated in `remotePatterns` ahead of time. The optimiser would
 * refuse the URL outright.
 *
 * Client-side only for `onError` — the markup itself is still server-rendered,
 * so the photo is in the first paint rather than swapping in after hydration.
 * A stored URL that has since 404'd (bucket rotated, object pruned) would
 * otherwise leave the browser's broken-image glyph inside the circle, so a
 * failed load falls back to the same icon an account with no photo gets.
 */
export function HeaderAvatar({ src, alt }: { src?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return <User className="size-[18px]" aria-hidden />;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt ?? ""}
      className="size-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}
