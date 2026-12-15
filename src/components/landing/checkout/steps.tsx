"use client";

import Link from "next/link";
import { CheckCircle2, ChevronDown, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/listings/types";
import {
  LEASE_TERM_OPTIONS,
  OCCUPANT_LIMITS,
  PASSWORD_MIN_LENGTH,
  earliestMoveInDate,
  formatISODate,
  formatMoveInLabel,
  incomeRequirement,
  latestMoveInDate,
  leaseTermLabel,
  meetsIncomeRequirement,
  occupantsSummary,
  parseISODate,
  rentToIncomeRatio,
} from "@/lib/checkout/checkout-algorithms";
import type {
  CheckoutContext,
  CheckoutDraft,
  CheckoutQuote,
} from "@/lib/checkout/types";
import {
  Checkbox,
  Field,
  SectionHeading,
  SelectInput,
  Stepper,
  TextArea,
  TextInput,
} from "./fields";

/**
 * The four checkout steps.
 *
 * Every one takes the whole draft and a single `patch` updater rather than a
 * dozen individual callbacks: the completion rules in `checkout-algorithms`
 * read the draft as a whole, so the components that edit it do too.
 */

export type DraftPatch = (patch: Partial<CheckoutDraft>) => void;

interface StepProps {
  draft: CheckoutDraft;
  patch: DraftPatch;
  context: CheckoutContext;
  quote: CheckoutQuote;
}

// ---------------------------------------------------------------------------
// Step 1 — Your details
// ---------------------------------------------------------------------------

export function AccountStep({
  draft,
  patch,
  signInHref,
}: StepProps & { signInHref: string }) {
  const { account } = draft;
  const setAccount = (values: Partial<CheckoutDraft["account"]>) =>
    patch({ account: { ...account, ...values } });

  // Signed in: the account is the source of truth, so this is a confirmation
  // rather than a form. Editing a name here would silently disagree with the
  // profile the dashboard shows.
  if (account.mode === "existing") {
    return (
      <div className="flex flex-col gap-6">
        <SectionHeading
          title="Your details"
          blurb="Taken from your account — the property manager will use these to reach you."
        />

        <div className="flex flex-col gap-4 rounded-[16px] border border-[#e4e7ec] bg-[#f9fafb] p-5 dark:border-[#232c3d] dark:bg-[#0f1622]">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#039855] dark:text-[#6ce9a6]">
            <CheckCircle2 className="size-4" />
            Signed in
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <ReadOnlyPair label="Name" value={`${account.firstName} ${account.lastName}`.trim()} />
            <ReadOnlyPair label="Email" value={account.email} />
            <ReadOnlyPair label="Phone" value={account.phone || "Not on file"} />
            <ReadOnlyPair
              label="Date of birth"
              value={
                parseISODate(account.dateOfBirth)
                  ? formatMoveInLabel(parseISODate(account.dateOfBirth)!)
                  : "Not on file"
              }
            />
          </dl>
          <p className="text-[12.5px] leading-[1.5] text-[#667085] dark:text-[#8b97ab]">
            Something out of date? Update it in your dashboard profile — this
            application will use whatever your account holds when you submit.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading
        title="Your details"
        blurb="We'll create your account as part of this application, so you don't have to sign up separately."
      />

      <p className="text-[13.5px] text-[#475467] dark:text-[#9aa7bd]">
        Already have an account?{" "}
        <Link
          href={signInHref}
          className="font-semibold text-[#1a56ff] underline-offset-2 hover:underline dark:text-[#7c9bff]"
        >
          Sign in
        </Link>{" "}
        and we&apos;ll bring you straight back here.
      </p>

      <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
        <Field label="First name" required>
          <TextInput
            required
            autoComplete="given-name"
            value={account.firstName}
            onChange={(event) => setAccount({ firstName: event.target.value })}
            placeholder="First name"
          />
        </Field>
        <Field label="Last name" required>
          <TextInput
            required
            autoComplete="family-name"
            value={account.lastName}
            onChange={(event) => setAccount({ lastName: event.target.value })}
            placeholder="Last name"
          />
        </Field>
      </div>

      <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
        <Field label="Email address" required>
          <TextInput
            required
            type="email"
            autoComplete="email"
            value={account.email}
            onChange={(event) => setAccount({ email: event.target.value })}
            placeholder="you@example.com"
          />
        </Field>
        <Field label="Phone" required>
          <TextInput
            required
            type="tel"
            autoComplete="tel"
            value={account.phone}
            onChange={(event) => setAccount({ phone: event.target.value })}
            placeholder="(555) 010-9999"
          />
        </Field>
      </div>

      <Field
        label="Date of birth"
        required
        hint="Applicants must be 18 or older."
        className="sm:max-w-[260px]"
      >
        <TextInput
          required
          type="date"
          autoComplete="bday"
          value={account.dateOfBirth}
          onChange={(event) => setAccount({ dateOfBirth: event.target.value })}
        />
      </Field>

      <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
        <Field
          label="Password"
          required
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        >
          <TextInput
            required
            type="password"
            autoComplete="new-password"
            value={account.password}
            onChange={(event) => setAccount({ password: event.target.value })}
            placeholder="Create a password"
          />
        </Field>
        <Field label="Confirm password" required>
          <TextInput
            required
            type="password"
            autoComplete="new-password"
            value={account.confirmPassword}
            onChange={(event) =>
              setAccount({ confirmPassword: event.target.value })
            }
            placeholder="Repeat your password"
          />
        </Field>
      </div>
    </div>
  );
}

function ReadOnlyPair({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[12px] font-semibold uppercase tracking-wide text-[#98a2b3] dark:text-[#7d8aa0]">
        {label}
      </dt>
      <dd className="text-[14.5px] text-[#101828] dark:text-[#e8ecf3]">
        {value || "—"}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 2 — Lease terms
// ---------------------------------------------------------------------------

export function LeaseTermsStep({ draft, patch, context, quote }: StepProps) {
  const { leaseTerms } = draft;
  const setTerms = (values: Partial<CheckoutDraft["leaseTerms"]>) =>
    patch({ leaseTerms: { ...leaseTerms, ...values } });
  const setOccupants = (values: Partial<CheckoutDraft["leaseTerms"]["occupants"]>) =>
    setTerms({ occupants: { ...leaseTerms.occupants, ...values } });

  const earliest = earliestMoveInDate(context.availableFrom);
  const latest = latestMoveInDate();
  const leaseEnd = parseISODate(quote.leaseEndDate);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading
        title="Lease terms"
        blurb="When you'd like to move in, and who is moving in with you."
      />

      <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
        <Field
          label="Move-in date"
          required
          hint={`Earliest ${formatMoveInLabel(earliest)}`}
        >
          <TextInput
            required
            type="date"
            value={leaseTerms.moveInDate}
            min={formatISODate(earliest)}
            max={formatISODate(latest)}
            onChange={(event) => setTerms({ moveInDate: event.target.value })}
          />
        </Field>
        <Field
          label="Lease term"
          required
          hint={leaseEnd ? `Ends ${formatMoveInLabel(leaseEnd)}` : undefined}
        >
          <div className="relative">
            <SelectInput
              value={leaseTerms.termMonths}
              onChange={(event) =>
                setTerms({ termMonths: Number(event.target.value) })
              }
            >
              {LEASE_TERM_OPTIONS.map((option) => (
                <option key={option.months} value={option.months}>
                  {option.label}
                </option>
              ))}
            </SelectInput>
            <ChevronDown className="pointer-events-none absolute right-[14px] top-1/2 size-3.5 -translate-y-1/2 text-[#98a2b3] dark:text-[#7d8aa0]" />
          </div>
        </Field>
      </div>

      {quote.isProrated && (
        <Callout tone="info">
          Moving in on the {ordinalDay(parseISODate(leaseTerms.moveInDate))}{" "}
          means your first month is prorated — {formatPrice(quote.firstMonthRent)}{" "}
          instead of {formatPrice(quote.monthlyRent)}. Full rent starts the month
          after.
        </Callout>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stepper
          label="Adults"
          value={leaseTerms.occupants.adults}
          min={OCCUPANT_LIMITS.adults.min}
          max={OCCUPANT_LIMITS.adults.max}
          onChange={(adults) => setOccupants({ adults })}
        />
        <Stepper
          label="Children"
          value={leaseTerms.occupants.children}
          min={OCCUPANT_LIMITS.children.min}
          max={OCCUPANT_LIMITS.children.max}
          onChange={(children) => setOccupants({ children })}
        />
        <Stepper
          label="Pets"
          value={leaseTerms.occupants.pets}
          min={OCCUPANT_LIMITS.pets.min}
          max={context.petsOk ? OCCUPANT_LIMITS.pets.max : 0}
          disabled={!context.petsOk}
          onChange={(pets) => setOccupants({ pets })}
          hint={context.petsOk ? undefined : "This home doesn't allow pets"}
        />
      </div>

      {leaseTerms.occupants.pets > 0 && (
        <Field
          label="Tell us about your pets"
          required
          hint={`A pet deposit of ${formatPrice(quote.petDeposit)} applies.`}
        >
          <TextArea
            required
            rows={3}
            value={leaseTerms.petDetails}
            onChange={(event) => setTerms({ petDetails: event.target.value })}
            placeholder="Breed, weight, age — e.g. one 12kg beagle, 4 years old, neutered"
          />
        </Field>
      )}

      <Field
        label="Vehicles"
        hint="Optional — helps the property manager sort out parking."
      >
        <TextArea
          rows={2}
          value={leaseTerms.vehicles}
          onChange={(event) => setTerms({ vehicles: event.target.value })}
          placeholder="e.g. 2019 Honda Civic, plate ABC-1234"
        />
      </Field>
    </div>
  );
}

/** "16th", "1st", "22nd" — the day of the month, for the proration note. */
function ordinalDay(date: Date | null): string {
  if (!date) return "";
  const day = date.getDate();
  // 11th/12th/13th are the exceptions the mod-10 rule alone gets wrong.
  const suffix =
    day % 100 >= 11 && day % 100 <= 13
      ? "th"
      : ["th", "st", "nd", "rd"][day % 10] ?? "th";
  return `${day}${suffix}`;
}

// ---------------------------------------------------------------------------
// Step 3 — About you
// ---------------------------------------------------------------------------

export function ApplicantStep({ draft, patch, context }: StepProps) {
  const { profile } = draft;
  const setProfile = (values: Partial<CheckoutDraft["profile"]>) =>
    patch({ profile: { ...profile, ...values } });

  const income = Number(profile.annualIncome);
  const hasIncome = Number.isFinite(income) && income > 0;
  const ratio = rentToIncomeRatio(income, context.rent);
  const passes = meetsIncomeRequirement(income, context.rent);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <SectionHeading
          title="Income & employment"
          blurb="Property managers check that rent is comfortably affordable before offering a lease."
        />

        <Field
          label="Gross annual income"
          required
          hint={`Homes at ${formatPrice(context.rent)}/month usually ask for ${formatPrice(
            incomeRequirement(context.rent),
          )} a year or more.`}
          className="sm:max-w-[320px]"
        >
          <TextInput
            required
            type="number"
            min={0}
            step={1000}
            inputMode="numeric"
            value={profile.annualIncome}
            onChange={(event) => setProfile({ annualIncome: event.target.value })}
            placeholder="e.g. 72000"
          />
        </Field>

        {hasIncome && (
          <Callout tone={passes ? "success" : "warning"}>
            {passes ? (
              <>
                Your income covers <strong>{ratio}x</strong> the annual rent —
                comfortably above the usual 3x guideline.
              </>
            ) : (
              <>
                Your income covers <strong>{ratio}x</strong> the annual rent,
                below the usual 3x guideline. You can still apply — a guarantor,
                savings or a strong rental history often make the difference.
              </>
            )}
          </Callout>
        )}

        <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
          <Field label="Employer">
            <TextInput
              autoComplete="organization"
              value={profile.employer}
              onChange={(event) => setProfile({ employer: event.target.value })}
              placeholder="Where you work"
            />
          </Field>
          <Field label="Job title">
            <TextInput
              autoComplete="organization-title"
              value={profile.position}
              onChange={(event) => setProfile({ position: event.target.value })}
              placeholder="Your role"
            />
          </Field>
        </div>

        <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
          <Field
            label="Started this job"
            hint="Fill in all three employment fields, or leave them all blank."
          >
            <TextInput
              type="date"
              value={profile.employmentStartDate}
              onChange={(event) =>
                setProfile({ employmentStartDate: event.target.value })
              }
            />
          </Field>
          <Field label="Employer contact">
            <TextInput
              value={profile.employerContact}
              onChange={(event) =>
                setProfile({ employerContact: event.target.value })
              }
              placeholder="Phone or email for verification"
            />
          </Field>
        </div>
      </div>

      <div className="flex flex-col gap-6 border-t border-[#e4e7ec] pt-8 dark:border-[#232c3d]">
        <SectionHeading
          title="Where you live now"
          blurb="Your current address and, if you rent, who your landlord is."
        />

        <Field label="Current address" required>
          <TextArea
            required
            rows={2}
            autoComplete="street-address"
            value={profile.currentAddress}
            onChange={(event) =>
              setProfile({ currentAddress: event.target.value })
            }
            placeholder="Street, city, state, ZIP"
          />
        </Field>

        <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
          <Field label="Current landlord">
            <TextInput
              value={profile.currentLandlordName}
              onChange={(event) =>
                setProfile({ currentLandlordName: event.target.value })
              }
              placeholder="Name — leave blank if you own"
            />
          </Field>
          <Field label="Landlord contact">
            <TextInput
              value={profile.currentLandlordContact}
              onChange={(event) =>
                setProfile({ currentLandlordContact: event.target.value })
              }
              placeholder="Phone or email"
            />
          </Field>
        </div>

        <Field label="Why are you moving?">
          <TextArea
            rows={2}
            value={profile.reasonForMoving}
            onChange={(event) =>
              setProfile({ reasonForMoving: event.target.value })
            }
            placeholder="Optional, but it helps your application"
          />
        </Field>
      </div>

      <div className="flex flex-col gap-6 border-t border-[#e4e7ec] pt-8 dark:border-[#232c3d]">
        <SectionHeading
          title="Emergency contact"
          blurb="Someone we can reach if we can't reach you."
        />

        <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
          <Field label="Full name" required>
            <TextInput
              required
              value={profile.emergencyContactName}
              onChange={(event) =>
                setProfile({ emergencyContactName: event.target.value })
              }
              placeholder="Their name"
            />
          </Field>
          <Field label="Relationship">
            <TextInput
              value={profile.emergencyContactRelationship}
              onChange={(event) =>
                setProfile({ emergencyContactRelationship: event.target.value })
              }
              placeholder="e.g. Sister"
            />
          </Field>
        </div>

        <div className="flex flex-col gap-5 sm:flex-row sm:gap-4">
          <Field label="Phone" required>
            <TextInput
              required
              type="tel"
              value={profile.emergencyContactPhone}
              onChange={(event) =>
                setProfile({ emergencyContactPhone: event.target.value })
              }
              placeholder="(555) 010-1111"
            />
          </Field>
          <Field label="Email">
            <TextInput
              type="email"
              value={profile.emergencyContactEmail}
              onChange={(event) =>
                setProfile({ emergencyContactEmail: event.target.value })
              }
              placeholder="Optional"
            />
          </Field>
        </div>

        <Field label="Anything else the property manager should know?">
          <TextArea
            rows={3}
            value={profile.additionalNotes}
            onChange={(event) =>
              setProfile({ additionalNotes: event.target.value })
            }
            placeholder="Optional"
          />
        </Field>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 4 — Review & submit
// ---------------------------------------------------------------------------

export function ReviewStep({
  draft,
  patch,
  context,
  quote,
  onEditStep,
}: StepProps & { onEditStep: (step: "account" | "lease" | "profile") => void }) {
  const { account, leaseTerms, profile, consent } = draft;
  const moveIn = parseISODate(leaseTerms.moveInDate);
  const income = Number(profile.annualIncome);

  return (
    <div className="flex flex-col gap-8">
      <SectionHeading
        title="Review & submit"
        blurb="Check it over, then send it to the property manager."
      />

      <ReviewBlock title="Your details" onEdit={() => onEditStep("account")}>
        <ReviewRow label="Name" value={`${account.firstName} ${account.lastName}`.trim()} />
        <ReviewRow label="Email" value={account.email} />
        <ReviewRow label="Phone" value={account.phone} />
      </ReviewBlock>

      <ReviewBlock title="Lease terms" onEdit={() => onEditStep("lease")}>
        <ReviewRow label="Home" value={`${context.unitLabel} — ${context.propertyName}`} />
        <ReviewRow
          label="Move in"
          value={moveIn ? formatMoveInLabel(moveIn) : "—"}
        />
        <ReviewRow label="Term" value={leaseTermLabel(leaseTerms.termMonths)} />
        <ReviewRow label="Occupants" value={occupantsSummary(leaseTerms.occupants)} />
        {leaseTerms.petDetails && (
          <ReviewRow label="Pets" value={leaseTerms.petDetails} />
        )}
        {leaseTerms.vehicles && (
          <ReviewRow label="Vehicles" value={leaseTerms.vehicles} />
        )}
      </ReviewBlock>

      <ReviewBlock title="About you" onEdit={() => onEditStep("profile")}>
        <ReviewRow
          label="Annual income"
          value={Number.isFinite(income) && income > 0 ? formatPrice(income) : "—"}
        />
        {profile.employer && (
          <ReviewRow
            label="Employment"
            value={`${profile.position} at ${profile.employer}`}
          />
        )}
        <ReviewRow label="Current address" value={profile.currentAddress} />
        <ReviewRow
          label="Emergency contact"
          value={`${profile.emergencyContactName} — ${profile.emergencyContactPhone}`}
        />
      </ReviewBlock>

      <div className="flex flex-col gap-4 rounded-[16px] border border-[#e4e7ec] bg-[#f9fafb] p-5 dark:border-[#232c3d] dark:bg-[#0f1622]">
        <Checkbox
          checked={consent.screening}
          onChange={(screening) => patch({ consent: { ...consent, screening } })}
        >
          I authorise the property manager to run a credit, background and
          eviction-history check as part of reviewing this application.
        </Checkbox>
        <Checkbox
          checked={consent.terms}
          onChange={(terms) => patch({ consent: { ...consent, terms } })}
        >
          Everything I&apos;ve entered is accurate to the best of my knowledge. I
          understand submitting this application does not reserve the home and
          does not charge me — {formatPrice(quote.dueAtSigning)} becomes payable
          only if a lease is offered and signed.
        </Checkbox>
      </div>
    </div>
  );
}

function ReviewBlock({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-[15px] font-bold text-[#101828] dark:text-[#e8ecf3]">
          {title}
        </h3>
        <button
          type="button"
          onClick={onEdit}
          className="text-[13.5px] font-semibold text-[#1a56ff] underline-offset-2 hover:underline dark:text-[#7c9bff]"
        >
          Edit
        </button>
      </div>
      <dl className="flex flex-col gap-2 rounded-[16px] border border-[#e4e7ec] p-4 dark:border-[#232c3d]">
        {children}
      </dl>
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="shrink-0 text-[13.5px] text-[#667085] dark:text-[#8b97ab]">
        {label}
      </dt>
      <dd className="whitespace-pre-line text-[14px] text-[#101828] sm:text-right dark:text-[#e8ecf3]">
        {value || "—"}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Callout({
  tone,
  children,
}: {
  tone: "info" | "success" | "warning";
  children: React.ReactNode;
}) {
  const tones = {
    info: {
      icon: Info,
      className:
        "bg-[#eff8ff] text-[#175cd3] dark:bg-[#102a4c] dark:text-[#84caff]",
    },
    success: {
      icon: CheckCircle2,
      className:
        "bg-[#ecfdf3] text-[#027a48] dark:bg-[#0d2b1e] dark:text-[#6ce9a6]",
    },
    warning: {
      icon: TriangleAlert,
      className:
        "bg-[#fffaeb] text-[#b54708] dark:bg-[#3a2a0d] dark:text-[#fec84b]",
    },
  } as const;

  const { icon: Icon, className } = tones[tone];

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[14px] px-4 py-3 text-[13.5px] leading-[1.55]",
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}
