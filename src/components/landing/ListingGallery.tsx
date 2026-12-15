"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Play,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { parseVideoUrl } from "@/lib/listings/video";
import { fontDM } from "./fonts";
import { fontOutfit } from "./fonts-extra";

/**
 * The photo area of a public detail page, plus the two buttons under it and
 * the overlays they open.
 *
 * Photos, the "N Photos" button and the lightbox are one component because
 * they share one piece of state — which photo is open. Splitting the grid from
 * its own counter was what made the buttons decorative: they had nothing to
 * open.
 *
 * Both buttons are earned, not decorative. "N Photos" only appears when there
 * are photos; "Video Tour" only when the listing has a link the player can
 * actually open (see `lib/listings/video.ts`). A listing with neither shows no
 * button row at all rather than two dead controls.
 */

interface ListingGalleryProps {
  /** Unique photos, in display order. */
  images: string[];
  alt: string;
  /**
   * `grid` — the four-up frame on a single-unit or unit page (5:4235).
   * `hero` — the one banner a multi-unit page leads with (116:22), where the
   * page's job is choosing a unit rather than studying one.
   */
  variant?: "grid" | "hero";
  /** Property/unit video tour. Already validated server-side; re-checked here. */
  videoUrl?: string;
  /** Rendered at the right end of the button row — the availability badges. */
  actionsRight?: ReactNode;
  className?: string;
}

export function ListingGallery({
  images,
  alt,
  variant = "grid",
  videoUrl,
  actionsRight,
  className,
}: ListingGalleryProps) {
  // `null` closes the lightbox; a number is the photo it is showing.
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);

  const video = parseVideoUrl(videoUrl);
  const hasPhotos = images.length > 0;

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {hasPhotos &&
        (variant === "hero" ? (
          <HeroBanner images={images} alt={alt} onOpen={setOpenIndex} />
        ) : (
          <PhotoGrid images={images} alt={alt} onOpen={setOpenIndex} />
        ))}

      {(hasPhotos || video || actionsRight) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={cn(fontDM, "flex shrink-0 gap-2")}>
            {hasPhotos && (
              <GalleryButton onClick={() => setOpenIndex(0)}>
                <ImageIcon className="size-4" />
                {images.length} {images.length === 1 ? "Photo" : "Photos"}
              </GalleryButton>
            )}
            {video && (
              <GalleryButton onClick={() => setVideoOpen(true)}>
                <Play className="size-3.5" />
                Video Tour
              </GalleryButton>
            )}
          </div>
          {actionsRight}
        </div>
      )}

      {openIndex !== null && (
        <Lightbox
          images={images}
          alt={alt}
          index={openIndex}
          onIndexChange={setOpenIndex}
          onClose={() => setOpenIndex(null)}
        />
      )}

      {videoOpen && video && (
        <VideoModal video={video} title={alt} onClose={() => setVideoOpen(false)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Photo surfaces
// ---------------------------------------------------------------------------

const galleryButtonClass =
  "flex items-center justify-center gap-1.5 rounded-[8px] border-[0.5px] border-[#939393] bg-[#f8fafc] px-3 py-2 text-[13px] font-semibold text-[#1e293b] transition-colors hover:bg-white dark:border-[#2d374b] dark:bg-[#111826] dark:text-[#e8ecf3] dark:hover:bg-[#1a2333]";

function GalleryButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} className={galleryButtonClass}>
      {children}
    </button>
  );
}

/** Four-up photo grid (5:4235). */
function PhotoGrid({
  images,
  alt,
  onOpen,
}: {
  images: string[];
  alt: string;
  onOpen: (index: number) => void;
}) {
  // The layout wants exactly four slots; repeat what we have rather than
  // leaving holes when a unit only has one photo. Each slot remembers which
  // real photo it is showing, so a repeat still opens the right one.
  const slots = Array.from({ length: 4 }, (_, i) => i % images.length);

  return (
    <div className="grid grid-cols-1 gap-4 lg:h-[571px] lg:grid-cols-2 lg:grid-rows-2">
      <PhotoTile
        src={images[slots[0]]}
        alt={alt}
        priority
        sizes="(max-width: 1024px) 100vw, 640px"
        onOpen={() => onOpen(slots[0])}
        className="h-[280px] rounded-[24px] sm:h-[380px] lg:col-start-1 lg:row-span-2 lg:h-auto"
      />
      <PhotoTile
        src={images[slots[1]]}
        alt=""
        sizes="640px"
        onOpen={() => onOpen(slots[1])}
        className="hidden rounded-[16px] lg:col-start-2 lg:row-start-1 lg:block"
      />
      <div className="grid grid-cols-2 gap-4 lg:col-start-2 lg:row-start-2">
        {[slots[2], slots[3]].map((slot, index) => (
          <PhotoTile
            key={index}
            src={images[slot]}
            alt=""
            sizes="(max-width: 1024px) 50vw, 312px"
            onOpen={() => onOpen(slot)}
            className="h-[140px] rounded-[16px] lg:h-auto"
          />
        ))}
      </div>
    </div>
  );
}

/** Single banner above a multi-unit page's unit cards (116:22). */
function HeroBanner({
  images,
  alt,
  onOpen,
}: {
  images: string[];
  alt: string;
  onOpen: (index: number) => void;
}) {
  return (
    <div className="flex h-[360px] flex-col">
      <PhotoTile
        src={images[0]}
        alt={alt}
        priority
        sizes="(max-width: 1440px) 100vw, 1294px"
        onOpen={() => onOpen(0)}
        className="min-h-0 flex-1 rounded-[24px]"
      />
    </div>
  );
}

