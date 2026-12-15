import Image from "next/image";
import { cn } from "@/lib/utils";
import type { Metadata } from "next";
import {
  fontJakarta,
  landingFontVariables,
} from "@/components/landing/fonts-extra";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import { ContactForm } from "@/components/landing/ContactForm";
import { publicSiteIcon } from "@/lib/public-site/content";
import { requirePublicPage } from "@/lib/public-site/guard";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Admin toggles the page off, admin expects it gone — not gone once whatever
 * prerender is currently cached happens to expire.
 */
export const dynamic = "force-dynamic";

/**
 * Metadata reads the config directly instead of going through the guard: a
 * redirect() thrown here aborts the metadata pass rather than the render, and
 * the page component's own requirePublicPage() is what gates the page anyway.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { contact } = await getPublicSiteConfig();
  return {
    title: contact.seo.title,
    description: contact.seo.description,
    openGraph: {
      title: contact.seo.ogTitle,
      description: contact.seo.ogDescription,
      type: "website",
      images: [contact.seo.ogImage],
    },
  };
}

export default async function ContactPage() {
  const { contact } = await requirePublicPage("contact");
  const contactMethods = contact.methods;

  return (
    <div
      className={cn(
        ...landingFontVariables,
        "min-h-screen w-full bg-mk-canvas text-[#101828] dark:text-[#e8ecf3]",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      <MarketingHeader active="Contact" />

      <div className="mx-auto flex max-w-[1440px] flex-col items-center">
        <div className="flex w-full flex-col items-center gap-12 px-6 md:px-10">
          {/* Hero */}
          <section className="flex w-full max-w-[1120px] flex-col items-center gap-10 pb-5 pt-16 lg:pt-24">
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center lg:gap-4">
              <h1
                className={cn(
                  fontJakarta,
                  "text-[40px] font-extrabold leading-[1.2] text-[#101828] dark:text-[#e8ecf3]",
                )}
              >
                {contact.heading}
              </h1>
              <p
                className={cn(
                  fontJakarta,
                  "max-w-[620px] text-[16px] leading-[1.5] text-[#475467] dark:text-[#9aa7bd]",
                )}
              >
                {contact.subtitle}
              </p>
            </div>
          </section>

          {/* Split content: form + info/map */}
          <section className="flex w-full max-w-[1120px] flex-col items-stretch gap-6 pb-24 lg:flex-row">
            <ContactForm
              heading={contact.form.heading}
              subheading={contact.form.subheading}
              submitLabel={contact.form.submitLabel}
              successMessage={contact.form.successMessage}
            />

            <div className="flex w-full flex-col gap-5 lg:w-[456px]">
              {/* Info card */}
              <div className="flex flex-col rounded-[24px] bg-white px-[26px] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:bg-[#111826] dark:shadow-none">
                {contactMethods.map(({ icon, title, value, href, note }, i) => {
                  // The stored icon is a name, never a component — publicSiteIcon
                  // keeps an unrecognised one from reaching JSX as `undefined`.
                  const Icon = publicSiteIcon(icon);
                  return (
                    <div
                      // Titles are admin-editable and two rows may end up
                      // sharing one; the position is what keeps them distinct.
                      key={`${title}-${i}`}
                      className={cn(
                        "flex items-center gap-4 py-6",
                        i < contactMethods.length - 1 &&
                          "border-b border-[#eaecf0] dark:border-[#232c3d]",
                      )}
                    >
                      <div className="flex size-[42px] shrink-0 items-center justify-center rounded-full bg-[#f1f3f8] text-[#101828] dark:bg-[#1a2333] dark:text-[#e8ecf3]">
                        <Icon className="size-5" strokeWidth={1.75} />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className={cn(fontJakarta, "text-[15px] font-semibold text-[#101828] dark:text-[#e8ecf3]")}>
                          {title}
                        </p>
                        {/* A blank href is the office row: an address is not a
                            link, and mailto:/tel: are. */}
                        {href ? (
                          <a
                            href={href}
                            className="text-[14px] text-[#475467] transition-colors hover:text-[#1a56ff] dark:text-[#9aa7bd] dark:hover:text-[#7c9bff]"
                          >
                            {value}
                          </a>
                        ) : (
                          <p className="text-[14px] text-[#475467] dark:text-[#9aa7bd]">{value}</p>
                        )}
                        <p className={cn(fontJakarta, "text-[12.5px] text-[#98a2b3] dark:text-[#7d8aa0]")}>
                          {note}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Map card */}
              <div className="relative h-[384px] overflow-hidden rounded-[24px] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                <Image
                  src="/landing/map.jpg"
                  alt="Map showing the PropertyPro office in Old Town"
                  fill
                  sizes="(max-width: 1024px) 100vw, 456px"
                  className="object-cover"
                />
                <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2">
                  <span className="relative flex size-5 items-center justify-center">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#1a56ff]/40" />
                    <span className="relative inline-flex size-5 items-center justify-center rounded-full border-2 border-white bg-[#1a56ff] shadow-lg">
                      <span className="size-1.5 rounded-full bg-white" />
                    </span>
                  </span>
                  <span
                    className={cn(
                      fontJakarta,
                      "rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-[#101828] shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:text-[#e8ecf3]",
                    )}
                  >
                    PropertyPro office — Old Town
                  </span>
                </div>
              </div>
            </div>
          </section>

        </div>

        <MarketingFooter />
      </div>
    </div>
  );
}
