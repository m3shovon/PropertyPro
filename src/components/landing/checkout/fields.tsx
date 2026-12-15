"use client";

import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { fontJakarta } from "../fonts-extra";

/**
 * Form primitives for the rental checkout.
 *
 * The styling is deliberately the same `inputBase` the public contact form
 * uses, so the checkout reads as part of the marketing site rather than as the
 * dashboard's design language leaking onto it.
 */

export const inputBase =
  "w-full rounded-[14px] border-[1.5px] border-[#d0d5dd] bg-white px-[14px] text-[14.5px] text-[#101828] outline-none transition-colors placeholder:text-[#98a2b3] focus:border-[#1a56ff] focus:ring-2 focus:ring-[#1a56ff]/15 disabled:cursor-not-allowed disabled:bg-[#f8fafc] disabled:text-[#667085] dark:border-[#2d374b] dark:bg-[#0b0f17] dark:text-[#e8ecf3] dark:placeholder:text-[#7d8aa0] dark:disabled:bg-[#0f1622] dark:disabled:text-[#8b97ab]";

export const labelClass = cn(
  fontJakarta,
  "text-[14px] font-medium text-[#101828] dark:text-[#e8ecf3]",
);

export function Field({
  label,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-1 flex-col gap-2", className)}>
      <span className={labelClass}>
        {label}
        {/* aria-hidden because "required" is on the control itself; the marker
            is for sighted scanning, and a screen reader announcing "asterisk"
            after every label is noise. */}
        {required && (
          <span aria-hidden className="ml-0.5 text-[#d92d20]">
            *
          </span>
        )}
      </span>
      {children}
      {hint && (
        <span className="text-[12.5px] leading-[1.45] text-[#667085] dark:text-[#8b97ab]">
          {hint}
        </span>
      )}
    </label>
  );
}

export function TextInput({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputBase, "h-12", className)} />;
}

export function TextArea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(inputBase, "resize-none py-[14px] leading-[1.5]", className)}
    />
  );
}

export function SelectInput({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(inputBase, "h-12 cursor-pointer appearance-none pr-10", className)}
    >
      {children}
    </select>
  );
}

/**
 * Occupant counter. A stepper rather than a number input because the range is
 * tiny and the taps are the point — and because a free-text number field on a
 * phone opens the wrong keyboard and accepts "12e4".
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  return (
    <div className="flex flex-col gap-2">
      <span className={labelClass}>{label}</span>
      <div
        className={cn(
          "flex h-12 items-center justify-between rounded-[14px] border-[1.5px] border-[#d0d5dd] bg-white px-2 dark:border-[#2d374b] dark:bg-[#0b0f17]",
          disabled && "opacity-60",
        )}
      >
        <StepperButton
          label={`Fewer ${label.toLowerCase()}`}
          icon={Minus}
          onClick={() => onChange(clamp(value - 1))}
          disabled={disabled || value <= min}
        />
        <span
          className="min-w-8 text-center text-[15px] font-semibold tabular-nums text-[#101828] dark:text-[#e8ecf3]"
          aria-live="polite"
        >
          {value}
        </span>
        <StepperButton
          label={`More ${label.toLowerCase()}`}
          icon={Plus}
          onClick={() => onChange(clamp(value + 1))}
          disabled={disabled || value >= max}
        />
      </div>
      {hint && (
        <span className="text-[12.5px] text-[#667085] dark:text-[#8b97ab]">
          {hint}
        </span>
      )}
    </div>
  );
}

function StepperButton({
  label,
  icon: Icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: typeof Minus;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-8 items-center justify-center rounded-full text-[#475467] transition-colors hover:bg-[#f2f4f7] disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#9aa7bd] dark:hover:bg-[#1a2333]"
    >
      <Icon className="size-4" />
    </button>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-[18px] shrink-0 cursor-pointer accent-[#1a56ff]"
      />
      <span className="text-[14px] leading-[1.55] text-[#475467] dark:text-[#9aa7bd]">
        {children}
      </span>
    </label>
  );
}

/** The one place a step's blocking error is rendered, so they all look alike. */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-[14px] bg-[#fef3f2] px-4 py-3 text-[14px] text-[#b42318] dark:bg-[#3b1614] dark:text-[#fda29b]"
    >
      {message}
    </p>
  );
}

export function SectionHeading({
  title,
  blurb,
}: {
  title: string;
  blurb?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <h2
        className={cn(
          fontJakarta,
          "text-[18px] font-bold text-[#101828] dark:text-[#e8ecf3]",
        )}
      >
        {title}
      </h2>
      {blurb && (
        <p className="text-[14px] leading-[1.5] text-[#475467] dark:text-[#9aa7bd]">
          {blurb}
        </p>
      )}
    </div>
  );
}
