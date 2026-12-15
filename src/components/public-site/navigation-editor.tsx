"use client";

/**
 * PropertyPro - Public site brand & navigation editor
 *
 * Everything in the chrome that wraps all four public pages: the mark, the
 * header, and the footer. It owns three top-level sections at once because
 * they are one visual system — renaming the brand while the footer still says
 * something else is a state nobody wants to be able to save halfway into.
 *
 * The one link list is worth knowing about while editing: `nav.links` is
 * rendered THREE times by site-chrome — the centred header nav, the phone menu
 * sheet, and the footer's Navigation column. There is no separate footer link
 * list to fall out of step, and emptying it removes the menu button and the
 * footer column along with the header row.
 */

import { useMemo } from "react";
import { ExternalLink, Link2, PanelTop, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  formatCopyright,
  PUBLIC_SITE_LIMITS,
  type LinkContent,
  type PublicSiteConfig,
} from "@/lib/public-site/content";
import {
  EditorPage,
  EditorSection,
  IconField,
  ImageField,
  RepeaterField,
  TextAreaField,
  TextField,
} from "@/components/public-site/editor-shell";
import { usePublicSiteDraft } from "@/components/public-site/use-public-site-config";

type SocialLinkContent = PublicSiteConfig["footer"]["socialLinks"][number];

