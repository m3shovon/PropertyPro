"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { fontDM } from "./fonts";

/**
 * The marketing header's small-screen menu.
 *
 * Below `lg` the link list is hidden, which previously left a phone visitor
 * with no way to reach Properties, Contact or the FAQ from the header —
 * only the sign-in button. This restores those routes as a sheet.
 */
export function MobileNav({
  links,
  active,
}: {
  links: { label: string; href: string }[];
  active?: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Route changes must close the sheet; an in-page anchor (`/#faq`) scrolls
  // behind it otherwise and the panel stays over the destination.
  useEffect(() => setOpen(false), [pathname]);

  // A fixed overlay over a scrolling page reads as broken, so freeze the body
  // while it is up and hand scrolling back on close.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? "Close menu" : "Open menu"}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full border border-mk-line-strong bg-mk-surface text-mk-body transition-colors hover:bg-mk-surface-2 lg:hidden",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand",
        )}
      >
        {/* The sheet covers the header, so the trigger never needs a close
            glyph — the panel carries its own. */}
        <Menu className="size-[18px]" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
          />
          <div
            id="mobile-nav"
            className="absolute inset-x-3 top-3 flex flex-col gap-1 rounded-[24px] border border-mk-line bg-mk-surface p-3 shadow-[0_18px_50px_rgba(0,0,0,0.22)]"
          >
            <div className="flex items-center justify-between px-3 pb-2 pt-1">
              <span
                className={cn(
                  fontDM,
                  "text-[12px] font-bold uppercase tracking-[0.5px] text-mk-faint",
                )}
              >
                Menu
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                autoFocus
                className="flex size-9 items-center justify-center rounded-full border border-mk-line-strong text-mk-body transition-colors hover:bg-mk-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand"
              >
                <X className="size-[18px]" />
              </button>
            </div>
            {/* The header's own <nav> is hidden below lg, so this carries the
                navigation landmark on a phone. */}
            <nav aria-label="Main" className="flex flex-col gap-1">
              {links.map((link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  aria-current={active === link.label ? "page" : undefined}
                  className={cn(
                    fontDM,
                    "rounded-[16px] px-3 py-3.5 text-[17px] font-medium text-mk-ink transition-colors hover:bg-mk-surface-2",
                    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mk-brand",
                    active === link.label && "bg-mk-surface-2 font-semibold",
                  )}
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      )}
    </>
  );
}
