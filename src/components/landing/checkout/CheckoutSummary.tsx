"use client";

import Image from "next/image";
import { CalendarDays, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/listings/types";
import {
  formatMoveInLabel,
  leaseTermLabel,
  occupantsSummary,
  parseISODate,
} from "@/lib/checkout/checkout-algorithms";
import type {
  CheckoutContext,
  CheckoutLeaseTerms,
  CheckoutQuote,
} from "@/lib/checkout/types";
import { fontDM } from "../fonts";
import { fontOutfit } from "../fonts-extra";

/**
 * The checkout's order summary — the sticky aside that answers "what am I
 * applying for and what will it cost?" at every step.
 *
 * It is the same card the listing page's `BookingCard` renders, minus the
 * pickers: by the time someone is here, those choices are being edited in
 * step 2 rather than in the aside.
 */
export function CheckoutSummary({
  context,
  leaseTerms,
  quote,
  className,
}: {
  context: CheckoutContext;
  leaseTerms: CheckoutLeaseTerms;
  quote: CheckoutQuote;
  className?: string;
}) {
  const moveIn = parseISODate(leaseTerms.moveInDate);
  const leaseEnd = parseISODate(quote.leaseEndDate);

  return (
    <aside
      className={cn(
        fontDM,
        "flex w-full shrink-0 flex-col gap-6 self-start rounded-[24px] bg-white p-6 drop-shadow-[0px_12px_20px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none lg:sticky lg:top-[calc(var(--mk-header-h)+16px)] lg:w-[380px]",
        className,
      )}
    >
      {/* What is being applied for */}
      <div className="flex gap-4">
        <div className="relative size-[72px] shrink-0 overflow-hidden rounded-[14px]">
          <Image
            src={context.image}
            alt={context.propertyName}
            fill
            sizes="72px"
            className="object-cover"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <p
            className={cn(
              fontOutfit,
              "truncate text-[16px] font-bold text-[#0f172a] dark:text-[#e8ecf3]",
            )}
          >
            {context.unitLabel}
          </p>
          <p className="truncate text-[13.5px] text-[#64748b] dark:text-[#9aa7bd]">
            {context.propertyName}
          </p>
          <p className="truncate text-[12.5px] text-[#94a3b8] dark:text-[#7d8aa0]">
            {context.address}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t border-[#e2e8f0] pt-5 text-[13.5px] dark:border-[#232c3d]">
        <SummaryRow
          icon={CalendarDays}
          label="Move in"
          value={moveIn ? formatMoveInLabel(moveIn) : "—"}
        />
        <SummaryRow
          icon={CalendarDays}
          label="Lease term"
          value={leaseTermLabel(leaseTerms.termMonths)}
          // The end date is derived, so showing it here is the only place the
          // applicant learns what they are actually committing to.
          note={leaseEnd ? `Ends ${formatMoveInLabel(leaseEnd)}` : undefined}
        />
        <SummaryRow
          icon={Users}
          label="Occupants"
          value={occupantsSummary(leaseTerms.occupants)}
        />
      </div>

      {/* Costs */}
      <div className="flex flex-col gap-3 border-t border-[#e2e8f0] pt-5 text-[14px] dark:border-[#232c3d]">
        <p className="text-[12px] font-bold uppercase tracking-wide text-[#0f172a] dark:text-[#e8ecf3]">
          Move-in costs
        </p>
        {quote.lines.map((line) => (
          <div key={line.id} className="flex flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[#64748b] dark:text-[#9aa7bd]">
                {line.label}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]">
                {formatPrice(line.amount)}
              </span>
            </div>
            {line.note && (
              <span className="text-[12px] text-[#94a3b8] dark:text-[#7d8aa0]">
                {line.note}
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 border-t border-[#e2e8f0] pt-5 dark:border-[#232c3d]">
        <div className="flex items-baseline justify-between">
          <span className="text-[15px] font-semibold text-[#0f172a] dark:text-[#e8ecf3]">
            Due at signing
          </span>
          <span
            className={cn(
              fontOutfit,
              "text-[20px] font-bold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]",
            )}
          >
            {formatPrice(quote.dueAtSigning)}
          </span>
        </div>
        <div className="flex items-baseline justify-between text-[13.5px]">
          <span className="text-[#64748b] dark:text-[#9aa7bd]">Due today</span>
          <span className="font-semibold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]">
            {formatPrice(quote.dueToday)}
          </span>
        </div>
        {/* The whole promise of the flow in one line: applying costs nothing,
            and the total above is an estimate of move-in day, not a bill. */}
        <p className="rounded-[12px] bg-[#f8fafc] px-3 py-2.5 text-[12.5px] leading-[1.5] text-[#64748b] dark:bg-[#0f1622] dark:text-[#8b97ab]">
          Submitting this application doesn&apos;t charge you. Move-in costs are
          collected only once a lease is offered and signed.
        </p>
      </div>
    </aside>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: typeof CalendarDays;
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon
        className="mt-0.5 size-4 shrink-0 text-[#94a3b8] dark:text-[#7d8aa0]"
        strokeWidth={1.75}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[#64748b] dark:text-[#9aa7bd]">{label}</span>
          <span className="text-right font-semibold text-[#0f172a] dark:text-[#e8ecf3]">
            {value}
          </span>
        </div>
        {note && (
          <span className="text-right text-[12px] text-[#94a3b8] dark:text-[#7d8aa0]">
            {note}
          </span>
        )}
      </div>
    </div>
  );
}
