/**
 * PropertyPro - Rental checkout algorithms (pure, dependency-free)
 *
 * Every number the checkout shows and every gate it enforces is computed here,
 * so the sticky summary in the browser and the API that stores the application
 * cannot disagree about what was offered. The API recomputes rather than trusts
 * — but it recomputes with *this* code, which is what makes the two agree.
 *
 * Deliberately free of `server-only`, mongoose and React: the client bundle,
 * the route handler and `node:test` all import it.
 */

import {
  calculateProratedMonthlyRent,
  getMonthlyDueDate,
} from "@/lib/billing/date-algorithms";
import {
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength,
} from "@/lib/password-policy";
import { isValidPhoneNumber } from "@/lib/phone";
import type {
  CheckoutAccount,
  CheckoutCheck,
  CheckoutContext,
  CheckoutDraft,
  CheckoutLeaseTerms,
  CheckoutOccupants,
  CheckoutQuote,
  CheckoutStep,
  CheckoutStepId,
  CheckoutStepStatus,
  QuoteLine,
} from "./types";

// ---------------------------------------------------------------------------
// Offer shape
// ---------------------------------------------------------------------------

export const LEASE_TERM_OPTIONS = [
  { months: 6, label: "6 months" },
  { months: 12, label: "12 months" },
  { months: 18, label: "18 months" },
  { months: 24, label: "24 months" },
] as const;

export const DEFAULT_LEASE_TERM_MONTHS = 12;

/**
 * How far ahead a move-in can be booked. Beyond this the rent on offer is
 * guesswork and the unit is likely to be re-listed, which is why every major
 * rental platform caps the window rather than showing an open-ended date field.
 */
export const MOVE_IN_HORIZON_DAYS = 90;

export const OCCUPANT_LIMITS = {
  adults: { min: 1, max: 10 },
  children: { min: 0, max: 10 },
  pets: { min: 0, max: 5 },
} as const;

export const DEFAULT_OCCUPANTS: CheckoutOccupants = {
  adults: 1,
  children: 0,
  pets: 0,
};

/**
 * Pet deposit per animal. A flat per-pet figure is what most small operators
 * charge, and it keeps the quote honest about why the total moved when the
 * applicant adds a dog.
 */
export const PET_DEPOSIT_PER_ANIMAL = 250;

/** Applying is free unless an install says otherwise. See `quoteCheckout`. */
export const DEFAULT_APPLICATION_FEE = 0;

/** The industry "rent should be a third of income" rule. */
export const INCOME_TO_RENT_MULTIPLIER = 3;

export const MIN_APPLICANT_AGE = 18;
export const MAX_APPLICANT_AGE = 120;

// ---------------------------------------------------------------------------
// Dates
//
// The wire format is `YYYY-MM-DD` — what `<input type="date">` emits and what
// query params carry. `new Date("2026-08-01")` parses that as UTC midnight,
// which is the previous day everywhere west of Greenwich, so parsing is done by
// hand and every Date produced here is local midnight.
// ---------------------------------------------------------------------------

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseISODate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = ISO_DATE.exec(value.trim());
  if (!match) return null;

  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  // Rejects "2026-02-31", which the Date constructor would roll into March.
  if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day)
  ) {
    return null;
  }
  return date;
}