export function NavigationEditor() {
  const {
    draft,
    patchSection,
    dirty,
    loading,
    saving,
    error,
    save,
    discard,
  } = usePublicSiteDraft(["brand", "nav", "footer"]);

  // The year the preview renders with. Memoised so a re-render at midnight on
  // 31 December cannot make the preview disagree with itself mid-session; the
  // live footer computes its own year per request either way.
  const year = useMemo(() => new Date().getFullYear(), []);

  const brand = draft?.brand ?? null;
  const nav = draft?.nav ?? null;
  const footer = draft?.footer ?? null;

  return (
    <EditorPage
      title="Brand & navigation"
      description="The header, the footer and the mark they share. These render on every public page, so a change here shows up on the home, properties, property detail and contact pages at once."
      loading={loading || !brand || !nav || !footer}
      saving={saving}
      dirty={dirty}
      error={error}
      onSave={() => void save()}
      onDiscard={discard}
      headerActions={
        <Button variant="outline" size="sm" asChild>
          <a href="/" target="_blank" rel="noreferrer">
            View site
            <ExternalLink className="ml-1.5 h-4 w-4" />
          </a>
        </Button>
      }
    >
      {brand && nav && footer && (
        <>
          <EditorSection
            title="Brand"
            description="The logo and name pair, shown top-left in the header and again at the top of the footer."
            icon={Sparkles}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Wordmark"
                value={brand.wordmark}
                onChange={(wordmark) => patchSection("brand", { wordmark })}
                help="The name beside the logo. It also names the header's home link for screen readers, and is hidden below 640px where the mark stands alone."
              />
              <ImageField
                label="Logo"
                value={brand.logo}
                onChange={(logo) => patchSection("brand", { logo })}
                placeholder="/landing/logo.svg"
                help="Path to a file in /public. Drawn at 37×38, so an SVG or a square PNG at 2× reads cleanly on both the light header and the blue footer."
              />
            </div>
            <TextAreaField
              label="Tagline"
              value={brand.tagline}
              onChange={(tagline) => patchSection("brand", { tagline })}
              rows={2}
              help="A one-line description of the site. Not rendered on any public page today — the footer has its own tagline below — so treat this as the brand's summary rather than visible copy."
            />
          </EditorSection>

          <EditorSection
            title="Header"
            description="The bar pinned to the top of every public page: links in the middle, theme toggle and sign-in button on the right."
            icon={PanelTop}
          >
            <RepeaterField<LinkContent>
              label="Navigation links"
              description="One list, three places: the centred header row (from 1024px up), the phone menu sheet, and the footer's Navigation column. Empty the list and the menu button and that footer column both disappear. A link missing either field is dropped when you save."
              items={nav.links}
              onChange={(links) => patchSection("nav", { links })}
              createItem={() => ({ label: "", href: "" })}
              max={PUBLIC_SITE_LIMITS.navLinks}
              singular="Link"
              addLabel="Add link"
              emptyMessage="No navigation links. The header shows only the sign-in button."
              itemTitle={(link, index) => link.label || `Link ${index + 1}`}
              renderItem={({ item, update }) => (
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Label"
                    value={item.label}
                    onChange={(label) => update({ label })}
                    help="Keep it to one word or two — the header row does not wrap."
                  />
                  <TextField
                    label="Address"
                    value={item.href}
                    onChange={(href) => update({ href })}
                    placeholder="/properties"
                    help="A path inside the app such as /properties, or an anchor on the home page such as /#faq."
                  />
                </div>
              )}
            />

            <Separator />

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Sign-in button"
                value={nav.signInLabel}
                onChange={(signInLabel) =>
                  patchSection("nav", { signInLabel })
                }
                help="The dark pill at the right of the header, from 640px up. It always links to /auth/signin."
              />
              <TextField
                label="Sign-in button (phone)"
                value={nav.signInLabelShort}
                onChange={(signInLabelShort) =>
                  patchSection("nav", { signInLabelShort })
                }
                help="The same button below 640px, where the full call to action wraps onto a second line."
              />
              <TextField
                label="Signed-in button"
                value={nav.dashboardLabel}
                onChange={(dashboardLabel) =>
                  patchSection("nav", { dashboardLabel })
                }
                help="What the same button says to a visitor who is already signed in, when it links to their dashboard instead."
              />
            </div>
          </EditorSection>

          <EditorSection
            title="Footer"
            description="The blue block that closes every public page."
            icon={Link2}
          >
            <TextAreaField
              label="Tagline"
              value={footer.tagline}
              onChange={(tagline) => patchSection("footer", { tagline })}
              rows={3}
              help="The paragraph under the logo, top-left of the footer. Capped at 400px wide, so two short sentences is about the limit."
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Navigation column heading"
                value={footer.navHeading}
                onChange={(navHeading) => patchSection("footer", { navHeading })}
                help="Sits above the header links repeated in the footer. Rendered in caps."
              />
              <TextField
                label="Legal column heading"
                value={footer.legalHeading}
                onChange={(legalHeading) =>
                  patchSection("footer", { legalHeading })
                }
                help="Sits above the labels below. Rendered in caps."
              />
            </div>

            <RepeaterField<string>
              label="Legal labels"
              description="Plain text, not links: no Terms or Privacy routes exist yet, and an href='#' that jumps to the top of the page reads as broken. Empty the list and the whole Legal column is hidden."
              items={footer.legalLinks}
              onChange={(legalLinks) => patchSection("footer", { legalLinks })}
              createItem={() => ""}
              max={PUBLIC_SITE_LIMITS.legalLinks}
              singular="Label"
              addLabel="Add label"
              emptyMessage="No legal labels. The Legal column will not render."
              itemTitle={(item, index) => item || `Label ${index + 1}`}
              // `replace`, not `update`: a row here is a bare string, and
              // shallow-merging a partial into one is meaningless.
              renderItem={({ item, replace }) => (
                <TextField
                  label="Label"
                  value={item}
                  onChange={replace}
                  help="Shown as static text under the Legal heading."
                />
              )}
            />

            <Separator />

            <TextField
              label="Copyright line"
              value={footer.copyright}
              onChange={(copyright) => patchSection("footer", { copyright })}
              help="Bottom-left of the footer. Write {year} where the year belongs — it is filled in when the page renders, so the line never goes stale on 1 January."
            />
            <div className="rounded-lg border bg-muted/30 px-3 py-2">
              <p className="text-xs font-medium text-muted-foreground">
                Preview
              </p>
              <p className="text-sm">
                {formatCopyright(footer.copyright, year)}
              </p>
            </div>

            <Separator />

            <RepeaterField<SocialLinkContent>
              label="Social icons"
              description="The icon row at the bottom-right of the footer. A row with no label is dropped when you save."
              items={footer.socialLinks}
              onChange={(socialLinks) =>
                patchSection("footer", { socialLinks })
              }
              createItem={() => ({ icon: "Instagram", label: "", href: "" })}
              max={PUBLIC_SITE_LIMITS.socialLinks}
              singular="Social link"
              addLabel="Add social link"
              emptyMessage="No social icons. The row is simply left out."
              itemTitle={(item, index) =>
                item.label || `Social link ${index + 1}`
              }
              renderItem={({ item, update }) => (
                <div className="grid gap-4 sm:grid-cols-3">
                  <IconField
                    value={item.icon}
                    onChange={(icon) => update({ icon })}
                    help="The glyph itself."
                  />
                  <TextField
                    label="Label"
                    value={item.label}
                    onChange={(label) => update({ label })}
                    help="Never shown — it is the accessible name screen readers announce, and the tooltip on hover."
                  />
                  <TextField
                    label="Address"
                    value={item.href}
                    onChange={(href) => update({ href })}
                    placeholder="https://instagram.com/…"
                    help="Leave it blank and the icon renders as a labelled glyph with a “coming soon” tooltip instead of a link. Fill it in and it opens in a new tab."
                  />
                </div>
              )}
            />
          </EditorSection>
        </>
      )}
    </EditorPage>
  );
}
