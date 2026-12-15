"use client";

/**
 * PropertyPro - Public site FAQ editor
 *
 * The FAQ band lives on the home page, so the draft this editor holds is the
 * whole `home` section even though it only ever writes `home.faq`. The save
 * posts `home.faq` alone: the hero / how-it-works copy the draft carries is a
 * load-time snapshot, and posting it back would replay it over a newer save
 * made from the home editor in another tab (arrays replace wholesale).
 *
 * Two things the public renderer does that this screen has to make visible:
 *   - The filter chips are DERIVED from the categories. There is no second
 *     list to keep in sync, which is why adding a category is all it takes to
 *     get a chip, and why deleting the last one hides the whole section.
 *   - A category's id is the chip's identity AND half of the key the accordion
 *     tracks open state with (`${id}-${index}`). Two categories sharing one id
 *     filter and expand as a single group. The resolver does de-duplicate on
 *     the way in, but silently, by appending -2 — so the clash is surfaced
 *     here with the same fix offered as a button, rather than being something
 *     the admin discovers from a field that changed itself after a save.
 */

import { useMemo } from "react";
import { CircleHelp, ExternalLink, ListTree, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  PUBLIC_SITE_LIMITS,
  type FaqCategoryContent,
  type FaqItemContent,
  type PublicSiteConfig,
} from "@/lib/public-site/content";
import {
  EditorPage,
  EditorSection,
  RepeaterField,
  TextAreaField,
  TextField,
} from "@/components/public-site/editor-shell";
import { usePublicSiteDraft } from "@/components/public-site/use-public-site-config";

type FaqContent = PublicSiteConfig["home"]["faq"];

/**
 * The resolver's slug rule, repeated because it is private to content.ts.
 * The editor has to show the id the site will actually use: an admin who types
 * "Maintenance & Pets" and is shown that back verbatim would never guess the
 * chips and the accordion key off "maintenance-pets".
 */
function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "category"
  );
}

/**
 * The id each row will end up with, in order. A blank id follows the label —
 * the same fallback resolvePublicSiteConfig() applies — and a row with no
 * label at all resolves to null because the resolver drops it before it ever
 * gets an id.
 */
function effectiveIds(categories: FaqCategoryContent[]): (string | null)[] {
  return categories.map((category) =>
    category.label.trim()
      ? slugify(category.id.trim() || category.label)
      : null,
  );
}

/**
 * The first free variant of `base`, ignoring the row asking for it. Same -2,
 * -3 suffixing the resolver would apply on the server — done here so the
 * rename is a choice the admin made and can see, rather than something they
 * discover after a save.
 */
function nextFreeId(
  base: string,
  ids: (string | null)[],
  selfIndex: number,
): string {
  const taken = new Set(
    ids.filter((id, index): id is string => !!id && index !== selfIndex),
  );
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate)) candidate = `${base}-${suffix++}`;
  return candidate;
}