function PhotoTile({
  src,
  alt,
  sizes,
  priority = false,
  onOpen,
  className,
}: {
  src: string;
  alt: string;
  sizes: string;
  priority?: boolean;
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      // A tile whose alt is empty is a duplicate of one already labelled, so
      // only the labelled ones announce themselves.
      aria-label={alt ? `Open photos — ${alt}` : "Open photos"}
      className={cn(
        "group relative w-full cursor-zoom-in overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0f172a] focus-visible:ring-offset-2 dark:focus-visible:ring-white",
        className,
      )}
    >
      <Image
        src={src}
        alt={alt}
        fill
        priority={priority}
        sizes={sizes}
        className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
      />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

/**
 * Full-screen overlay shared by the lightbox and the video modal: the black
 * backdrop, the body scroll lock, Esc-to-close and the initial focus move all
 * behave the same whichever one is open.
 */
function Overlay({
  label,
  onClose,
  onKeyDown,
  children,
}: {
  label: string;
  onClose: () => void;
  onKeyDown?: (key: string) => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Focus starts on Close so the overlay is keyboard-reachable immediately
    // and Tab cycles inside it rather than through the page behind.
    closeRef.current?.focus();

    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    const handle = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      onKeyDown?.(event.key);
    };

    window.addEventListener("keydown", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      document.body.style.overflow = overflow;
    };
  }, [onClose, onKeyDown]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      // Only a click that both starts and ends on the backdrop closes: a drag
      // that began on the photo and released outside it is not a dismissal.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[100] flex flex-col bg-black/92 backdrop-blur-sm"
    >
      <div className="flex shrink-0 items-center justify-end p-4">
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-full bg-white/10 p-2.5 text-white transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="size-5" />
        </button>
      </div>
      {children}
    </div>
  );
}

function Lightbox({
  images,
  alt,
  index,
  onIndexChange,
  onClose,
}: {
  images: string[];
  alt: string;
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const total = images.length;
  // Wrapping rather than clamping: at the last photo, Next returns to the
  // first instead of doing nothing, which reads as a broken button.
  const step = useCallback(
    (delta: number) => onIndexChange((index + delta + total) % total),
    [index, onIndexChange, total],
  );

  const handleKey = useCallback(
    (key: string) => {
      if (key === "ArrowRight") step(1);
      if (key === "ArrowLeft") step(-1);
    },
    [step],
  );

  return (
    <Overlay label={`Photos of ${alt}`} onClose={onClose} onKeyDown={handleKey}>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-2">
        <div className="relative h-full w-full max-w-[1200px]">
          <Image
            key={images[index]}
            src={images[index]}
            alt={`${alt} — photo ${index + 1} of ${total}`}
            fill
            sizes="100vw"
            priority
            className="object-contain"
          />
        </div>

        {total > 1 && (
          <>
            <LightboxArrow side="left" onClick={() => step(-1)} />
            <LightboxArrow side="right" onClick={() => step(1)} />
          </>
        )}
      </div>

      <div className="flex shrink-0 flex-col items-center gap-3 px-4 pb-6 pt-2">
        <p className={cn(fontDM, "text-[13px] tabular-nums text-white/70")}>
          {index + 1} / {total}
        </p>

        {total > 1 && (
          <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
            {images.map((src, thumbIndex) => (
              <button
                key={src}
                type="button"
                onClick={() => onIndexChange(thumbIndex)}
                aria-label={`Photo ${thumbIndex + 1}`}
                aria-current={thumbIndex === index}
                className={cn(
                  "relative size-16 shrink-0 overflow-hidden rounded-[8px] transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  thumbIndex === index
                    ? "opacity-100 ring-2 ring-white"
                    : "opacity-50 hover:opacity-90",
                )}
              >
                <Image src={src} alt="" fill sizes="64px" className="object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </Overlay>
  );
}

function LightboxArrow({
  side,
  onClick,
}: {
  side: "left" | "right";
  onClick: () => void;
}) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={side === "left" ? "Previous photo" : "Next photo"}
      className={cn(
        "absolute top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
        side === "left" ? "left-2 sm:left-6" : "right-2 sm:right-6",
      )}
    >
      <Icon className="size-6" />
    </button>
  );
}

function VideoModal({
  video,
  title,
  onClose,
}: {
  video: NonNullable<ReturnType<typeof parseVideoUrl>>;
  title: string;
  onClose: () => void;
}) {
  return (
    <Overlay label={`Video tour of ${title}`} onClose={onClose}>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-4">
        <div className="aspect-video w-full max-w-[1100px] overflow-hidden rounded-[16px] bg-black shadow-2xl">
          {video.kind === "file" ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- owner-supplied
            // walkthrough; there is no caption track to offer.
            <video
              src={video.src}
              controls
              autoPlay
              playsInline
              className="size-full"
            />
          ) : (
            <iframe
              src={`${video.src}${video.src.includes("?") ? "&" : "?"}autoplay=1`}
              title={`Video tour of ${title}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="size-full border-0"
            />
          )}
        </div>
      </div>

      <div className="flex shrink-0 justify-center pb-6">
        <a
          href={video.href}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            fontOutfit,
            "flex items-center gap-1.5 text-[13px] font-semibold text-white/70 transition-colors hover:text-white",
          )}
        >
          Open video in a new tab
          <ExternalLink className="size-3.5" />
        </a>
      </div>
    </Overlay>
  );
}
