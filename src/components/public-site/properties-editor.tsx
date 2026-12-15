"use client";

/**
 * PropertyPro - Public site: properties pages editor
 *
 * Two page keys in one screen, because nobody thinks of /properties and
 * /properties/[id] as separate products: the browse grid and the page a card
 * opens are "the properties pages". They stay clearly separated below — a
 * divider, their own heading, their own live/off badge — since they are gated
 * by different switches, and an admin rewriting the detail headings while that
 * page is off deserves to be told before they publish into the void.
 *
 * The draft owns exactly `properties` and `propertyDetail`, so the PUT carries
 * only those two sections and a colleague editing the FAQ in another tab is
 * never rolled back by a save from here.
 */

import Link from "next/link";
import { Building2, ExternalLink, Globe, Home, SearchX } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  formatPublicSiteCount,
  isPublicPageEnabled,
  type SeoContent,
} from "@/lib/public-site/content";
import {
  EditorPage,
  EditorSection,
  ImageField,
  TextAreaField,
  TextField,
} from "@/components/public-site/editor-shell";
import { usePublicSiteDraft } from "@/components/public-site/use-public-site-config";

export function PropertiesEditor() {
  const {
    config,
    draft,
    patchSection,
    dirty,
    loading,
    saving,
    error,
    save,
    discard,
  } = usePublicSiteDraft(["properties", "propertyDetail"]);

  const properties = draft?.properties;
  const propertyDetail = draft?.propertyDetail;

  return (
    <EditorPage
      title="Properties pages"
      description="The public browse page at /properties and the individual property pages a card opens. Anything left untouched keeps rendering the copy the app shipped with."
      loading={loading || !properties || !propertyDetail}
      saving={saving}
      dirty={dirty}
      error={error}
      onSave={() => void save()}
      onDiscard={discard}
      headerActions={
        <Button type="button" variant="outline" size="sm" asChild>
          <a href="/properties" target="_blank" rel="noreferrer">
            View live page
            <ExternalLink className="ml-2 h-4 w-4" />
          </a>
        </Button>
      }
    >
      {properties && propertyDetail && (
        <>
          <PageStateNote
            message="The browse page is currently switched off."
            enabled={config ? isPublicPageEnabled(config, "properties") : true}
          />

          <EditorSection
            title="Browse page"
            description="The heading block above the filters and the results grid."
            icon={Building2}
          >
            <TextField
              label="Heading"
              value={properties.heading}
              onChange={(heading) => patchSection("properties", { heading })}
              help="The page title, top left above the filter bar."
            />
            <TextField
              label="Results line"
              value={properties.subheading}
              onChange={(subheading) =>
                patchSection("properties", { subheading })
              }
              help={
                <>
                  The sentence under the heading. <code>{"{count}"}</code>{" "}
                  becomes the number of matching homes, and{" "}
                  <code>{"{home|homes}"}</code> picks the first word when that
                  count is 1 — so the whole line, plural included, stays yours
                  to rewrite.
                </>
              }
            />
            <SubheadingPreview template={properties.subheading} />
          </EditorSection>

          <EditorSection
            title="No results"
            description="What a visitor sees when their filters match nothing."
            icon={SearchX}
          >
            <TextField
              label="Empty state heading"
              value={properties.emptyHeading}
              onChange={(emptyHeading) =>
                patchSection("properties", { emptyHeading })
              }
              help="Shown in place of the grid when no home matches the filters."
            />
            <TextAreaField
              label="Empty state message"
              value={properties.emptyBody}
              onChange={(emptyBody) =>
                patchSection("properties", { emptyBody })
              }
              rows={2}
              help="The line under it, usually a nudge to widen the search. A 'Clear filters' button always follows."
            />
            <p className="rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
              The <span className="font-medium">Saved homes</span> view has its
              own empty message about the visitor&apos;s own shortlist, so it is
              not editable here — one of these two sentences would always be
              wrong for the other case.
            </p>
          </EditorSection>

          <SeoSection
            title="Browse page — search & sharing"
            description="What search engines list and what a pasted /properties link unfurls into on social apps and chat."
            value={properties.seo}
            onChange={(seo) => patchSection("properties", { seo })}
          />

          <Separator />

          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">
              Property &amp; unit detail pages
            </h2>
            <p className="max-w-3xl text-sm text-muted-foreground">
              A separate public page — and a separate switch on the overview —
              covering both an individual property and its unit pages. Almost
              everything on them comes from the property record itself; the
              fields below are the fixed furniture around it.
            </p>
          </div>

          <PageStateNote
            message="The property and unit detail pages are currently switched off."
            enabled={
              config ? isPublicPageEnabled(config, "propertyDetail") : true
            }
          />

          <EditorSection
            title="Detail page copy"
            description="Section titles and the booking card's button."
            icon={Home}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Units heading"
                value={propertyDetail.unitsHeading}
                onChange={(unitsHeading) =>
                  patchSection("propertyDetail", { unitsHeading })
                }
                help="Above the list of units on a multi-unit property."
              />
              <TextField
                label="Nearby heading"
                value={propertyDetail.nearbyHeading}
                onChange={(nearbyHeading) =>
                  patchSection("propertyDetail", { nearbyHeading })
                }
                help="Above the strip of other properties at the foot of the page."
              />
            </div>
            <TextField
              label="Booking card button"
              value={propertyDetail.ctaLabel}
              onChange={(ctaLabel) =>
                patchSection("propertyDetail", { ctaLabel })
              }
              className="sm:max-w-sm"
              help="The primary action on a property with something to sign."
            />
            <p className="rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
              Two button labels stay fixed on purpose: a fully let property
              shows <span className="font-medium">Ask about availability</span>{" "}
              pointing at the contact page, and a single unit&apos;s own page
              shows <span className="font-medium">Lease this unit</span>. Your
              wording above would send someone to sign a lease that isn&apos;t
              there.
            </p>
          </EditorSection>

          <SeoSection
            title="Detail pages — search & sharing"
            description="A fallback only. A property that resolves supplies its own title, description and photo, which beat any fixed copy — these are what a dead or mistyped property URL falls back to."
            value={propertyDetail.seo}
            onChange={(seo) => patchSection("propertyDetail", { seo })}
          />
        </>
      )}
    </EditorPage>
  );
}

