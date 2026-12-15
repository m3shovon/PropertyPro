"use client";

/**
 * PropertyPro - Public site: contact page editor
 *
 * Everything on /contact except the map card, which is a static image rather
 * than content. The draft owns only `contact`, so the PUT from this page can
 * never carry — or clobber — a section someone else has open.
 *
 * The two things worth being loud about in the UI, because both are silent
 * failures on the live page rather than errors here: a contact method whose
 * link is blank renders as plain text (that is how the office address works),
 * and the success message's {name} token is a literal string that will show up
 * verbatim if it is misspelt.
 */

import Link from "next/link";
import { ExternalLink, Globe, Mail, Phone, Send } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  isPublicPageEnabled,
  publicSiteIcon,
  PUBLIC_SITE_LIMITS,
  type ContactMethodContent,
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

/** A blank row an admin fills in — deliberately not a copy of the last one. */
function createMethod(): ContactMethodContent {
  return { icon: "Phone", title: "", value: "", href: "", note: "" };
}

export function ContactEditor() {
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
  } = usePublicSiteDraft(["contact"]);

  const contact = draft?.contact;
  const live = config ? isPublicPageEnabled(config, "contact") : true;

  return (
    <EditorPage
      title="Contact page"
      description="The hero copy, the phone / email / office card beside the form, and every word of the enquiry form itself."
      loading={loading || !contact}
      saving={saving}
      dirty={dirty}
      error={error}
      onSave={() => void save()}
      onDiscard={discard}
      headerActions={
        <Button type="button" variant="outline" size="sm" asChild>
          <a href="/contact" target="_blank" rel="noreferrer">
            View live page
            <ExternalLink className="ml-2 h-4 w-4" />
          </a>
        </Button>
      }
    >
      {contact && (
        <>
          {!live && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
              <Badge
                variant="outline"
                className="text-xs text-muted-foreground"
              >
                Off
              </Badge>
              <span className="min-w-0 flex-1 text-muted-foreground">
                The contact page is currently switched off. Nothing you write
                here is public until it is switched back on — the edits are
                saved either way.
              </span>
              <Link
                href="/dashboard/public-site"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Switches
              </Link>
            </div>
          )}

          <EditorSection
            title="Page header"
            description="The centred block at the top of the page, above the form."
            icon={Mail}
          >
            <TextField
              label="Heading"
              value={contact.heading}
              onChange={(heading) => patchSection("contact", { heading })}
              help="The big line at the top of /contact."
            />
            <TextAreaField
              label="Intro"
              value={contact.subtitle}
              onChange={(subtitle) => patchSection("contact", { subtitle })}
              rows={3}
              help="The paragraph under the heading. Sets expectations about who replies and how fast."
            />
          </EditorSection>

          <EditorSection
            title="Contact methods"
            description="The rows in the card beside the form — one per way of reaching you. They render top to bottom in this order."
            icon={Phone}
          >
            <RepeaterField<ContactMethodContent>
              items={contact.methods}
              onChange={(methods) => patchSection("contact", { methods })}
              createItem={createMethod}
              max={PUBLIC_SITE_LIMITS.contactMethods}
              singular="Method"
              addLabel="Add contact method"
              emptyMessage="No contact methods — the card beside the form will be empty."
              itemTitle={(method, index) =>
                method.title || `Method ${index + 1}`
              }
              renderItem={({ item, update }) => (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <IconField
                      value={item.icon}
                      onChange={(icon) => update({ icon })}
                      help="Sits in the circle at the left of the row."
                    />
                    <TextField
                      label="Label"
                      value={item.title}
                      onChange={(title) => update({ title })}
                      placeholder="Call or text"
                      help="What this way of reaching you is called. A row with no label is dropped when you save."
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <TextField
                      label="Value"
                      value={item.value}
                      onChange={(value) => update({ value })}
                      placeholder="(555) 010-2840"
                      help="The number, address or email as a visitor should read it."
                    />
                    <TextField
                      label="Link"
                      value={item.href}
                      onChange={(href) => update({ href })}
                      placeholder="tel:+15550102840"
                      help="Where tapping the value goes: tel: for a phone, mailto: for an email, https:// for anything else. Leave it blank and the value renders as plain text — that is how the office address behaves."
                    />
                  </div>
                  <TextField
                    label="Note"
                    value={item.note}
                    onChange={(note) => update({ note })}
                    placeholder="Mon–Fri · 9am–5pm"
                    help="The small grey line under the value — opening hours, a response time, a caveat."
                  />
                  <MethodPreview method={item} />
                </div>
              )}
            />
          </EditorSection>

          <EditorSection
            title="Enquiry form"
            description="The card on the left. The fields themselves are fixed; this is the copy around them."
            icon={Send}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Form heading"
                value={contact.form.heading}
                onChange={(heading) =>
                  patchSection("contact", {
                    form: { ...contact.form, heading },
                  })
                }
                help="Optional title above the first field. Blank by default, because the page heading is already right above it."
              />
              <TextField
                label="Submit button"
                value={contact.form.submitLabel}
                onChange={(submitLabel) =>
                  patchSection("contact", {
                    form: { ...contact.form, submitLabel },
                  })
                }
                help="The button at the foot of the form."
              />
            </div>
            <TextAreaField
              label="Form intro"
              value={contact.form.subheading}
              onChange={(subheading) =>
                patchSection("contact", {
                  form: { ...contact.form, subheading },
                })
              }
              rows={2}
              help="Optional line under the form heading. Also blank by default — filling either one in adds a block the page does not ship with."
            />
            <TextAreaField
              label="After sending"
              value={contact.form.successMessage}
              onChange={(successMessage) =>
                patchSection("contact", {
                  form: { ...contact.form, successMessage },
                })
              }
              rows={3}
              help={
                <>
                  Replaces the form once a message goes through.{" "}
                  <code>{"{name}"}</code> becomes the first name the sender
                  typed — spell it any other way and it appears on screen
                  exactly as written.
                </>
              }
            />
            <div className="space-y-1 rounded-lg border bg-muted/30 px-4 py-3">
              <p className="text-xs font-medium text-muted-foreground">
                Preview
              </p>
              <p className="text-sm">
                {contact.form.successMessage.replace(/\{name\}/g, "Alex")}
              </p>
            </div>
          </EditorSection>

          <EditorSection
            title="Search & sharing"
            description="What search engines list for /contact and what a pasted link unfurls into on social apps and chat."
            icon={Globe}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Browser title"
                value={contact.seo.title}
                onChange={(title) =>
                  patchSection("contact", { seo: { ...contact.seo, title } })
                }
                help="The tab title and the blue line in a search result."
              />
              <TextField
                label="Share title"
                value={contact.seo.ogTitle}
                onChange={(ogTitle) =>
                  patchSection("contact", { seo: { ...contact.seo, ogTitle } })
                }
                help="The headline on the link card in Messages, Slack or WhatsApp."
              />
            </div>
            <TextAreaField
              label="Search description"
              value={contact.seo.description}
              onChange={(description) =>
                patchSection("contact", {
                  seo: { ...contact.seo, description },
                })
              }
              rows={2}
              help="The grey paragraph under the title in search results. Around 160 characters is what gets shown."
            />
            <TextAreaField
              label="Share description"
              value={contact.seo.ogDescription}
              onChange={(ogDescription) =>
                patchSection("contact", {
                  seo: { ...contact.seo, ogDescription },
                })
              }
              rows={2}
              help="The same idea on the link card. Usually a shorter version of the line above."
            />
            <ImageField
              label="Share image"
              value={contact.seo.ogImage}
              onChange={(ogImage) =>
                patchSection("contact", { seo: { ...contact.seo, ogImage } })
              }
              placeholder="/landing/hero.jpg"
              help="The picture on the link card. A path inside /public or a full URL; wide (roughly 1200×630) crops best."
            />
          </EditorSection>
        </>
      )}
    </EditorPage>
  );
}

/**
 * Mirrors the row as the contact card draws it. The link/plain-text split is
 * the whole point: it is invisible in the form above, and an admin who leaves
 * a mailto: off an email address gets a dead-looking row rather than an error.
 */
function MethodPreview({ method }: { method: ContactMethodContent }) {
  const Icon = publicSiteIcon(method.icon);
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/30 px-4 py-3">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background">
        <Icon className="size-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 space-y-0.5">
        <p className="truncate text-sm font-medium">
          {method.title || "Untitled row"}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {method.value || "—"}
          <span className="ml-2 text-xs">
            {method.href ? `links to ${method.href}` : "plain text, not a link"}
          </span>
        </p>
        {method.note && (
          <p className="truncate text-xs text-muted-foreground">
            {method.note}
          </p>
        )}
      </div>
    </div>
  );
}
