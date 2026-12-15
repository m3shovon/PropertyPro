"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  Loader2,
  PartyPopper,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CHECKOUT_STEPS,
  PET_DEPOSIT_PER_ANIMAL,
  checkoutProgress,
  isStepComplete,
  quoteCheckout,
  stepError,
  stepIndex,
  stepShare,
  stepStatus,
} from "@/lib/checkout/checkout-algorithms";
import type {
  CheckoutContext,
  CheckoutDraft,
  CheckoutStepId,
  CheckoutStepStatus,
  CheckoutSubmitResult,
} from "@/lib/checkout/types";
import { fontDM } from "../fonts";
import { fontJakarta, fontOutfit } from "../fonts-extra";
import { CheckoutSummary } from "./CheckoutSummary";
import { FormError } from "./fields";
import {
  AccountStep,
  ApplicantStep,
  LeaseTermsStep,
  ReviewStep,
} from "./steps";

/**
 * The rental checkout.
 *
 * Owns one piece of state — the draft — and derives everything else from it:
 * which step you are on, what it costs, whether Continue is allowed. The rules
 * all live in `checkout-algorithms`, which the API also runs, so a draft this
 * component considers complete is one the server will accept.
 *
 * Success is rendered in place rather than by navigating: the confirmation
 * carries the applicant's name and reference, and neither belongs in a URL.
 */