/**
 * Editing copy for a page that is currently switched off is legitimate — you
 * write the page, then turn it on — but silently is how an admin ends up
 * reloading the public site wondering why nothing changed.
 */
function PageStateNote({
  message,
  enabled,
}: {
  message: string;
  enabled: boolean;
}) {
  if (enabled) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
      <Badge variant="outline" className="text-xs text-muted-foreground">
        Off
      </Badge>
      <span className="min-w-0 flex-1 text-muted-foreground">
        {message} Nothing you write here is public until it is switched back on
        — the edits are saved either way.
      </span>
      <Link
        href="/dashboard/public-site"
        className="text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Switches
      </Link>
    </div>
  );
}

/**
 * The tokens are the one thing here that can be typed wrong in a way the
 * editor cannot reject — a stray "{homes}" is a valid string that renders
 * literally on the live page. Showing both branches makes that obvious while
 * the sentence is still being written.
 */
function SubheadingPreview({ template }: { template: string }) {
  return (
    <div className="space-y-1 rounded-lg border bg-muted/30 px-4 py-3">
      <p className="text-xs font-medium text-muted-foreground">Preview</p>
      <p className="text-sm">1 result — {formatPublicSiteCount(template, 1)}</p>
      <p className="text-sm">
        24 results — {formatPublicSiteCount(template, 24)}
      </p>
    </div>
  );
}

/**
 * Both page keys carry the same five SEO fields, so the block is written once
 * and told which one it is editing. Kept local to this editor rather than
 * shared: the guidance text differs per page, and that is most of the value.
 */
function SeoSection({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description: string;
  value: SeoContent;
  onChange: (seo: SeoContent) => void;
}) {
  return (
    <EditorSection title={title} description={description} icon={Globe}>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Browser title"
          value={value.title}
          onChange={(next) => onChange({ ...value, title: next })}
          help="The tab title and the blue line in a search result."
        />
        <TextField
          label="Share title"
          value={value.ogTitle}
          onChange={(next) => onChange({ ...value, ogTitle: next })}
          help="The headline on the link card in Messages, Slack or WhatsApp."
        />
      </div>
      <TextAreaField
        label="Search description"
        value={value.description}
        onChange={(next) => onChange({ ...value, description: next })}
        rows={2}
        help="The grey paragraph under the title in search results. Around 160 characters is what gets shown."
      />
      <TextAreaField
        label="Share description"
        value={value.ogDescription}
        onChange={(next) => onChange({ ...value, ogDescription: next })}
        rows={2}
        help="The same idea on the link card. Usually a shorter version of the line above."
      />
      <ImageField
        label="Share image"
        value={value.ogImage}
        onChange={(next) => onChange({ ...value, ogImage: next })}
        placeholder="/landing/hero.jpg"
        help="The picture on the link card. A path inside /public or a full URL; wide (roughly 1200×630) crops best."
      />
    </EditorSection>
  );
}
