"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  FaqCategoryContent,
  FaqItemContent,
} from "@/lib/public-site/content";
import { fontInstrument } from "./fonts";

function FaqRow({
  id,
  item,
  open,
  onToggle,
}: {
  id: string;
  item: FaqItemContent;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      className={cn(
        "rounded-[18px] border bg-mk-surface p-6 transition-colors",
        open
          ? "border-mk-ink shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:shadow-none"
          : "border-mk-line",
      )}
    >
      <button
        type="button"
        id={`${id}-trigger`}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-4 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mk-brand"
      >
        <span className="text-[16px] font-semibold text-mk-ink">{item.q}</span>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-[14px] border transition-colors",
            open
              ? "border-mk-invert bg-mk-invert text-mk-invert-fg"
              : "border-mk-line-strong text-mk-ink",
          )}
        >
          {open ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
        </span>
      </button>
      {/* `invisible` is what keeps a collapsed answer out of the accessibility
          tree — a zero-height grid row still gets read aloud on its own. */}
      <div
        className={cn(
          "grid transition-all duration-300 ease-out",
          open ? "grid-rows-[1fr]" : "invisible grid-rows-[0fr]",
        )}
      >
        <div className="overflow-hidden">
          <p
            id={`${id}-panel`}
            role="region"
            aria-labelledby={`${id}-trigger`}
            className="pt-4 text-[15px] leading-[1.6] text-mk-muted"
          >
            {item.a}
          </p>
        </div>
      </div>
    </div>
  );
}

function CategoryLabel({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-4 py-4">
      <span className="text-[13px] font-bold uppercase tracking-[0.3px] text-mk-brand">
        {label}
      </span>
      <span className="h-px flex-1 bg-mk-line" />
    </div>
  );
}

/**
 * The FAQ band on the homepage. Every string arrives from the public-site
 * settings, so this renders whatever the admin left behind — including nothing
 * at all.
 */
export function FaqSection({
  heading,
  eyebrow,
  categories,
}: {
  heading: string;
  eyebrow: string;
  categories: FaqCategoryContent[];
}) {
  const [activeCategory, setActiveCategory] = useState("all");
  // The first answer opens on load so the accordion reads as an accordion
  // rather than a list of buttons. Derived rather than hard-coded: the old
  // literal "leasing-0" pointed at a category an admin can now delete.
  const [openIds, setOpenIds] = useState<Set<string>>(() => {
    const first = categories[0];
    return new Set(first?.items.length ? [`${first.id}-0`] : []);
  });

  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const visibleCategories = useMemo(() => {
    // "all" matches no id, and neither does a chip whose category was removed
    // since this tab was opened — both mean "show everything" rather than
    // "show an empty panel".
    const filtered = categories.filter((c) => c.id === activeCategory);
    return filtered.length > 0 ? filtered : categories;
  }, [categories, activeCategory]);

  /**
   * Derived, never hand-written. The filter chips used to be a second literal
   * list, which is how "Maintenance & pets" on a chip came to sit above a
   * "Maintenance & Pets" heading.
   */
  const chips = useMemo(
    () => [
      { id: "all", label: "All" },
      ...categories.map(({ id, label }) => ({ id, label })),
    ],
    [categories],
  );

  // Hooks first, then the bail-out: with no categories the section would be a
  // heading, an "All" chip and a stretch of empty page. The `#faq` anchor in
  // the nav goes nowhere in that case, which is the admin's call to make.
  if (categories.length === 0) return null;

  const single = visibleCategories.length <= 1;
  const mid = Math.ceil(visibleCategories.length / 2);
  const columns = single
    ? [visibleCategories]
    : [visibleCategories.slice(0, mid), visibleCategories.slice(mid)];

  const renderCategory = (category: (typeof visibleCategories)[number]) => (
    <Fragment key={category.id}>
      <CategoryLabel label={category.label} />
      {category.items.map((item, i) => {
        // Stable id from the item's position, so open state survives
        // category-filter changes.
        const id = `${category.id}-${i}`;
        return (
          <FaqRow
            key={id}
            id={id}
            item={item}
            open={openIds.has(id)}
            onToggle={() => toggle(id)}
          />
        );
      })}
    </Fragment>
  );

  return (
    <section
      id="faq"
      className="flex w-full scroll-mt-24 flex-col items-center gap-7 px-6 py-14 md:px-12 lg:px-20 lg:py-16"
    >
      {/* Header */}
      <div className="flex max-w-[640px] flex-col items-center gap-4 text-center">
        <h2
          className={cn(
            fontInstrument,
            "text-[32px] font-bold leading-[1.15] tracking-[-0.4px] text-mk-ink",
          )}
        >
          {heading}
        </h2>
        <p className="max-w-[560px] text-[17px] leading-[1.6] text-mk-muted">
          {eyebrow}
        </p>
      </div>

      {/* Category chips */}
      <div className="flex flex-wrap justify-center gap-2.5">
        {chips.map((chip) => {
          const active = activeCategory === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveCategory(chip.id)}
              className={cn(
                "rounded-full border px-[18px] py-2.5 text-[14px] font-semibold transition-colors",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mk-brand",
                active
                  ? "border-mk-invert bg-mk-invert text-mk-invert-fg"
                  : "border-mk-line-strong bg-mk-surface text-mk-body hover:bg-mk-surface-2",
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* FAQ columns */}
      <div className="w-full max-w-[1060px] pt-4">
        {single ? (
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3">
            {visibleCategories.map(renderCategory)}
          </div>
        ) : (
          <div className="flex flex-col gap-x-12 gap-y-3 lg:flex-row lg:items-start">
            {columns.map((col, i) => (
              <div key={i} className="flex flex-1 flex-col gap-3">
                {col.map(renderCategory)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Still stuck link */}
      <p className="mt-2 text-center text-[16px] text-mk-muted">
        Still have a question?{" "}
        <Link
          href="/contact"
          className="rounded-sm font-semibold text-mk-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mk-brand"
        >
          Contact us
        </Link>
      </p>
    </section>
  );
}