export function CheckoutClient({
  context,
  initialDraft,
  signInHref,
  backHref,
}: {
  context: CheckoutContext;
  /** Server-built: lease terms from the query string, account from the session. */
  initialDraft: CheckoutDraft;
  /** Sign-in, with a callbackUrl that returns to this exact checkout. */
  signInHref: string;
  /** The listing this checkout came from. */
  backHref: string;
}) {
  const [draft, setDraft] = useState<CheckoutDraft>(initialDraft);
  const [current, setCurrent] = useState<CheckoutStepId>("account");
  /**
   * Furthest step reached, which only ever grows. Going back to fix something
   * must not lock the steps in front of you — you got there once, and making
   * you press Continue through them again to return is busywork.
   */
  const [reached, setReached] = useState(0);
  /** Set once Continue is pressed, so errors appear on demand, not while typing. */
  const [showErrors, setShowErrors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);
  const [result, setResult] = useState<CheckoutSubmitResult | null>(null);

  const patch = useCallback((values: Partial<CheckoutDraft>) => {
    setDraft((previous) => ({ ...previous, ...values }));
    setShowErrors(false);
    setSubmitError(null);
  }, []);

  const quote = useMemo(
    () =>
      quoteCheckout({
        monthlyRent: context.rent,
        securityDeposit: context.deposit,
        moveInDate: draft.leaseTerms.moveInDate,
        termMonths: draft.leaseTerms.termMonths,
        pets: draft.leaseTerms.occupants.pets,
        petDepositPerAnimal: PET_DEPOSIT_PER_ANIMAL,
      }),
    [context.rent, context.deposit, draft.leaseTerms],
  );

  const currentError = stepError(current, draft, context);
  // `undefined` for `now` so the default applies; `reached` is what stops the
  // bar sliding back when someone steps back to re-read an answered step.
  const progress = checkoutProgress(draft, context, current, undefined, reached);
  const index = stepIndex(current);
  const isLast = index === CHECKOUT_STEPS.length - 1;

  const goTo = (step: CheckoutStepId) => {
    setCurrent(step);
    setReached((furthest) => Math.max(furthest, stepIndex(step)));
    setShowErrors(false);
    setSubmitError(null);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleContinue = () => {
    if (currentError) {
      setShowErrors(true);
      return;
    }
    if (!isLast) {
      goTo(CHECKOUT_STEPS[index + 1].id);
      return;
    }
    void submit();
  };

  const submit = async () => {
    // Re-check every step, not just this one: a visitor can jump back from
    // Review, empty a required field and jump forward again.
    const incomplete = CHECKOUT_STEPS.find(
      (step) => !isStepComplete(step.id, draft, context),
    );
    if (incomplete) {
      setShowErrors(true);
      goTo(incomplete.id);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setEmailTaken(false);

    try {
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(draft, context)),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        if (payload?.code === "email_taken") setEmailTaken(true);
        throw new Error(
          payload?.error ||
            payload?.message ||
            "We couldn't send that just now. Please try again.",
        );
      }

      setResult(payload.data as CheckoutSubmitResult);
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "We couldn't send that just now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    return (
      <Confirmation
        result={result}
        context={context}
        firstName={draft.account.firstName}
      />
    );
  }

  return (
    <div className={cn(fontDM, "flex flex-col gap-8")}>
      <div className="flex flex-col gap-3">
        <Link
          href={backHref}
          className="flex w-fit items-center gap-1 text-[14px] font-semibold text-[#64748b] transition-colors hover:text-[#0f172a] dark:text-[#9aa7bd] dark:hover:text-[#e8ecf3]"
        >
          <ChevronLeft className="size-4" />
          Back to {context.unitLabel}
        </Link>
        <h1
          className={cn(
            fontOutfit,
            "text-[28px] font-bold text-[#0f172a] dark:text-[#e8ecf3]",
          )}
        >
          Apply for {context.unitLabel}
        </h1>
        <p className="text-[16px] text-[#64748b] dark:text-[#9aa7bd]">
          {context.propertyName} · {context.address}
        </p>
      </div>

      <div className="flex flex-col items-start gap-10 lg:flex-row lg:gap-12">
        <div className="flex min-w-0 flex-1 flex-col gap-8">
          <StepIndicator
            progress={progress}
            reached={reached}
            onSelect={goTo}
            statusOf={(step) =>
              stepStatus(step, current, draft, context, undefined, reached)
            }
            shareOf={(step) => stepShare(step, draft, context)}
          />

          <div className="rounded-[24px] bg-white p-6 drop-shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none sm:p-8">
            {current === "account" && (
              <AccountStep
                draft={draft}
                patch={patch}
                context={context}
                quote={quote}
                signInHref={signInHref}
              />
            )}
            {current === "lease" && (
              <LeaseTermsStep
                draft={draft}
                patch={patch}
                context={context}
                quote={quote}
              />
            )}
            {current === "profile" && (
              <ApplicantStep
                draft={draft}
                patch={patch}
                context={context}
                quote={quote}
              />
            )}
            {current === "review" && (
              <ReviewStep
                draft={draft}
                patch={patch}
                context={context}
                quote={quote}
                onEditStep={goTo}
              />
            )}

            <div className="mt-8 flex flex-col gap-4">
              {showErrors && <FormError message={currentError} />}
              {submitError && (
                <div className="flex flex-col gap-2">
                  <FormError message={submitError} />
                  {emailTaken && (
                    <Link
                      href={signInHref}
                      className="text-[13.5px] font-semibold text-[#1a56ff] underline-offset-2 hover:underline dark:text-[#7c9bff]"
                    >
                      Sign in and come back to finish this application →
                    </Link>
                  )}
                </div>
              )}

              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                {index > 0 ? (
                  <button
                    type="button"
                    onClick={() => goTo(CHECKOUT_STEPS[index - 1].id)}
                    disabled={submitting}
                    className="flex items-center justify-center gap-2 rounded-full border border-[#d0d5dd] px-6 py-3 text-[14px] font-semibold text-[#101828] transition-colors hover:bg-[#f8fafc] disabled:opacity-60 dark:border-[#2d374b] dark:text-[#e8ecf3] dark:hover:bg-[#1a2333]"
                  >
                    <ArrowLeft className="size-4" />
                    Back
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="button"
                  onClick={handleContinue}
                  disabled={submitting}
                  className={cn(
                    fontJakarta,
                    "flex items-center justify-center gap-2 rounded-full bg-[#1a56ff] px-8 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#1442cc] disabled:cursor-not-allowed disabled:opacity-70",
                  )}
                >
                  {submitting && <Loader2 className="size-4 animate-spin" />}
                  {submitting
                    ? "Submitting…"
                    : isLast
                      ? "Submit application"
                      : "Continue"}
                </button>
              </div>
            </div>
          </div>
        </div>

        <CheckoutSummary
          context={context}
          leaseTerms={draft.leaseTerms}
          quote={quote}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * The stepper's accent, in one place.
 *
 * The three things that signal position — the filled part of the bar, a
 * completed step's disc, and the current step's ring and label — have to be the
 * SAME colour, or the row reads as three unrelated states. They drifted in dark
 * mode once already, when each was a hex with its own `dark:` twin and only the
 * label's twin got updated.
 *
 * `mk-brand` is that pair as a token (`#1a56ff` light, `#7c9bff` dark — the
 * light blue is too dark to carry meaning against the dark canvas), so the
 * marks now resolve per theme from one definition and have no twins left to
 * fall out of step with each other.
 */
const STEP_ACCENT_FILL = "bg-mk-brand";
const STEP_ACCENT_TEXT = "text-mk-brand";
/** Sits on STEP_ACCENT_FILL, so it inverts with it to stay legible. */
const STEP_ACCENT_ON_FILL = "text-white dark:text-[#0b0f17]";
/**
 * The current step's halo. Every visited disc is solid, so a tick behind the
 * visitor and the disc under them carry the same weight — this is what puts the
 * current one in front, alongside its number-instead-of-tick and the fact that
 * the rail leaving it is the first one still empty.
 */
const STEP_ACCENT_HALO = "ring-4 ring-mk-brand/15";
/** A step walked past and since broken. Amber, because it is a warning. */
const STEP_WARN_FILL = "bg-[#f79009] dark:bg-[#fdb022]";
const STEP_WARN_TEXT = "text-[#b54708] dark:text-[#fec84b]";
const STEP_WARN_ON_FILL = "text-white dark:text-[#0b0f17]";

/**
 * Spoken after the step's name, so the tick and the halo are not the only cue.
 * The current step maps to nothing deliberately: `aria-current` already says so,
 * and carrying the word too made the focused step announce "current step" twice.
 * `null` rather than a missing key, so the clause is dropped by the one place
 * that builds the name — indexing a Record that had no `current` key spliced a
 * literal "undefined" into what the current step announced.
 */
const STEP_STATUS_LABEL: Record<CheckoutStepStatus, string | null> = {
  current: null,
  complete: "completed",
  needsAttention: "needs attention",
  upcoming: "not completed",
};

/** "Step 2 of 4: Lease terms, completed" — the whole accessible name. */
function stepAccessibleName(
  index: number,
  title: string,
  status: CheckoutStepStatus,
  reachable: boolean,
): string {
  // A step out of reach is only ever an upcoming one, so this says why it
  // cannot be opened instead of describing a state the visitor cannot act on.
  const state = reachable ? STEP_STATUS_LABEL[status] : "not available yet";
  const name = `Step ${index + 1} of ${CHECKOUT_STEPS.length}: ${title}`;
  return state ? `${name}, ${state}` : name;
}

/**
 * Where the labels have room to grow, measured on the widest one.
 *
 * The labels sit UNDER their discs and wrap, so they no longer compete with
 * them for the same line and there is no width at which they have to be hidden
 * — "Review & submit" breaks over two lines in a quarter of a phone. All this
 * buys back is a comfortable size once the column is wide enough. It is a
 * CONTAINER query, not a breakpoint, because the column is not a function of
 * the viewport: `lg` puts the summary rail alongside, so a 1024px window leaves
 * this column narrower than a 768px one does.
 */
const STEP_LABELS_ROOMY = "@min-[440px]/steps";

/**
 * Geometry the discs and the rails between them have to agree on.
 *
 * The rail is absolutely positioned and the discs are in flow, so nothing lines
 * them up for us: a rail sits `DISC/2` down from the top of its column, and
 * stops `DISC/2 + RAIL_GAP` short of each disc's centre so it meets the disc's
 * edge with a little air rather than running underneath it.
 */
const DISC_PX = 28;
const RAIL_GAP_PX = 6;
const RAIL_CENTRE_PX = DISC_PX / 2;
const RAIL_INSET_PX = DISC_PX / 2 + RAIL_GAP_PX;

/**
 * The four steps, joined disc to disc by the rails that carry progress.
 *
 * There is no separate bar any more. The row is a four-column grid with each
 * disc centred in its own column, and the rail leaving a disc belongs to that
 * step.
 *
 * A rail fills only once the visitor has FINISHED its step and moved past it —
 * `index < reached`, so the rail under the visitor is always the first empty
 * one and the blue never runs ahead of where they are. Filling the current
 * step's rail as its answers came in was worse than it sounds: the lease terms
 * arrive already valid from the booking card, so step 2 opened with its rail
 * full to step 3 and the row claimed a step the visitor had not looked at yet.
 *
 * It is `reached` and not the current step because the fill must answer "what
 * have you finished", not "where are you standing" — stepping back to re-read
 * step 1 cannot un-draw the line through step 3.
 *
 * Past steps stay proportional rather than binary, which is what makes a broken
 * one legible: a step walked past and since emptied drops back to its share and
 * turns amber, so the row shows the gap instead of a solid line to a step that
 * would now refuse to submit. `stepShare` and `stepStatus` cannot disagree
 * about which those are — `stepShare === 1` is defined to be `isStepComplete`.
 *
 * The exact percentage, including the step being typed into, is not lost: the
 * sr-only progressbar below still carries `checkoutProgress` in full.
 */
function StepIndicator({
  progress,
  reached,
  onSelect,
  statusOf,
  shareOf,
}: {
  progress: number;
  /** Furthest step index visited — how far forward the row is clickable. */
  reached: number;
  onSelect: (step: CheckoutStepId) => void;
  statusOf: (step: CheckoutStepId) => CheckoutStepStatus;
  /** 0–1 of a step's own questions answered — how far its rail fills. */
  shareOf: (step: CheckoutStepId) => number;
}) {
  const lastIndex = CHECKOUT_STEPS.length - 1;

  return (
    <div className="@container/steps rounded-[24px] bg-mk-surface px-2 py-6 drop-shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:drop-shadow-none sm:px-4">
      {/* The rails say this visually, but they cannot carry the role: a
          progressbar makes its children presentational, which would strip the
          semantics off the four buttons it would have to wrap. So the figure
          gets an element of its own. */}
      <div
        className="sr-only"
        role="progressbar"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        // Replaces aria-valuenow in what gets read out, so this has to be the
        // percentage — naming the step here instead suppressed the number
        // entirely, and the number is all this element contributes.
        aria-valuetext={`${progress}% complete`}
        aria-label="Application progress"
      />

      {/* role="list" is load-bearing, not belt-and-braces: Tailwind's preflight
          sets `list-style: none` on every ol, and WebKit drops list semantics
          from a list styled that way — so on Safari and iOS this <ol> counts
          for nothing without it. */}
      <ol
        role="list"
        aria-label="Application steps"
        className="grid grid-cols-4 items-start"
      >
        {CHECKOUT_STEPS.map((step, index) => {
          const status = statusOf(step.id);
          const active = status === "current";
          // Clickable as far as the visitor has actually got. Validity alone
          // must not open a step — the lease terms arrive valid, and letting
          // them unlock step 2 would skip the details step 2 sits behind.
          const reachable = index <= reached;
          // Only steps the visitor has finished AND left draw their rail, so
          // the blue stops at the disc they are on. Anything else lets a step
          // that arrives pre-filled — the lease terms do — paint a line to a
          // step nobody has opened.
          const fill = index < reached ? shareOf(step.id) * 100 : 0;

          return (
            <li key={step.id} className="relative min-w-0">
              {index < lastIndex && (
                <span
                  aria-hidden
                  className="absolute h-0.75 -translate-y-1/2 overflow-hidden rounded-full bg-mk-line"
                  style={{
                    top: RAIL_CENTRE_PX,
                    left: `calc(50% + ${RAIL_INSET_PX}px)`,
                    width: `calc(100% - ${RAIL_INSET_PX * 2}px)`,
                  }}
                >
                  <span
                    className={cn(
                      "block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
                      status === "needsAttention"
                        ? STEP_WARN_FILL
                        : STEP_ACCENT_FILL,
                    )}
                    style={{ width: `${fill}%` }}
                  />
                </span>
              )}

              <button
                type="button"
                onClick={() => reachable && onSelect(step.id)}
                disabled={!reachable}
                aria-current={active ? "step" : undefined}
                aria-label={stepAccessibleName(
                  index,
                  step.title,
                  status,
                  reachable,
                )}
                className={cn(
                  // `relative` only to out-paint the rail, which is positioned
                  // and would otherwise be drawn over the focus ring.
                  "relative flex w-full flex-col items-center gap-2 rounded-[14px] px-1 text-[11px] font-semibold leading-[1.35] transition-colors",
                  `${STEP_LABELS_ROOMY}:text-[12.5px]`,
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mk-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-mk-surface",
                  // Tone follows the status, but only what is actually out of
                  // reach is greyed: step back from 3 to 1 and steps 2 and 3
                  // are ahead of you AND still clickable, so they must not wear
                  // the disabled tone.
                  active
                    ? STEP_ACCENT_TEXT
                    : status === "needsAttention"
                      ? STEP_WARN_TEXT
                      : reachable
                        ? "text-[#101828] hover:text-mk-brand dark:text-[#e8ecf3] dark:hover:text-mk-brand"
                        : "cursor-not-allowed text-[#98a2b3] dark:text-[#5d6b80]",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full border text-[12px] transition-colors",
                    active
                      ? cn(
                          "border-transparent",
                          STEP_ACCENT_FILL,
                          STEP_ACCENT_ON_FILL,
                          STEP_ACCENT_HALO,
                        )
                      : status === "complete"
                        ? cn(
                            "border-transparent",
                            STEP_ACCENT_FILL,
                            STEP_ACCENT_ON_FILL,
                          )
                        : status === "needsAttention"
                          ? cn(
                              "border-transparent",
                              STEP_WARN_FILL,
                              STEP_WARN_ON_FILL,
                            )
                          : // Numbered and unfilled; the number inherits the
                            // button's tone, so it greys out with the label.
                            "border-[#d0d5dd] dark:border-[#2d374b]",
                  )}
                  style={{ width: DISC_PX, height: DISC_PX }}
                >
                  {status === "complete" ? (
                    <Check className="size-4" />
                  ) : status === "needsAttention" ? (
                    <AlertCircle className="size-4" />
                  ) : (
                    index + 1
                  )}
                </span>
                {/* aria-hidden because the button's own label already carries
                    the title; this would otherwise be read out twice. */}
                <span aria-hidden className="text-center wrap-break-word">
                  {step.title}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Confirmation({
  result,
  context,
  firstName,
}: {
  result: CheckoutSubmitResult;
  context: CheckoutContext;
  firstName: string;
}) {
  return (
    <div
      className={cn(
        fontDM,
        "mx-auto flex w-full max-w-[640px] flex-col items-center gap-5 rounded-[24px] bg-white p-8 text-center drop-shadow-[0px_12px_16px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none sm:p-12",
      )}
    >
      <div className="flex size-14 items-center justify-center rounded-full bg-[#eef3ff] text-[#1a56ff] dark:bg-[#16255c] dark:text-[#7c9bff]">
        <PartyPopper className="size-7" />
      </div>

      <h1
        className={cn(
          fontOutfit,
          "text-[26px] font-bold text-[#101828] dark:text-[#e8ecf3]",
        )}
      >
        Application sent{firstName ? `, ${firstName}` : ""}!
      </h1>

      <p className="max-w-[460px] text-[15px] leading-[1.55] text-[#475467] dark:text-[#9aa7bd]">
        Your application for <strong>{context.unitLabel}</strong> at{" "}
        {context.propertyName} is with the property manager. They&apos;ll review
        it and get back to you by email
        {result.email ? ` at ${result.email}` : ""}.
      </p>

      <p className="text-[13px] text-[#98a2b3] dark:text-[#7d8aa0]">
        Reference{" "}
        <span className="font-semibold text-[#475467] dark:text-[#9aa7bd]">
          {result.referenceNumber}
        </span>
      </p>

      {/* An applicant who has just chosen a password will try to sign in. The
          gate refuses pending applicants by design, so say so here rather than
          letting them read the refusal as a broken registration. */}
      {result.accountCreated && (
        <p className="rounded-[14px] bg-[#f8fafc] px-4 py-3 text-[13.5px] leading-[1.55] text-[#475467] dark:bg-[#0f1622] dark:text-[#9aa7bd]">
          We&apos;ve created your account with this email. Sign-in opens once
          your application is approved — we&apos;ll email you the moment it is.
        </p>
      )}

      <p className="text-[13.5px] text-[#667085] dark:text-[#8b97ab]">
        You have not been charged.
      </p>

      <div className="mt-2 flex flex-wrap justify-center gap-3">
        <Link
          href="/properties"
          className="rounded-full border border-[#d0d5dd] px-6 py-3 text-[14px] font-semibold text-[#101828] transition-colors hover:bg-[#f8fafc] dark:border-[#2d374b] dark:text-[#e8ecf3] dark:hover:bg-[#1a2333]"
        >
          Browse more homes
        </Link>
        <Link
          href="/contact"
          className="rounded-full bg-[#1a56ff] px-6 py-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#1442cc]"
        >
          Contact the manager
        </Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * The draft, in the shape `rentalApplicationSchema` accepts.
 *
 * An `existing` account contributes nothing beyond its mode: the server reads
 * the signed-in user rather than believing whatever the body claims, so sending
 * the prefilled name and email would be pure noise on the wire.
 */
function buildPayload(draft: CheckoutDraft, context: CheckoutContext) {
  const { account, leaseTerms, profile, consent } = draft;

  return {
    propertyId: context.propertyId,
    unitId: context.unitId,
    account:
      account.mode === "existing"
        ? { mode: "existing" as const }
        : {
            mode: "new" as const,
            firstName: account.firstName,
            lastName: account.lastName,
            email: account.email,
            phone: account.phone,
            dateOfBirth: account.dateOfBirth,
            password: account.password,
          },
    leaseTerms: {
      moveInDate: leaseTerms.moveInDate,
      termMonths: leaseTerms.termMonths,
      occupants: leaseTerms.occupants,
      petDetails: leaseTerms.petDetails,
      vehicles: leaseTerms.vehicles,
    },
    profile: {
      employer: profile.employer,
      position: profile.position,
      annualIncome: Number(profile.annualIncome),
      // An empty date must not be sent as "": zod coerces that to an Invalid
      // Date, which fails with a message about the wrong field.
      employmentStartDate: profile.employmentStartDate || undefined,
      employerContact: profile.employerContact,
      currentAddress: profile.currentAddress,
      currentLandlordName: profile.currentLandlordName,
      currentLandlordContact: profile.currentLandlordContact,
      reasonForMoving: profile.reasonForMoving,
      emergencyContactName: profile.emergencyContactName,
      emergencyContactRelationship: profile.emergencyContactRelationship,
      emergencyContactPhone: profile.emergencyContactPhone,
      emergencyContactEmail: profile.emergencyContactEmail,
      additionalNotes: profile.additionalNotes,
    },
    consent,
    company: "",
  };
}
