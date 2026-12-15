"use client";

import { useId, useState } from "react";
import { ChevronDown, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { InquiryTopic } from "@/types";
import { fontJakarta } from "./fonts-extra";
import { demoListings } from "./listings-data";

const inputBase =
  "w-full rounded-[14px] border-[1.5px] border-[#d0d5dd] bg-white px-[14px] text-[14.5px] text-[#101828] outline-none transition-colors placeholder:text-[#98a2b3] focus:border-[#1a56ff] focus:ring-2 focus:ring-[#1a56ff]/15 dark:border-[#2d374b] dark:bg-[#0b0f17] dark:text-[#e8ecf3] dark:placeholder:text-[#7d8aa0]";

const labelClass = cn(
  fontJakarta,
  "text-[14px] font-medium text-[#101828] dark:text-[#e8ecf3]",
);

/**
 * Values are the stored topic, labels are what the visitor reads — keeping the
 * enum on the wire means the dashboard filters never depend on display copy.
 */
const regardingOptions: { value: InquiryTopic; label: string }[] = [
  { value: InquiryTopic.GENERAL, label: "General inquiry" },
  { value: InquiryTopic.TOUR, label: "Booking a tour" },
  { value: InquiryTopic.APPLICATION, label: "Application help" },
  { value: InquiryTopic.MAINTENANCE, label: "Maintenance question" },
  { value: InquiryTopic.PARTNERSHIP, label: "Partnership" },
];

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-1 flex-col gap-2">
      <span className={labelClass}>{label}</span>
      {children}
    </label>
  );
}