export function formatISODate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Midnight local, so date comparisons never turn on the time of day. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function daysInMonthOf(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

/**
 * The soonest the applicant can move in: today, or the day the unit frees up,
 * whichever is later. A unit listed as available from next month must not offer
 * a move-in this week.
 */
export function earliestMoveInDate(
  availableFrom: string | null | undefined,
  now: Date = new Date(),
): Date {
  const today = startOfDay(now);
  const available = parseISODate(
    // Tolerates a full ISO timestamp, which is what the listing layer stores.
    availableFrom ? availableFrom.slice(0, 10) : null,
  );
  return available && available > today ? available : today;
}

export function latestMoveInDate(now: Date = new Date()): Date {
  return addDays(startOfDay(now), MOVE_IN_HORIZON_DAYS);
}

/**
 * The end of a term that starts on `start` — the day before the calendar
 * anniversary, so a 12-month lease from Aug 1 ends Jul 31 rather than running a
 * day into month thirteen. Short months are clamped before the subtraction:
 * a 6-month term from Aug 31 ends Feb 27/28, not somewhere in March.
 */
export function calculateLeaseEndDate(start: Date, termMonths: number): Date {
  const anniversaryMonth = new Date(
    start.getFullYear(),
    start.getMonth() + termMonths,
    1,
  );
  const anniversary = getMonthlyDueDate(anniversaryMonth, start.getDate());
  return addDays(anniversary, -1);
}

/** Human date for summaries and emails — "Aug 1, 2026". */
export function formatMoveInLabel(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface MoveInWindow {
  availableFrom: string | null;
  now?: Date;
}

/**
 * Why a requested move-in date cannot be honoured, or null when it can. The
 * same function backs the picker's `min`/`max` attributes and the API's guard,
 * because `min` on an input is a hint and a hand-edited query param is not.
 */
export function validateMoveInDate(
  value: string,
  { availableFrom, now = new Date() }: MoveInWindow,
): string | null {
  const date = parseISODate(value);
  if (!date) return "Choose a move-in date";

  const earliest = earliestMoveInDate(availableFrom, now);
  if (date < earliest) {
    return `This unit is available from ${formatMoveInLabel(earliest)}`;
  }

  const latest = latestMoveInDate(now);
  if (date > latest) {
    return `Move-in must be within ${MOVE_IN_HORIZON_DAYS} days`;
  }

  return null;
}

export function isLeaseTermOffered(months: number): boolean {
  return LEASE_TERM_OPTIONS.some((option) => option.months === months);
}

/** Why the occupant counts are not acceptable, or null when they are. */
export function validateOccupants(
  occupants: CheckoutOccupants,
  { petsOk }: { petsOk: boolean },
): string | null {
  const entries = [
    ["adults", occupants.adults, OCCUPANT_LIMITS.adults] as const,
    ["children", occupants.children, OCCUPANT_LIMITS.children] as const,
    ["pets", occupants.pets, OCCUPANT_LIMITS.pets] as const,
  ];

  for (const [name, value, limit] of entries) {
    if (!Number.isInteger(value) || value < limit.min || value > limit.max) {
      return `Enter between ${limit.min} and ${limit.max} ${name}`;
    }
  }

  // The listing's own pets flag, enforced rather than merely displayed.
  if (occupants.pets > 0 && !petsOk) {
    return "This home does not allow pets";
  }

  return null;
}

/** Fractional years between a date of birth and now. */
export function ageInYears(dateOfBirth: Date, now: Date = new Date()): number {
  return (
    (startOfDay(now).getTime() - startOfDay(dateOfBirth).getTime()) /
    (365.25 * 24 * 60 * 60 * 1000)
  );
}

/**
 * Why the applicant's date of birth is unusable, or null. Mirrors the bound the
 * `Application` model and `/api/auth/register` both enforce, so the form can say
 * so before a round trip rather than after a 400.
 */
export function validateDateOfBirth(
  value: string,
  now: Date = new Date(),
): string | null {
  const date = parseISODate(value);
  if (!date) return "Enter your date of birth";

  const age = ageInYears(date, now);
  if (age < MIN_APPLICANT_AGE) {
    return `Applicants must be at least ${MIN_APPLICANT_AGE}`;
  }
  if (age > MAX_APPLICANT_AGE) {
    return "Check the date of birth";
  }
  return null;
}

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

export function isPlausibleEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/**
 * The app-wide rule, so a number the dashboard accepts is a number an applicant
 * can type here. It is loose about formatting and about country on purpose —
 * `normalizePhoneNumber` owns the stored shape.
 */
export function isPlausiblePhone(value: string): boolean {
  return isValidPhoneNumber(value);
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

export interface QuoteInput {
  monthlyRent: number;
  securityDeposit: number;
  /** ISO date. */
  moveInDate: string;
  termMonths: number;
  pets?: number;
  petDepositPerAnimal?: number;
  applicationFee?: number;
  /**
   * Charge only the occupied part of the move-in month. On by default, matching
   * the `prorationEnabled: true` every lease created through the dashboard
   * carries.
   */
  prorate?: boolean;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * What the applicant will owe, itemised.
 *
 * Note what is NOT here: nothing is charged at submit time. `dueToday` is the
 * application fee alone (zero on a default install) — rent and deposit are
 * collected when the lease is signed, which is why the CTA can honestly promise
 * "you won't be charged yet".
 */
export function quoteCheckout(input: QuoteInput): CheckoutQuote {
  const {
    monthlyRent,
    securityDeposit,
    moveInDate,
    termMonths,
    pets = 0,
    petDepositPerAnimal = PET_DEPOSIT_PER_ANIMAL,
    applicationFee = DEFAULT_APPLICATION_FEE,
    prorate = true,
  } = input;

  // A malformed date reaches here only from a hand-edited param; quote the
  // unprorated month rather than throwing inside a render.
  const start = parseISODate(moveInDate) ?? startOfDay(new Date());
  const end = calculateLeaseEndDate(start, termMonths);

  const daysInMonth = daysInMonthOf(start);
  const proratedDays = daysInMonth - start.getDate() + 1;
  const isProrated = prorate && proratedDays < daysInMonth;

  const firstMonthRent = round2(
    calculateProratedMonthlyRent(monthlyRent, start, end, start, prorate),
  );
  const petDeposit = round2(Math.max(0, pets) * petDepositPerAnimal);

  const lines: QuoteLine[] = [
    {
      id: "first-month-rent",
      label: isProrated ? "First month (prorated)" : "First month's rent",
      amount: firstMonthRent,
      note: isProrated
        ? `${proratedDays} of ${daysInMonth} days from ${formatMoveInLabel(start)}`
        : undefined,
    },
    {
      id: "security-deposit",
      label: "Security deposit",
      amount: round2(securityDeposit),
    },
  ];

  if (petDeposit > 0) {
    lines.push({
      id: "pet-deposit",
      label: `Pet deposit (${pets})`,
      amount: petDeposit,
    });
  }

  if (applicationFee > 0) {
    lines.push({
      id: "application-fee",
      label: "Application fee",
      amount: round2(applicationFee),
      note: "Charged when your application is reviewed",
    });
  }

  return {
    monthlyRent: round2(monthlyRent),
    firstMonthRent,
    isProrated,
    proratedDays: isProrated ? proratedDays : daysInMonth,
    securityDeposit: round2(securityDeposit),
    petDeposit,
    applicationFee: round2(applicationFee),
    lines,
    dueAtSigning: round2(
      lines.reduce((total, line) => total + line.amount, 0),
    ),
    dueToday: round2(applicationFee),
    leaseEndDate: formatISODate(end),
  };
}

// ---------------------------------------------------------------------------
// Affordability
//
// Not a decision — staff approve applications, not this function. It is the
// signal every screening service leads with, shown to the applicant so they
// know where they stand and stored so a reviewer does not have to do the
// arithmetic by hand.
// ---------------------------------------------------------------------------

/** Gross annual income conventionally needed for this rent. */
export function incomeRequirement(
  monthlyRent: number,
  multiplier: number = INCOME_TO_RENT_MULTIPLIER,
): number {
  return Math.round(monthlyRent * 12 * multiplier);
}

/**
 * How many times the rent the applicant's income covers, to two decimals for
 * display. 0 when either side is unknown.
 */
export function rentToIncomeRatio(
  annualIncome: number,
  monthlyRent: number,
): number {
  if (!Number.isFinite(annualIncome) || annualIncome <= 0) return 0;
  if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) return 0;
  return round2(annualIncome / (monthlyRent * 12));
}

/**
 * Compares the raw figures rather than `rentToIncomeRatio`, which is rounded
 * for display: at 2dp an income $1 short of 3x rounds to exactly 3.00 and would
 * pass a threshold it does not actually meet.
 */
export function meetsIncomeRequirement(
  annualIncome: number,
  monthlyRent: number,
  multiplier: number = INCOME_TO_RENT_MULTIPLIER,
): boolean {
  if (!Number.isFinite(annualIncome) || annualIncome <= 0) return false;
  if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) return false;
  return annualIncome >= monthlyRent * 12 * multiplier;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export const CHECKOUT_STEPS: readonly CheckoutStep[] = [
  {
    id: "account",
    title: "Your details",
    blurb: "How the property manager reaches you about this application.",
  },
  {
    id: "lease",
    title: "Lease terms",
    blurb: "When you want to move in, and who is moving in with you.",
  },
  {
    id: "profile",
    title: "About you",
    blurb: "Income, rental history and an emergency contact.",
  },
  {
    id: "review",
    title: "Review & submit",
    blurb: "Check everything over, then send it to the property manager.",
  },
] as const;

export function stepIndex(id: CheckoutStepId): number {
  const index = CHECKOUT_STEPS.findIndex((step) => step.id === id);
  return index === -1 ? 0 : index;
}

const required = (id: string, error: string | null): CheckoutCheck => ({
  id,
  kind: "required",
  error,
});

const constraint = (id: string, error: string | null): CheckoutCheck => ({
  id,
  kind: "constraint",
  error,
});

/** The blocking message, which is the first check that fails. */
const firstError = (checks: readonly CheckoutCheck[]): string | null =>
  checks.find((check) => check.error !== null)?.error ?? null;

/**
 * Step 1. A signed-in visitor's details come from their account and are
 * read-only, so there is nothing to ask and nothing to fail.
 *
 * The name is two checks carrying one message: `firstError` returns the same
 * string either way, and splitting them stops a half-typed name earning
 * nothing. The confirmation is only satisfied by a non-empty match — two blank
 * boxes are equal, and crediting that would open the step at a seventh done.
 * Blank passwords still fail on strength first, so the message never changes.
 */
function accountChecks(account: CheckoutAccount): CheckoutCheck[] {
  if (account.mode === "existing") return [];

  const bothNames = "Enter your first and last name";

  return [
    required("account.firstName", account.firstName.trim() ? null : bothNames),
    required("account.lastName", account.lastName.trim() ? null : bothNames),
    required(
      "account.email",
      isPlausibleEmail(account.email) ? null : "Enter a valid email address",
    ),
    required(
      "account.phone",
      isPlausiblePhone(account.phone) ? null : "Enter a valid phone number",
    ),
    required("account.dateOfBirth", validateDateOfBirth(account.dateOfBirth)),
    required("account.password", validatePasswordStrength(account.password)),
    required(
      "account.confirmPassword",
      account.password.length > 0 &&
        account.password === account.confirmPassword
        ? null
        : "Both passwords must match",
    ),
  ];
}

/**
 * Step 2. Occupant counts are a constraint rather than an answer: the steppers
 * arrive at 1 adult and cannot be left blank, so there is no work to credit —
 * only a rule to break by exceeding a limit or declaring a pet the listing
 * refuses. Pet details become a real question the moment a pet is declared.
 */
function leaseChecks(
  terms: CheckoutLeaseTerms,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date,
): CheckoutCheck[] {
  const checks = [
    required(
      "lease.moveInDate",
      validateMoveInDate(terms.moveInDate, {
        availableFrom: context.availableFrom,
        now,
      }),
    ),
    required(
      "lease.termMonths",
      isLeaseTermOffered(terms.termMonths) ? null : "Choose a lease term",
    ),
    constraint(
      "lease.occupants",
      validateOccupants(terms.occupants, { petsOk: context.petsOk }),
    ),
  ];

  if (terms.occupants.pets > 0) {
    checks.push(
      required(
        "lease.petDetails",
        terms.petDetails.trim() ? null : "Tell us about your pets",
      ),
    );
  }

  return checks;
}

function profileChecks(
  profile: CheckoutDraft["profile"],
): CheckoutCheck[] {
  const income = Number(profile.annualIncome);

  // The `User` model's employmentInfo subdocument requires every field once any
  // is set, so the form has to be all-or-nothing about the same three. All
  // three blank is allowed, which is why this is a constraint and not an ask.
  const employmentFields = [
    profile.employer.trim(),
    profile.position.trim(),
    profile.employmentStartDate.trim(),
  ];
  const filled = employmentFields.filter(Boolean).length;

  return [
    required(
      "profile.annualIncome",
      Number.isFinite(income) && income > 0
        ? null
        : "Enter your gross annual income",
    ),
    constraint(
      "profile.employment",
      filled > 0 && filled < employmentFields.length
        ? "Complete your employer, job title and start date"
        : null,
    ),
    required(
      "profile.currentAddress",
      profile.currentAddress.trim() ? null : "Enter your current address",
    ),
    required(
      "profile.emergencyContactName",
      profile.emergencyContactName.trim()
        ? null
        : "Enter an emergency contact name",
    ),
    required(
      "profile.emergencyContactPhone",
      isPlausiblePhone(profile.emergencyContactPhone)
        ? null
        : "Enter a valid emergency contact phone",
    ),
    constraint(
      "profile.emergencyContactEmail",
      profile.emergencyContactEmail.trim() &&
        !isPlausibleEmail(profile.emergencyContactEmail)
        ? "Enter a valid emergency contact email"
        : null,
    ),
  ];
}

function reviewChecks(consent: CheckoutDraft["consent"]): CheckoutCheck[] {
  return [
    required(
      "review.screening",
      consent.screening
        ? null
        : "Authorise the background and credit check to continue",
    ),
    required(
      "review.terms",
      consent.terms ? null : "Confirm your information is accurate",
    ),
  ];
}

/**
 * Everything a step asks for, in the order the form asks it.
 *
 * The one definition of completion. `stepError`, `isStepComplete` and
 * `stepShare` are three readings of this array and hold no rules of their own,
 * which is what stops the blocking message, the tick and the bar from ever
 * describing different drafts.
 *
 * The checks delegate to the leaf validators — `validateMoveInDate`,
 * `validateOccupants`, `validateDateOfBirth`, `validatePasswordStrength` and
 * friends — rather than restating their conditions, because the zod schemas and
 * the application service call those same leaves.
 */
export function stepChecks(
  step: CheckoutStepId,
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): readonly CheckoutCheck[] {
  switch (step) {
    case "account":
      return accountChecks(draft.account);
    case "lease":
      return leaseChecks(draft.leaseTerms, context, now);
    case "profile":
      return profileChecks(draft.profile);
    case "review":
      return reviewChecks(draft.consent);
  }
}

/**
 * Why step 1 is not done yet, or null. A signed-in visitor's details come from
 * their account and are read-only, so there is nothing to fail.
 */
export function accountStepError(account: CheckoutAccount): string | null {
  return firstError(accountChecks(account));
}

export function leaseStepError(
  terms: CheckoutLeaseTerms,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): string | null {
  return firstError(leaseChecks(terms, context, now));
}

export function profileStepError(draft: CheckoutDraft): string | null {
  return firstError(profileChecks(draft.profile));
}

export function reviewStepError(draft: CheckoutDraft): string | null {
  return firstError(reviewChecks(draft.consent));
}

/**
 * Why a step is incomplete, or null when it is done. One reading so the
 * stepper, the Continue button and the API all judge completion the same way.
 */
export function stepError(
  step: CheckoutStepId,
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): string | null {
  return firstError(stepChecks(step, draft, context, now));
}

export function isStepComplete(
  step: CheckoutStepId,
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): boolean {
  return stepError(step, draft, context, now) === null;
}

/**
 * The first step still needing attention — where a returning visitor lands, and
 * what the final submit falls back to when validation fails late. Everything
 * complete returns the last step rather than null: there is always somewhere to
 * be, and "review" is where a finished draft belongs.
 */
export function firstIncompleteStep(
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): CheckoutStepId {
  for (const step of CHECKOUT_STEPS) {
    if (!isStepComplete(step.id, draft, context, now)) return step.id;
  }
  return CHECKOUT_STEPS[CHECKOUT_STEPS.length - 1].id;
}

/**
 * How a step reads in the stepper: where it sits relative to the current step,
 * combined with whether it validates.
 *
 * The single rule both renderings of progress go through. They drifted once
 * before — the bar counted only the steps behind the visitor while the ticks
 * counted every step that happened to validate, so a blank step 1 sat next to an
 * empty bar and a ticked step 2. Deriving the count from this function is what
 * makes that class of disagreement unrepresentable rather than merely fixed.
 */
export function stepStatus(
  step: CheckoutStepId,
  currentStep: CheckoutStepId,
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
  reached: number = stepIndex(currentStep),
): CheckoutStepStatus {
  if (step === currentStep) return "current";
  // Valid but not yet reached is still ahead of the visitor. The lease step
  // arrives pre-filled from the booking card and would otherwise tick itself.
  if (stepIndex(step) > reached) return "upcoming";
  return isStepComplete(step, draft, context, now)
    ? "complete"
    : "needsAttention";
}

/**
 * How many steps the visitor has actually finished — exactly the set the stepper
 * draws a tick against, because both read `stepStatus`.
 */
export function completedStepCount(
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  currentStep: CheckoutStepId,
  now: Date = new Date(),
  reached: number = stepIndex(currentStep),
): number {
  return CHECKOUT_STEPS.filter(
    (step) =>
      stepStatus(step.id, currentStep, draft, context, now, reached) ===
      "complete",
  ).length;
}

/**
 * How much of one step is answered, 0 to 1 — its share of the progress bar.
 *
 * Required checks are the denominator, because they are the questions. A
 * *failing* constraint adds a slot it can never fill, which is what makes
 * `stepShare === 1` and `isStepComplete` the same statement: without it, an
 * employer typed without a job title would read as fully answered while the
 * step still refuses to advance — the bar and the tick disagreeing again, let
 * back in through the arithmetic.
 *
 * Nothing to answer means nothing outstanding: a signed-in visitor's details
 * step has no checks at all and is worth its full quarter on sight.
 */
export function stepShare(
  step: CheckoutStepId,
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): number {
  const checks = stepChecks(step, draft, context, now);

  let slots = 0;
  let satisfied = 0;
  for (const check of checks) {
    if (check.kind === "required") {
      slots += 1;
      if (check.error === null) satisfied += 1;
    } else if (check.error !== null) {
      slots += 1;
    }
  }

  return slots === 0 ? 1 : satisfied / slots;
}

/**
 * 0–100, for the progress bar above the stepper.
 *
 * Each step owns an equal quarter of the bar and fills it as its own questions
 * get answered, so the fill advances while a step is being typed into rather
 * than sitting frozen until Continue. The stepper's four columns are laid out
 * on the same quarters, which is what lets the fill's leading edge mean
 * something: p% of the bar is p% of the four steps' questions answered, and the
 * edge always sits inside the band of the step being filled in.
 *
 * Steps ahead of `reached` contribute nothing however valid they are — the
 * lease terms arrive pre-filled from the booking card, and crediting them would
 * open an untouched checkout at a quarter done.
 *
 * `reached` rather than the current step is what stops the bar sliding
 * backwards when someone steps back to re-read an answered step: the bar moves
 * when the visitor changes an ANSWER, never when they change their LOCATION.
 *
 * The clamp is not cosmetic. It makes `progress === 100` mean "every step is
 * complete" exactly, rather than "the rounding happened to land there" — so an
 * application that is 27/28 answers in reads 96%, and only a submittable one
 * reads 100%.
 */
export function checkoutProgress(
  draft: CheckoutDraft,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  currentStep: CheckoutStepId,
  now: Date = new Date(),
  reached: number = stepIndex(currentStep),
): number {
  const earned = CHECKOUT_STEPS.reduce(
    (total, step) =>
      total +
      (stepIndex(step.id) > reached
        ? 0
        : stepShare(step.id, draft, context, now)),
    0,
  );

  const raw = earned / CHECKOUT_STEPS.length;
  if (raw >= 1) return 100;
  if (raw <= 0) return 0;
  return Math.min(99, Math.max(1, Math.round(raw * 100)));
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** "2 adults, 1 child, 1 pet" — the booking card's occupants line. */
export function occupantsSummary(occupants: CheckoutOccupants): string {
  const parts = [plural(occupants.adults, "adult")];
  if (occupants.children > 0) {
    parts.push(
      `${occupants.children} ${occupants.children === 1 ? "child" : "children"}`,
    );
  }
  if (occupants.pets > 0) parts.push(plural(occupants.pets, "pet"));
  return parts.join(", ");
}

export function leaseTermLabel(months: number): string {
  return (
    LEASE_TERM_OPTIONS.find((option) => option.months === months)?.label ??
    `${months} months`
  );
}

// ---------------------------------------------------------------------------
// Draft <-> URL
//
// The booking card hands its pickers to the checkout page through the query
// string, so a shared or refreshed checkout URL still describes the same offer.
// Only the non-sensitive lease terms travel this way — nothing from steps 1 or 3
// ever reaches a URL.
// ---------------------------------------------------------------------------

export interface LeaseTermParams {
  moveIn: string;
  term: string;
  adults: string;
  children: string;
  pets: string;
}

export function leaseTermsToQuery(terms: CheckoutLeaseTerms): string {
  const params = new URLSearchParams({
    moveIn: terms.moveInDate,
    term: String(terms.termMonths),
    adults: String(terms.occupants.adults),
    children: String(terms.occupants.children),
    pets: String(terms.occupants.pets),
  });
  return params.toString();
}

function clampInt(raw: unknown, min: number, max: number, fallback: number) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/**
 * Lease terms from whatever arrived in the query string. Every field falls back
 * to a sensible default rather than erroring: a truncated or hand-edited link
 * should open a usable checkout, and the real gate is `leaseStepError`.
 */
export function leaseTermsFromQuery(
  params: Partial<Record<keyof LeaseTermParams, string | string[] | undefined>>,
  context: Pick<CheckoutContext, "availableFrom" | "petsOk">,
  now: Date = new Date(),
): CheckoutLeaseTerms {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

  const requested = parseISODate(first(params.moveIn));
  const earliest = earliestMoveInDate(context.availableFrom, now);
  const latest = latestMoveInDate(now);
  const moveIn =
    requested && requested >= earliest && requested <= latest
      ? requested
      : earliest;

  const termRaw = Number(first(params.term));
  const termMonths = isLeaseTermOffered(termRaw)
    ? termRaw
    : DEFAULT_LEASE_TERM_MONTHS;

  const pets = context.petsOk
    ? clampInt(
        first(params.pets),
        OCCUPANT_LIMITS.pets.min,
        OCCUPANT_LIMITS.pets.max,
        DEFAULT_OCCUPANTS.pets,
      )
    : 0;

  return {
    moveInDate: formatISODate(moveIn),
    termMonths,
    occupants: {
      adults: clampInt(
        first(params.adults),
        OCCUPANT_LIMITS.adults.min,
        OCCUPANT_LIMITS.adults.max,
        DEFAULT_OCCUPANTS.adults,
      ),
      children: clampInt(
        first(params.children),
        OCCUPANT_LIMITS.children.min,
        OCCUPANT_LIMITS.children.max,
        DEFAULT_OCCUPANTS.children,
      ),
      pets,
    },
    petDetails: "",
    vehicles: "",
  };
}

/** Everything blank, with the lease terms already resolved for this unit. */
export function emptyCheckoutDraft(
  leaseTerms: CheckoutLeaseTerms,
  account: Partial<CheckoutAccount> = {},
): CheckoutDraft {
  return {
    account: {
      mode: "new",
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      dateOfBirth: "",
      password: "",
      confirmPassword: "",
      ...account,
    },
    leaseTerms,
    profile: {
      employer: "",
      position: "",
      annualIncome: "",
      employmentStartDate: "",
      employerContact: "",
      currentAddress: "",
      currentLandlordName: "",
      currentLandlordContact: "",
      reasonForMoving: "",
      emergencyContactName: "",
      emergencyContactRelationship: "",
      emergencyContactPhone: "",
      emergencyContactEmail: "",
      additionalNotes: "",
    },
    consent: { screening: false, terms: false },
  };
}

export { PASSWORD_MIN_LENGTH };