export function FaqEditor() {
  const { draft, setSection, dirty, loading, saving, error, save, discard } =
    usePublicSiteDraft(["home"], (current) => ({
      home: { faq: current.home.faq },
    }));

  const faq = draft?.home.faq ?? null;

  // Merges into `home.faq` rather than replacing `home`, so the sibling hero /
  // listings / features copy the draft is carrying survives untouched.
  const setFaq = (patch: Partial<FaqContent>) =>
    setSection("home", (home) => ({ ...home, faq: { ...home.faq, ...patch } }));

  const categories = useMemo(() => faq?.categories ?? [], [faq]);
  const ids = useMemo(() => effectiveIds(categories), [categories]);

  const duplicateIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of ids) {
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return new Set(
      Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([id]) => id),
    );
  }, [ids]);

  return (
    <EditorPage
      title="FAQ"
      description="The questions band near the bottom of the home page. The filter chips above it are built from the categories below, so a category is both a chip and a heading — there is no separate list to keep in step."
      loading={loading || !faq}
      saving={saving}
      dirty={dirty}
      error={error}
      onSave={() => void save()}
      onDiscard={discard}
      headerActions={
        <Button variant="outline" size="sm" asChild>
          <a href="/#faq" target="_blank" rel="noreferrer">
            View FAQ
            <ExternalLink className="ml-1.5 h-4 w-4" />
          </a>
        </Button>
      }
    >
      {faq && (
        <>
          <EditorSection
            title="Section header"
            description="The centred heading and the line under it, directly above the filter chips."
            icon={CircleHelp}
          >
            <TextField
              label="Heading"
              value={faq.heading}
              onChange={(heading) => setFaq({ heading })}
              help="The large heading for the whole band. The header nav's FAQ link scrolls here."
            />
            <TextAreaField
              label="Intro line"
              value={faq.eyebrow}
              onChange={(eyebrow) => setFaq({ eyebrow })}
              rows={2}
              help="One sentence under the heading, before the chips. Keep it short — it is centred and capped at about 560px wide."
            />
          </EditorSection>

          <EditorSection
            title="Categories"
            description="Each category becomes a filter chip and a labelled group of questions. With no categories at all the entire FAQ band is hidden from the home page — including the anchor the header's FAQ link points at."
            icon={ListTree}
          >
            <RepeaterField<FaqCategoryContent>
              items={categories}
              onChange={(next) => setFaq({ categories: next })}
              createItem={() => ({ id: "", label: "", items: [] })}
              max={PUBLIC_SITE_LIMITS.faqCategories}
              singular="Category"
              addLabel="Add category"
              emptyMessage="No categories yet. The FAQ section will not render on the home page until you add one."
              description="A category with no label is dropped when you save."
              itemTitle={(category, index) =>
                category.label || `Category ${index + 1}`
              }
              renderItem={({ item, index, replace, disabled }) => {
                const id = ids[index] ?? "";
                const duplicate = !!id && duplicateIds.has(id);
                return (
                  <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <TextField
                        label="Label"
                        value={item.label}
                        onChange={(label) => replace({ ...item, label })}
                        help="Shown on the filter chip and as the small heading above this group's questions."
                      />
                      <TextField
                        label="Id"
                        value={item.id}
                        onChange={(next) => replace({ ...item, id: next })}
                        placeholder={item.label ? slugify(item.label) : "leasing"}
                        help={
                          <>
                            Lower-case slug the chip filters by. Leave it blank
                            to follow the label.
                            {id && (
                              <>
                                {" "}
                                Saved as{" "}
                                <code className="rounded bg-muted px-1 py-0.5">
                                  {id}
                                </code>
                                .
                              </>
                            )}
                          </>
                        }
                      />
                    </div>

                    {duplicate && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center gap-2 text-xs text-destructive"
                      >
                        <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 flex-1">
                          Another category already uses this id, so both chips
                          filter to the same group. Saving as-is lets the server
                          rename one of them for you.
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            replace({
                              ...item,
                              id: nextFreeId(id, ids, index),
                            })
                          }
                        >
                          Make unique
                        </Button>
                      </div>
                    )}

                    {!item.label.trim() && (
                      <p className="text-xs text-amber-600 dark:text-amber-500">
                        A category with no label cannot render a chip, so this
                        one and its questions are dropped when you save.
                      </p>
                    )}

                    {/* Nested through `replace` rather than `update`: the row
                        carries its own array, and a shallow merge of a partial
                        row is exactly the case update() cannot express. */}
                    <RepeaterField<FaqItemContent>
                      label="Questions"
                      description="Shown in order under this category's heading. The very first question of the first category opens by default on the live page. A question left blank is dropped when you save."
                      items={item.items}
                      onChange={(items) => replace({ ...item, items })}
                      createItem={() => ({ q: "", a: "" })}
                      max={PUBLIC_SITE_LIMITS.faqItemsPerCategory}
                      singular="Question"
                      addLabel="Add question"
                      emptyMessage="No questions in this category yet."
                      itemTitle={(entry, entryIndex) =>
                        entry.q || `Question ${entryIndex + 1}`
                      }
                      renderItem={({ item: entry, update }) => (
                        <div className="space-y-3">
                          <TextField
                            label="Question"
                            value={entry.q}
                            onChange={(q) => update({ q })}
                            help="The row a visitor taps to expand."
                          />
                          <TextAreaField
                            label="Answer"
                            value={entry.a}
                            onChange={(a) => update({ a })}
                            rows={4}
                            help="Plain text — the answer renders as a single paragraph, so line breaks are not preserved."
                          />
                        </div>
                      )}
                    />
                  </div>
                );
              }}
            />
          </EditorSection>
        </>
      )}
    </EditorPage>
  );
}
