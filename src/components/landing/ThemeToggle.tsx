"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

/**
 * Light/dark switch for the marketing header.
 *
 * Same mechanism the dashboard uses (next-themes writing `class` on <html>),
 * so a visitor's choice here is the one that greets them once they sign in.
 * Styled as a pill to sit next to the header's other rounded controls rather
 * than borrowing the dashboard's square outline button.
 */
export function MarketingThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  // The server has no way to know the stored theme, so the icon can only be
  // decided on the client — render the frame first, the glyph after mount.
  useEffect(() => setMounted(true), []);

  const isDark = resolvedTheme === "dark";
  // The label has to be gated on `mounted` for exactly the same reason as the
  // glyph: the server always renders the light-mode wording, so announcing the
  // resolved theme before hydration tore the tree for every dark-mode visitor.
  const label = !mounted
    ? "Toggle colour theme"
    : isDark
      ? "Switch to light mode"
      : "Switch to dark mode";

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full border border-mk-line-strong bg-mk-surface text-mk-body transition-colors hover:bg-mk-surface-2",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand",
        className,
      )}
    >
      {mounted ? (
        isDark ? (
          <Sun className="size-[18px]" />
        ) : (
          <Moon className="size-[18px]" />
        )
      ) : (
        <span className="size-[18px]" />
      )}
    </button>
  );
}
