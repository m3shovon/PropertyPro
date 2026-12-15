"use client";

/**
 * PropertyPro - Public site home page editor
 *
 * Every band of src/app/page.tsx that carries copy, in the order a visitor
 * scrolls past them: hero, featured listings, feature cards, how it works. The
 * form follows the page rather than the storage shape so "the third card from
 * the left" is the third row in the repeater, with no translation step for
 * whoever is editing.
 *
 * The FAQ is the one band that is NOT here even though it is stored under
 * `home`: four categories of twelve question/answer pairs is a screen of its
 * own, and folding it in would bury the hero under it. This form never touches
 * `home.faq` — the draft carries it through and /dashboard/public-site/faq
 * owns it.
 *
 * Metadata sits at the bottom for the same reason: it is the only section here
 * that does not change anything a visitor can see on the page.
 */

import Link from "next/link";
import {
  BadgeCheck,
  ExternalLink,
  LayoutGrid,
  Route,
  Search,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  PUBLIC_SITE_LIMITS,
  type IconCardContent,
  type PublicSiteConfig,
  type SeoContent,
  type StepContent,
} from "@/lib/public-site/content";
import {
  EditorPage,
  EditorSection,
  IconField,
  ImageField,
  NumberField,
  RepeaterField,
  TextAreaField,
  TextField,
} from "@/components/public-site/editor-shell";
import { usePublicSiteDraft } from "@/components/public-site/use-public-site-config";

type HomeContent = PublicSiteConfig["home"];

