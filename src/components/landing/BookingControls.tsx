"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronDown, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/listings/types";
import {
  LEASE_TERM_OPTIONS,
  OCCUPANT_LIMITS,
  PET_DEPOSIT_PER_ANIMAL,
  DEFAULT_LEASE_TERM_MONTHS,
  DEFAULT_OCCUPANTS,
  earliestMoveInDate,
  formatISODate,
  latestMoveInDate,
  leaseTermsToQuery,
  occupantsSummary,
  quoteCheckout,
} from "@/lib/checkout/checkout-algorithms";
import type { CheckoutLeaseTerms } from "@/lib/checkout/types";
import { fontOutfit } from "./fonts-extra";

/**
 * The booking card's interactive half.
 *
 * These three pickers used to be static strings — "Aug 1, 2026", "12 months",
 * "2 adults, 1 child" — rendered whatever the listing actually offered. They
 * are now the real thing: the choices drive the signing total live and travel
 * to the checkout in the query string, so the page a visitor lands on is the
 * one they configured here.
 *
 * Split out of `listing-detail-parts` so the card itself stays a server
 * component and only this island ships to the browser.
 */
export function BookingControls({
  propertyId,
  unitId,
  rent,
  deposit,
  availableFrom,
  petsOk,
  ctaLabel,
  totalLabel,
}: {
  propertyId: string;
  /**
   * The unit being booked. Absent on a single-unit property page, where the
   * card names the property — the checkout shortcut resolves the sole unit.
   */
  unitId?: string;
  rent: number;
  deposit: number;
  availableFrom: string | null;
  petsOk: boolean;
  ctaLabel: string;
  totalLabel: string;
}) {
  const earliest = useMemo(
    () => earliestMoveInDate(availableFrom),
    [availableFrom],
  );
  const latest = useMemo(() => latestMoveInDate(), []);

  const [terms, setTerms] = useState<CheckoutLeaseTerms>(() => ({
    moveInDate: formatISODate(earliest),
    termMonths: DEFAULT_LEASE_TERM_MONTHS,
    occupants: DEFAULT_OCCUPANTS,
    petDetails: "",
    vehicles: "",
  }));

  const quote = useMemo(
    () =>
      quoteCheckout({
        monthlyRent: rent,
        securityDeposit: deposit,
        moveInDate: terms.moveInDate,
        termMonths: terms.termMonths,
        pets: terms.occupants.pets,
        petDepositPerAnimal: PET_DEPOSIT_PER_ANIMAL,
      }),
    [rent, deposit, terms],
  );

  const checkoutHref = `/properties/${propertyId}${
    unitId ? `/units/${unitId}` : ""
  }/checkout?${leaseTermsToQuery(terms)}`;

  const setOccupants = (
    values: Partial<CheckoutLeaseTerms["occupants"]>,
  ) =>
    setTerms((previous) => ({
      ...previous,
      occupants: { ...previous.occupants, ...values },
    }));

  return (
    <>
      <div className="flex flex-wrap gap-x-4 gap-y-5">
        <Control label="Move In" className="w-[calc(50%-8px)]">
          <div className="relative">
            <input
              type="date"
              value={terms.moveInDate}
              min={formatISODate(earliest)}
              max={formatISODate(latest)}
              onChange={(event) =>
                setTerms((previous) => ({
                  ...previous,
                  moveInDate: event.target.value,
                }))
              }
              className={cn(controlClass, "pr-9")}
              aria-label="Move-in date"
            />
            <CalendarDays className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-[#64748b] dark:text-[#9aa7bd]" />
          </div>
        </Control>

        <Control label="Lease Term" className="w-[calc(50%-8px)]">
          <div className="relative">
            <select
              value={terms.termMonths}
              onChange={(event) =>
                setTerms((previous) => ({
                  ...previous,
                  termMonths: Number(event.target.value),
                }))
              }
              className={cn(controlClass, "cursor-pointer appearance-none pr-9")}
              aria-label="Lease term"
            >
              {LEASE_TERM_OPTIONS.map((option) => (
                <option key={option.months} value={option.months}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-[#64748b] dark:text-[#9aa7bd]" />
          </div>
        </Control>

        <Control label="Occupants" className="w-full">
          <details className="group relative">
            <summary
              className={cn(
                controlClass,
                "flex cursor-pointer list-none items-center justify-between",
              )}
            >
              {occupantsSummary(terms.occupants)}
              <ChevronDown className="size-4 shrink-0 text-[#64748b] transition-transform group-open:rotate-180 dark:text-[#9aa7bd]" />
            </summary>
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-20 flex flex-col gap-3 rounded-[12px] border border-[#e2e8f0] bg-white p-4 shadow-lg dark:border-[#2d374b] dark:bg-[#111826]">
              <OccupantRow
                label="Adults"
                value={terms.occupants.adults}
                min={OCCUPANT_LIMITS.adults.min}
                max={OCCUPANT_LIMITS.adults.max}
                onChange={(adults) => setOccupants({ adults })}
              />
              <OccupantRow
                label="Children"
                value={terms.occupants.children}
                min={OCCUPANT_LIMITS.children.min}
                max={OCCUPANT_LIMITS.children.max}
                onChange={(children) => setOccupants({ children })}
              />
              <OccupantRow
                label="Pets"
                value={terms.occupants.pets}
                min={OCCUPANT_LIMITS.pets.min}
                // A no-pets home offers no pet count rather than accepting one
                // the checkout would then refuse.
                max={petsOk ? OCCUPANT_LIMITS.pets.max : 0}
                disabled={!petsOk}
                onChange={(pets) => setOccupants({ pets })}
              />
              {!petsOk && (
                <p className="text-[12px] text-[#94a3b8] dark:text-[#7d8aa0]">
                  This home doesn&apos;t allow pets.
                </p>
              )}
            </div>
          </details>
        </Control>
      </div>

      <div className="flex flex-col gap-3 text-[14px]">
        <p className="font-bold uppercase text-[#0f172a] dark:text-[#e8ecf3]">
          Lease Terms
        </p>
        {quote.lines.map((line) => (
          <div
            key={line.id}
            className="flex items-start justify-between gap-4"
          >
            <span className="text-[#64748b] dark:text-[#9aa7bd]">
              {line.label}
            </span>
            <span className="text-right font-semibold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]">
              {formatPrice(line.amount)}
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-5">
        <div className="flex items-baseline justify-between border-t border-[#e2e8f0] pt-5 dark:border-[#232c3d]">
          <span className="text-[16px] font-semibold text-[#0f172a] dark:text-[#e8ecf3]">
            {totalLabel}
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
        <Link
          href={checkoutHref}
          className="flex items-center justify-center rounded-[8px] bg-[#1e293b] px-6 py-3.5 text-[15px] font-semibold text-white transition-colors hover:bg-[#0f172a] dark:bg-white dark:text-[#0b0f17] dark:hover:bg-[#dbe2ee]"
        >
          {ctaLabel}
        </Link>
        <p className="text-center text-[12px] text-[#64748b] dark:text-[#9aa7bd]">
          You won&apos;t be charged yet
        </p>
      </div>
    </>
  );
}

const controlClass =
  "w-full rounded-[8px] border border-[#e2e8f0] bg-transparent p-3 text-[14px] text-[#0f172a] outline-none transition-colors hover:bg-[#f8fafc] focus:border-[#1e293b] dark:border-[#2d374b] dark:text-[#e8ecf3] dark:hover:bg-[#1a2333] dark:focus:border-[#e8ecf3]";

function Control({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <span className="text-[12px] font-semibold uppercase text-[#64748b] dark:text-[#9aa7bd]">
        {label}
      </span>
      {children}
    </div>
  );
}

function OccupantRow({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  disabled?: boolean;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-2 text-[14px] text-[#0f172a] dark:text-[#e8ecf3]">
        <Users className="size-4 text-[#94a3b8] dark:text-[#7d8aa0]" />
        {label}
      </span>
      <span className="flex items-center gap-1">
        <RoundButton
          label={`Fewer ${label.toLowerCase()}`}
          onClick={() => onChange(clamp(value - 1))}
          disabled={disabled || value <= min}
        >
          −
        </RoundButton>
        <span className="min-w-6 text-center text-[14px] font-semibold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]">
          {value}
        </span>
        <RoundButton
          label={`More ${label.toLowerCase()}`}
          onClick={() => onChange(clamp(value + 1))}
          disabled={disabled || value >= max}
        >
          +
        </RoundButton>
      </span>
    </div>
  );
}

function RoundButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-7 items-center justify-center rounded-full border border-[#e2e8f0] text-[14px] leading-none text-[#475467] transition-colors hover:bg-[#f2f4f7] disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#2d374b] dark:text-[#9aa7bd] dark:hover:bg-[#1a2333]"
    >
      {children}
    </button>
  );
}