function Select({
  name,
  defaultValue = "",
  placeholder,
  options,
}: {
  name: string;
  defaultValue?: string;
  placeholder: string;
  options: { value: string; label: string }[];
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <div className="relative">
      <select
        name={name}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className={cn(
          inputBase,
          "h-12 cursor-pointer appearance-none pr-10",
          value === "" && "text-[#98a2b3] dark:text-[#7d8aa0]",
        )}
      >
        <option value="" disabled>
          {placeholder}
        </option>
        {options.map((option) => (
          <option key={option.value} value={option.value} className="text-[#101828] dark:text-[#e8ecf3]">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-[14px] top-1/2 size-3.5 -translate-y-1/2 text-[#98a2b3] dark:text-[#7d8aa0]" />
    </div>
  );
}

export function ContactForm({
  heading,
  subheading,
  submitLabel,
  successMessage,
}: {
  /**
   * Both blank by default: the card ships with no header of its own, because
   * the page's hero already carries the heading. Filling either in adds the
   * block back rather than leaving an empty gap above the first field.
   */
  heading: string;
  subheading: string;
  submitLabel: string;
  /** May carry {name} — the first name the sender typed. */
  successMessage: string;
}) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const firstName = (data.get("firstName") as string) || "there";
    const propertyRef = (data.get("property") as string) || "";

    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName,
          lastName: data.get("lastName"),
          email: data.get("email"),
          phone: data.get("phone") || undefined,
          topic: data.get("regarding"),
          propertyRef,
          // The public site keys properties by slug, so the label the visitor
          // actually picked travels with it for staff to read.
          propertyLabel:
            demoListings.find((listing) => listing.id === propertyRef)?.name ??
            "",
          message: data.get("message"),
          company: data.get("company") || "",
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(
          payload?.error ||
            payload?.message ||
            "We couldn't send that just now. Please try again.",
        );
      }

      setReference(payload?.data?.referenceNumber ?? null);
      setSentTo(firstName);
      form.reset();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "We couldn't send that just now. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (sentTo) {
    return (
      <div
        className={cn(
          fontJakarta,
          "flex w-full flex-col items-center gap-4 rounded-[24px] bg-white p-9 text-center drop-shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none lg:w-[640px]",
        )}
      >
        <div className="flex size-14 items-center justify-center rounded-full bg-[#eef3ff] text-[#1a56ff] dark:bg-[#16255c] dark:text-[#7c9bff]">
          <Check className="size-7" strokeWidth={2.5} />
        </div>
        <p className="text-[22px] font-bold text-[#101828] dark:text-[#e8ecf3]">Message sent!</p>
        {/* Function replacement, not a string one: a first name containing
            "$&" or "$1" would otherwise be expanded as a capture reference. */}
        <p className="max-w-[420px] text-[15px] leading-[1.5] text-[#475467] dark:text-[#9aa7bd]">
          {successMessage.replace(/\{name\}/g, () => sentTo)}
        </p>
        {reference && (
          <p className="text-[13px] text-[#98a2b3] dark:text-[#7d8aa0]">
            Reference{" "}
            <span className="font-semibold text-[#475467] dark:text-[#9aa7bd]">
              {reference}
            </span>
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setSentTo(null);
            setReference(null);
          }}
          className="mt-2 rounded-full border border-[#d0d5dd] px-6 py-3 text-[14px] font-semibold text-[#101828] transition-colors hover:bg-[#f8fafc] dark:border-[#2d374b] dark:text-[#e8ecf3] dark:hover:bg-[#1a2333]"
        >
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      className="relative flex w-full flex-col gap-6 overflow-hidden rounded-[24px] bg-white p-6 drop-shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none sm:p-9 lg:w-[640px]"
    >
      {(heading || subheading) && (
        <div className="flex flex-col gap-2">
          {heading && (
            <h2
              className={cn(
                fontJakarta,
                "text-[22px] font-bold text-[#101828] dark:text-[#e8ecf3]",
              )}
            >
              {heading}
            </h2>
          )}
          {subheading && (
            <p className="text-[14.5px] leading-[1.5] text-[#475467] dark:text-[#9aa7bd]">
              {subheading}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-6 sm:flex-row sm:gap-4">
        <Field label="First name">
          <input
            name="firstName"
            required
            placeholder="First name"
            className={cn(inputBase, "h-12")}
          />
        </Field>
        <Field label="Last name">
          <input
            name="lastName"
            required
            placeholder="Last name"
            className={cn(inputBase, "h-12")}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-6 sm:flex-row sm:gap-4">
        <Field label="Email address">
          <input
            name="email"
            type="email"
            required
            placeholder="Email address"
            className={cn(inputBase, "h-12")}
          />
        </Field>
        <Field label="Phone (optional)">
          <input
            name="phone"
            type="tel"
            placeholder="Phone"
            className={cn(inputBase, "h-12")}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <span className={labelClass}>Regarding…</span>
        <Select
          name="regarding"
          defaultValue={InquiryTopic.GENERAL}
          placeholder="General inquiry"
          options={regardingOptions}
        />
      </div>

      <div className="flex flex-col gap-2">
        <span className={labelClass}>Which property? (optional)</span>
        <Select
          name="property"
          placeholder="Select property"
          options={demoListings.map((listing) => ({
            value: listing.id,
            label: listing.name,
          }))}
        />
      </div>

      <div className="flex flex-col gap-2">
        <span className={labelClass}>Your message</span>
        <textarea
          name="message"
          required
          rows={5}
          placeholder="The more detail the better…"
          className={cn(inputBase, "resize-none py-[14px] leading-[1.5]")}
        />
      </div>

      {/* Honeypot: off-screen and hidden from assistive tech, so only a bot
          filling every field it finds will populate it. */}
      <input
        type="text"
        name="company"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="pointer-events-none absolute left-[-9999px] h-0 w-0 opacity-0"
      />

      <div className="flex flex-col gap-4">
        {error && (
          <p
            role="alert"
            className="rounded-[14px] bg-[#fef3f2] px-4 py-3 text-[14px] text-[#b42318] dark:bg-[#3b1614] dark:text-[#fda29b]"
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={isSubmitting}
          className={cn(
            fontJakarta,
            "flex w-full items-center justify-center gap-2 rounded-full bg-[#1a56ff] px-6 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#1442cc] disabled:cursor-not-allowed disabled:opacity-70",
          )}
        >
          {isSubmitting && <Loader2 className="size-4 animate-spin" />}
          {isSubmitting ? "Sending…" : submitLabel}
        </button>
        <p className="text-center text-[13px] text-[#98a2b3] dark:text-[#7d8aa0]">
          You&apos;ll get a copy of your message by email.
        </p>
      </div>
    </form>
  );
}