export function PublicSiteHomeEditor() {
  // The draft carries the whole `home` section — the FAQ band lives on this
  // page too and the editors need it for context — but the save posts only the
  // sub-sections THIS screen writes. The FAQ editor owns `home.faq` on its own
  // screen, and posting it from here would replay whatever copy this page
  // happened to load over a newer save made in another tab.
  const { draft, setSection, dirty, loading, saving, error, save, discard } =
    usePublicSiteDraft(["home"], (current) => ({
      home: {
        seo: current.home.seo,
        hero: current.home.hero,
        listings: current.home.listings,
        features: current.home.features,
        howItWorks: current.home.howItWorks,
      },
    }));

  const home = draft?.home ?? null;

  // Every writer goes through setSection's updater form rather than reading
  // `home` from this closure: the updater sees the draft React is about to
  // commit, so two fields edited in the same tick (a repeater row that touches
  // its list and its parent) cannot overwrite each other.
  const updateSeo = (patch: Partial<SeoContent>) =>
    setSection("home", (current) => ({
      ...current,
      seo: { ...current.seo, ...patch },
    }));

  const updateHero = (patch: Partial<HomeContent["hero"]>) =>
    setSection("home", (current) => ({
      ...current,
      hero: { ...current.hero, ...patch },
    }));

  const updateListings = (patch: Partial<HomeContent["listings"]>) =>
    setSection("home", (current) => ({
      ...current,
      listings: { ...current.listings, ...patch },
    }));

  const setFeatures = (items: IconCardContent[]) =>
    setSection("home", (current) => ({ ...current, features: { items } }));

  const updateHowItWorks = (patch: Partial<HomeContent["howItWorks"]>) =>
    setSection("home", (current) => ({
      ...current,
      howItWorks: { ...current.howItWorks, ...patch },
    }));

  return (
    <EditorPage
      title="Home page"
      description={
        <>
          The copy and imagery on the public landing page, band by band. The FAQ
          at the foot of the same page has its own editor —{" "}
          <Link
            href="/dashboard/public-site/faq"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            edit the FAQ
          </Link>
          . Anything left as it shipped keeps tracking the default copy.
        </>
      }
      loading={loading || !home}
      saving={saving}
      dirty={dirty}
      error={error}
      onSave={() => {
        void save();
      }}
      onDiscard={discard}
      headerActions={
        <Button asChild variant="outline" size="sm">
          <a href="/" target="_blank" rel="noreferrer">
            View page
            <ExternalLink className="ml-1.5 h-4 w-4" />
          </a>
        </Button>
      }
    >
      {home && (
        <>
          <EditorSection
            title="Hero"
            description="The full-width photo at the very top of the page, the headline over it, and the search bar that straddles its lower edge."
            icon={Sparkles}
          >
            <TextField
              label="Headline"
              value={home.hero.title}
              onChange={(title) => updateHero({ title })}
              maxLength={120}
              help="The largest line on the site, centred over the hero photo."
            />
            <TextAreaField
              label="Sub-heading"
              value={home.hero.subtitle}
              onChange={(subtitle) => updateHero({ subtitle })}
              rows={2}
              help="The sentence under the headline. Two lines is about the limit before it crowds the search bar."
            />
            <ImageField
              label="Background photo"
              value={home.hero.image}
              onChange={(image) => updateHero({ image })}
              placeholder="/landing/hero.jpg"
              help="Fills the rounded frame behind the headline. A path under /public, e.g. /landing/hero.jpg. It is darkened automatically so the white text stays readable."
            />

            {/* Captions only. The places, price bands and bedroom counts the
                three controls offer are read from the portfolio itself, so
                nothing here can point a visitor at inventory that isn't
                there. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Location picker label"
                value={home.hero.locationLabel}
                onChange={(locationLabel) => updateHero({ locationLabel })}
                maxLength={40}
                help="Caption above the place box. It searches city, state, ZIP, street and property name, and suggests the towns your portfolio is actually in."
              />
              <TextField
                label="Location placeholder"
                value={home.hero.locationPlaceholder}
                onChange={(locationPlaceholder) =>
                  updateHero({ locationPlaceholder })
                }
                maxLength={60}
                help="The grey hint inside the empty box."
              />
              <TextField
                label="Price picker label"
                value={home.hero.priceLabel}
                onChange={(priceLabel) => updateHero({ priceLabel })}
                maxLength={40}
                help="Caption above the budget picker. Its amounts are calculated from the rents you actually charge, so every band returns homes."
              />
              <TextField
                label="Price picker — no limit"
                value={home.hero.anyPriceLabel}
                onChange={(anyPriceLabel) => updateHero({ anyPriceLabel })}
                maxLength={40}
                help="The first option in the budget picker, the one that applies no ceiling."
              />
              <TextField
                label="Bedroom picker label"
                value={home.hero.bedsLabel}
                onChange={(bedsLabel) => updateHero({ bedsLabel })}
                maxLength={40}
                help="Caption above the bedroom picker. Its options (Studio, 1, 2, 3+) are fixed — they are the filter the properties page understands."
              />
              <TextField
                label="Bedroom picker — no limit"
                value={home.hero.anyBedsLabel}
                onChange={(anyBedsLabel) => updateHero({ anyBedsLabel })}
                maxLength={40}
                help="The first option in the bedroom picker."
              />
              <TextField
                label="Search button"
                value={home.hero.searchLabel}
                onChange={(searchLabel) => updateHero({ searchLabel })}
                maxLength={40}
                help="The dark pill at the end of the bar. It opens the properties page with all three filters applied."
              />
            </div>
          </EditorSection>

          <EditorSection
            title="Featured listings"
            description="The grid of property cards directly below the hero. The cards themselves come from the portfolio — only the wrapper copy is editable here."
            icon={LayoutGrid}
          >
            <TextField
              label="Heading"
              value={home.listings.heading}
              onChange={(heading) => updateListings({ heading })}
              maxLength={120}
              help="Sits above the grid of cards."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                label="How many cards"
                value={home.listings.count}
                onChange={(count) => updateListings({ count })}
                min={PUBLIC_SITE_LIMITS.listingCountMin}
                max={PUBLIC_SITE_LIMITS.listingCountMax}
                help={`Available units to show, ${PUBLIC_SITE_LIMITS.listingCountMin}–${PUBLIC_SITE_LIMITS.listingCountMax}. The grid is three across at its widest, so multiples of three end the row cleanly. Also on the module settings page.`}
              />
              <TextField
                label="Button under the grid"
                value={home.listings.ctaLabel}
                onChange={(ctaLabel) => updateListings({ ctaLabel })}
                maxLength={60}
                help="The single call to action below the cards. It always goes to /properties."
              />
            </div>
          </EditorSection>

          <EditorSection
            title="Feature cards"
            description="The blue panel below the listings. Delete every card and the whole panel disappears rather than leaving an empty band."
            icon={BadgeCheck}
          >
            <RepeaterField<IconCardContent>
              items={home.features.items}
              onChange={setFeatures}
              createItem={() => ({ icon: "Sparkles", title: "", body: "" })}
              max={PUBLIC_SITE_LIMITS.features}
              singular="Card"
              itemTitle={(item, index) => item.title || `Card ${index + 1}`}
              description="Three across on a wide screen, stacked on a phone. A card with no title is dropped when you save."
              emptyMessage="No cards — the blue panel will not render at all."
              renderItem={({ item, update }) => (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <IconField
                      value={item.icon}
                      onChange={(icon) => update({ icon })}
                      help="Drawn in white above the title."
                    />
                    <TextField
                      label="Title"
                      value={item.title}
                      onChange={(title) => update({ title })}
                      maxLength={80}
                      help="Set large — two or three words reads best."
                    />
                  </div>
                  <TextAreaField
                    label="Body"
                    value={item.body}
                    onChange={(body) => update({ body })}
                    rows={2}
                    help="The smaller paragraph under the title."
                  />
                </div>
              )}
            />
          </EditorSection>

          <EditorSection
            title="How it works"
            description="The numbered walkthrough further down the page. The heading and the line beside it always render; the steps below them only appear when there is at least one."
            icon={Route}
          >
            <TextField
              label="Heading"
              value={home.howItWorks.heading}
              onChange={(heading) => updateHowItWorks({ heading })}
              maxLength={120}
              help="The section title."
            />
            <TextAreaField
              label="Line beside the heading"
              value={home.howItWorks.eyebrow}
              onChange={(eyebrow) => updateHowItWorks({ eyebrow })}
              rows={2}
              help="Rendered in small caps after a horizontal rule, so it reads best as one short sentence."
            />

            <RepeaterField<StepContent>
              label="Steps"
              description="Three across on a wide screen. A step with no title is dropped when you save."
              items={home.howItWorks.steps}
              onChange={(steps) => updateHowItWorks({ steps })}
              createItem={() => ({
                eyebrow: "",
                // Pre-filled with the position because that is what the site
                // renders for a blank one; leaving it empty here would look
                // like the numeral is missing from the page.
                num: String(home.howItWorks.steps.length + 1),
                title: "",
                body: "",
                image: "",
              })}
              max={PUBLIC_SITE_LIMITS.steps}
              singular="Step"
              itemTitle={(item, index) => item.title || `Step ${index + 1}`}
              emptyMessage="No steps — only the heading and its line will render."
              renderItem={({ item, index, update }) => (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label="Eyebrow"
                      value={item.eyebrow}
                      onChange={(eyebrow) => update({ eyebrow })}
                      maxLength={60}
                      placeholder={`SECTION // 0${index + 1}`}
                      help="The monospaced line above the photo."
                    />
                    <TextField
                      label="Numeral"
                      value={item.num}
                      onChange={(num) => update({ num })}
                      maxLength={8}
                      help="Shown beside the step title. Leave it blank to use the step's position in this list."
                    />
                  </div>
                  <TextField
                    label="Title"
                    value={item.title}
                    onChange={(title) => update({ title })}
                    maxLength={80}
                    help="The large heading under the photo."
                  />
                  <TextAreaField
                    label="Body"
                    value={item.body}
                    onChange={(body) => update({ body })}
                    rows={2}
                    help="One or two sentences explaining the step."
                  />
                  <ImageField
                    label="Photo"
                    value={item.image}
                    onChange={(image) => update({ image })}
                    placeholder="/landing/step-1.jpg"
                    help="Cropped tall on a wide screen, so a portrait photo works best. Clear it and the step keeps its frame with no photo in it."
                  />
                </div>
              )}
            />
          </EditorSection>

          <EditorSection
            title="Search engines & sharing"
            description="Nothing here shows on the page itself. It is the browser tab title, the Google result, and the card that appears when the address is pasted into a chat."
            icon={Search}
          >
            <TextField
              label="Browser title"
              value={home.seo.title}
              onChange={(title) => updateSeo({ title })}
              maxLength={120}
              help="The tab title and the blue line in a search result. Around 60 characters before it is cut off."
            />
            <TextAreaField
              label="Search description"
              value={home.seo.description}
              onChange={(description) => updateSeo({ description })}
              rows={3}
              help="The grey paragraph under the title in a search result. Around 155 characters is the usual limit."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Share title"
                value={home.seo.ogTitle}
                onChange={(ogTitle) => updateSeo({ ogTitle })}
                maxLength={120}
                help="The headline on the preview card in messaging apps and social posts."
              />
              <TextField
                label="Share description"
                value={home.seo.ogDescription}
                onChange={(ogDescription) => updateSeo({ ogDescription })}
                maxLength={200}
                help="The line under it on that same preview card."
              />
            </div>
            <ImageField
              label="Share image"
              value={home.seo.ogImage}
              onChange={(ogImage) => updateSeo({ ogImage })}
              placeholder="/landing/hero.jpg"
              help="The picture on the preview card. Landscape, roughly 1200×630, from /public."
            />
          </EditorSection>
        </>
      )}
    </EditorPage>
  );
}
