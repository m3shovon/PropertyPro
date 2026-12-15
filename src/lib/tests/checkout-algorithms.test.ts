import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECKOUT_STEPS,
  DEFAULT_LEASE_TERM_MONTHS,
  MOVE_IN_HORIZON_DAYS,
  PASSWORD_MIN_LENGTH,
  PET_DEPOSIT_PER_ANIMAL,
  accountStepError,
  calculateLeaseEndDate,
  checkoutProgress,
  completedStepCount,
  earliestMoveInDate,
  emptyCheckoutDraft,
  firstIncompleteStep,
  formatISODate,
  incomeRequirement,
  isStepComplete,
  leaseStepError,
  leaseTermsFromQuery,
  leaseTermsToQuery,
  meetsIncomeRequirement,
  occupantsSummary,
  parseISODate,
  profileStepError,
  quoteCheckout,
  rentToIncomeRatio,
  stepChecks,
  stepIndex,
  stepShare,
  stepStatus,
  validateDateOfBirth,
  validateMoveInDate,
  validateOccupants,
} from "@/lib/checkout/checkout-algorithms";
import type { CheckoutDraft } from "@/lib/checkout/types";

const NOW = new Date(2026, 7, 2); // Sun Aug 2, 2026 — fixed so nothing drifts.
const CONTEXT = { availableFrom: null, petsOk: true };

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

test("ISO dates parse to local midnight, never a UTC-shifted day", () => {
  const parsed = parseISODate("2026-08-01");
  assert.ok(parsed);
  assert.deepEqual(
    [parsed.getFullYear(), parsed.getMonth(), parsed.getDate()],
    [2026, 7, 1]
  );
  assert.equal(formatISODate(parsed), "2026-08-01");
});

test("a date-only string never drifts to the neighbouring day", () => {
  // `new Date("2026-08-01")` reads a bare date as UTC, so west of Greenwich it
  // lands on Jul 31 local. Every date in the checkout is a calendar date the
  // applicant picked, so it must survive a parse/format round trip whatever
  // the install's timezone.
  for (const value of ["2026-01-01", "2026-06-15", "2026-12-31"]) {
    assert.equal(formatISODate(parseISODate(value)!), value);
  }
});

test("impossible calendar dates are rejected rather than rolled forward", () => {
  assert.equal(parseISODate("2026-02-31"), null);
  assert.equal(parseISODate("2026-13-01"), null);
  assert.equal(parseISODate("not-a-date"), null);
  assert.equal(parseISODate(""), null);
  // 2028 is a leap year, 2026 is not.
  assert.equal(parseISODate("2026-02-29"), null);
  assert.ok(parseISODate("2028-02-29"));
});

test("lease terms end the day before the calendar anniversary", () => {
  assert.equal(
    formatISODate(calculateLeaseEndDate(new Date(2026, 7, 1), 12)),
    "2027-07-31"
  );
  assert.equal(
    formatISODate(calculateLeaseEndDate(new Date(2026, 7, 15), 6)),
    "2027-02-14"
  );
});

test("a term starting on a long month's last day clamps into a short one", () => {
  // Aug 31 + 6 months would be Feb 31; the anniversary clamps to Feb 28 (2027
  // is not a leap year), so the term ends the day before that.
  assert.equal(
    formatISODate(calculateLeaseEndDate(new Date(2026, 7, 31), 6)),
    "2027-02-27"
  );
  // Same span into a leap February.
  assert.equal(
    formatISODate(calculateLeaseEndDate(new Date(2027, 7, 31), 6)),
    "2028-02-28"
  );
});

test("earliest move-in is the later of today and the unit's own date", () => {
  assert.equal(formatISODate(earliestMoveInDate(null, NOW)), "2026-08-02");
  // Already free — today wins.
  assert.equal(
    formatISODate(earliestMoveInDate("2026-06-01", NOW)),
    "2026-08-02"
  );
  // Not free yet — the unit's date wins.
  assert.equal(
    formatISODate(earliestMoveInDate("2026-09-15", NOW)),
    "2026-09-15"
  );
  // Full ISO timestamps are what the listing layer actually stores.
  assert.equal(
    formatISODate(earliestMoveInDate("2026-09-15T00:00:00.000Z", NOW)),
    "2026-09-15"
  );
});

// ---------------------------------------------------------------------------
// Move-in window
// ---------------------------------------------------------------------------

test("move-in before the unit frees up is refused", () => {
  const error = validateMoveInDate("2026-08-20", {
    availableFrom: "2026-09-01",
    now: NOW,
  });
  assert.match(error ?? "", /available from Sep 1, 2026/);
});

test("move-in is bounded by the booking horizon at both ends", () => {
  assert.equal(validateMoveInDate("2026-08-02", { availableFrom: null, now: NOW }), null);
  assert.equal(validateMoveInDate("2026-10-31", { availableFrom: null, now: NOW }), null);
  // Yesterday.
  assert.ok(validateMoveInDate("2026-08-01", { availableFrom: null, now: NOW }));
  // One day past the horizon.
  assert.match(
    validateMoveInDate("2026-11-01", { availableFrom: null, now: NOW }) ?? "",
    new RegExp(`within ${MOVE_IN_HORIZON_DAYS} days`)
  );
});

// ---------------------------------------------------------------------------
// Occupants
// ---------------------------------------------------------------------------

test("occupant counts are bounded and pets respect the listing", () => {
  assert.equal(
    validateOccupants({ adults: 2, children: 1, pets: 0 }, { petsOk: false }),
    null
  );
  assert.ok(validateOccupants({ adults: 0, children: 0, pets: 0 }, { petsOk: true }));
  assert.ok(validateOccupants({ adults: 11, children: 0, pets: 0 }, { petsOk: true }));
  assert.ok(validateOccupants({ adults: 1, children: 1.5, pets: 0 }, { petsOk: true }));
  assert.match(
    validateOccupants({ adults: 1, children: 0, pets: 1 }, { petsOk: false }) ?? "",
    /does not allow pets/
  );
});

test("occupant summaries read like a person wrote them", () => {
  assert.equal(occupantsSummary({ adults: 1, children: 0, pets: 0 }), "1 adult");
  assert.equal(
    occupantsSummary({ adults: 2, children: 1, pets: 0 }),
    "2 adults, 1 child"
  );
  assert.equal(
    occupantsSummary({ adults: 2, children: 3, pets: 2 }),
    "2 adults, 3 children, 2 pets"
  );
});

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------

test("moving in on the 1st is charged a full first month", () => {
  const quote = quoteCheckout({
    monthlyRent: 3000,
    securityDeposit: 3000,
    moveInDate: "2026-09-01",
    termMonths: 12,
  });

  assert.equal(quote.isProrated, false);
  assert.equal(quote.firstMonthRent, 3000);
  assert.equal(quote.dueAtSigning, 6000);
  assert.equal(quote.dueToday, 0);
  assert.equal(quote.leaseEndDate, "2027-08-31");
});

test("a mid-month move-in only pays for the days it occupies", () => {
  // Sep has 30 days; moving in on the 16th leaves 15 occupied days.
  const quote = quoteCheckout({
    monthlyRent: 3000,
    securityDeposit: 1500,
    moveInDate: "2026-09-16",
    termMonths: 12,
  });

  assert.equal(quote.isProrated, true);
  assert.equal(quote.proratedDays, 15);
  assert.equal(quote.firstMonthRent, 1500);
  assert.equal(quote.dueAtSigning, 3000);

  const firstLine = quote.lines.find((line) => line.id === "first-month-rent");
  assert.match(firstLine?.note ?? "", /15 of 30 days/);
});

test("proration can be switched off without changing anything else", () => {
  const quote = quoteCheckout({
    monthlyRent: 3000,
    securityDeposit: 1500,
    moveInDate: "2026-09-16",
    termMonths: 12,
    prorate: false,
  });

  assert.equal(quote.isProrated, false);
  assert.equal(quote.firstMonthRent, 3000);
  assert.equal(quote.dueAtSigning, 4500);
});

test("pets and an application fee add their own lines and totals", () => {
  const quote = quoteCheckout({
    monthlyRent: 2000,
    securityDeposit: 2000,
    moveInDate: "2026-09-01",
    termMonths: 12,
    pets: 2,
    applicationFee: 35,
  });

  assert.equal(quote.petDeposit, 2 * PET_DEPOSIT_PER_ANIMAL);
  assert.deepEqual(
    quote.lines.map((line) => line.id),
    ["first-month-rent", "security-deposit", "pet-deposit", "application-fee"]
  );
  assert.equal(quote.dueAtSigning, 2000 + 2000 + 2 * PET_DEPOSIT_PER_ANIMAL + 35);
  // The only thing owed at submit time is the fee — never rent or deposit.
  assert.equal(quote.dueToday, 35);
});

test("no pets and no fee means neither line is invented", () => {
  const quote = quoteCheckout({
    monthlyRent: 1200,
    securityDeposit: 1200,
    moveInDate: "2026-09-01",
    termMonths: 6,
  });

  assert.deepEqual(
    quote.lines.map((line) => line.id),
    ["first-month-rent", "security-deposit"]
  );
  assert.equal(quote.petDeposit, 0);
  assert.equal(quote.dueToday, 0);
});

test("the itemised lines always add up to the signing total", () => {
  const quote = quoteCheckout({
    monthlyRent: 1875,
    securityDeposit: 900,
    moveInDate: "2026-09-11",
    termMonths: 18,
    pets: 1,
    applicationFee: 40,
  });

  const summed = quote.lines.reduce((total, line) => total + line.amount, 0);
  assert.equal(Math.round(summed * 100) / 100, quote.dueAtSigning);
});

// ---------------------------------------------------------------------------
// Affordability
// ---------------------------------------------------------------------------

test("the 3x rent rule passes exactly at the boundary", () => {
  assert.equal(incomeRequirement(2000), 72000);
  assert.equal(rentToIncomeRatio(72000, 2000), 3);
  assert.equal(meetsIncomeRequirement(72000, 2000), true);
  assert.equal(meetsIncomeRequirement(71999, 2000), false);
  assert.equal(meetsIncomeRequirement(90000, 2000), true);
});

test("an unknown income is a zero ratio, not a divide-by-zero", () => {
  assert.equal(rentToIncomeRatio(0, 2000), 0);
  assert.equal(rentToIncomeRatio(Number.NaN, 2000), 0);
  assert.equal(rentToIncomeRatio(60000, 0), 0);
  assert.equal(meetsIncomeRequirement(0, 2000), false);
});

// ---------------------------------------------------------------------------
// Age
// ---------------------------------------------------------------------------

test("applicants must be 18 or older", () => {
  assert.equal(validateDateOfBirth("2000-01-01", NOW), null);
  assert.match(validateDateOfBirth("2015-01-01", NOW) ?? "", /at least 18/);
  assert.ok(validateDateOfBirth("1850-01-01", NOW));
  assert.ok(validateDateOfBirth("", NOW));
});

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

function completeDraft(): CheckoutDraft {
  const draft = emptyCheckoutDraft(
    {
      moveInDate: "2026-09-01",
      termMonths: DEFAULT_LEASE_TERM_MONTHS,
      occupants: { adults: 2, children: 0, pets: 0 },
      petDetails: "",
      vehicles: "",
    },
    {
      mode: "new",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      phone: "555-010-9999",
      dateOfBirth: "1990-12-10",
      password: "correct-horse-battery",
      confirmPassword: "correct-horse-battery",
    }
  );

  draft.profile = {
    ...draft.profile,
    annualIncome: "96000",
    currentAddress: "12 Analytical Way, Portland, OR",
    emergencyContactName: "Charles Babbage",
    emergencyContactPhone: "555-010-1111",
  };
  draft.consent = { screening: true, terms: true };

  return draft;
}

test("a signed-in visitor's account step has nothing left to fail", () => {
  const draft = completeDraft();
  draft.account = { ...draft.account, mode: "existing", password: "", confirmPassword: "" };
  assert.equal(accountStepError(draft.account), null);
});

test("registration refuses mismatched and weak passwords", () => {
  const draft = completeDraft();

  draft.account.confirmPassword = "something-else";
  assert.match(accountStepError(draft.account) ?? "", /passwords must match/);

  draft.account.password = "short";
  draft.account.confirmPassword = "short";
  assert.match(
    accountStepError(draft.account) ?? "",
    new RegExp(`at least ${PASSWORD_MIN_LENGTH} characters`),
  );
});

test("registration needs a reachable name, email and phone", () => {
  const draft = completeDraft();

  draft.account.email = "not-an-email";
  assert.match(accountStepError(draft.account) ?? "", /valid email/);

  draft.account.email = "ada@example.com";
  draft.account.phone = "123";
  assert.match(accountStepError(draft.account) ?? "", /valid phone/);

  draft.account.phone = "555-010-9999";
  draft.account.firstName = "  ";
  assert.match(accountStepError(draft.account) ?? "", /first and last name/);
});

test("pets on the lease step require both permission and a description", () => {
  const draft = completeDraft();
  draft.leaseTerms.occupants.pets = 1;

  assert.match(
    leaseStepError(draft.leaseTerms, { availableFrom: null, petsOk: false }, NOW) ?? "",
    /does not allow pets/
  );
  assert.match(
    leaseStepError(draft.leaseTerms, CONTEXT, NOW) ?? "",
    /about your pets/
  );

  draft.leaseTerms.petDetails = "One cat, neutered";
  assert.equal(leaseStepError(draft.leaseTerms, CONTEXT, NOW), null);
});

test("the profile step insists on income and a reachable emergency contact", () => {
  const draft = completeDraft();

  draft.profile.annualIncome = "";
  assert.match(profileStepError(draft) ?? "", /annual income/);

  draft.profile.annualIncome = "96000";
  draft.profile.emergencyContactPhone = "12";
  assert.match(profileStepError(draft) ?? "", /emergency contact phone/);
});

test("employment is all-or-nothing, matching what the User model stores", () => {
  const draft = completeDraft();

  // None of the three — fine, income alone is enough to screen on.
  assert.equal(profileStepError(draft), null);

  draft.profile.employer = "Analytical Engines Ltd";
  assert.match(profileStepError(draft) ?? "", /employer, job title and start date/);

  draft.profile.position = "Programmer";
  draft.profile.employmentStartDate = "2020-03-01";
  assert.equal(profileStepError(draft), null);
});

test("submission is blocked until both consents are given", () => {
  const draft = completeDraft();

  draft.consent = { screening: false, terms: true };
  assert.match(
    isStepComplete("review", draft, CONTEXT, NOW) ? "" : "blocked",
    /blocked/
  );

  draft.consent = { screening: true, terms: false };
  assert.equal(isStepComplete("review", draft, CONTEXT, NOW), false);

  draft.consent = { screening: true, terms: true };
  assert.equal(isStepComplete("review", draft, CONTEXT, NOW), true);
});

test("the stepper walks forward as each step is satisfied", () => {
  const blank = emptyCheckoutDraft({
    moveInDate: "2026-09-01",
    termMonths: 12,
    occupants: { adults: 1, children: 0, pets: 0 },
    petDetails: "",
    vehicles: "",
  });
  assert.equal(firstIncompleteStep(blank, CONTEXT, NOW), "account");

  const draft = completeDraft();
  draft.consent = { screening: false, terms: false };
  assert.equal(firstIncompleteStep(draft, CONTEXT, NOW), "review");

  draft.consent = { screening: true, terms: true };
  assert.equal(firstIncompleteStep(draft, CONTEXT, NOW), "review");
  assert.equal(CHECKOUT_STEPS.length, 4);
});

test("progress counts finished steps, not ones that happen to be valid", () => {
  const blank = emptyCheckoutDraft({
    moveInDate: "2026-09-01",
    termMonths: 12,
    occupants: { adults: 1, children: 0, pets: 0 },
    petDetails: "",
    vehicles: "",
  });

  // Lease terms are valid the moment the page loads, but the visitor standing
  // on a blank first step has finished nothing — a bar claiming 25% here is
  // what made it disagree with the ticks.
  assert.equal(checkoutProgress(blank, CONTEXT, "account", NOW), 0);

  // Each step owns a quarter and the visitor cannot bank a quarter they have
  // not walked into, so a finished draft still reads by position.
  const draft = completeDraft();
  assert.equal(checkoutProgress(draft, CONTEXT, "account", NOW), 25);
  assert.equal(checkoutProgress(draft, CONTEXT, "lease", NOW), 50);
  assert.equal(checkoutProgress(draft, CONTEXT, "profile", NOW), 75);
  assert.equal(checkoutProgress(draft, CONTEXT, "review", NOW), 100);
});

test("the bar advances while a step is being filled in, not only on Continue", () => {
  const draft = completeDraft();

  // Step 1 asks seven questions. Standing on it with every one answered banks
  // its whole quarter; emptying one drops a seventh of a quarter, which is the
  // whole point — the old bar sat frozen at 0% for the entire step.
  assert.equal(checkoutProgress(draft, CONTEXT, "account", NOW), 25);

  draft.account.phone = "";
  assert.equal(checkoutProgress(draft, CONTEXT, "account", NOW), 21);

  draft.account.email = "";
  assert.equal(checkoutProgress(draft, CONTEXT, "account", NOW), 18);

  // Partial credit never reaches the whole quarter, and never rounds down to
  // nothing while something is answered.
  draft.account = {
    ...draft.account,
    firstName: "Ada",
    lastName: "",
    dateOfBirth: "",
    password: "",
    confirmPassword: "",
  };
  const sliver = checkoutProgress(draft, CONTEXT, "account", NOW);
  assert.ok(sliver > 0 && sliver < 25, `expected a sliver, got ${sliver}`);
});

test("a full quarter and a tick are the same fact", () => {
  const drafts = [completeDraft(), completeDraft(), completeDraft()];
  drafts[1].account.email = "";
  drafts[2].profile.employer = "Analytical Engines Ltd"; // trio half-filled

  // The tick, the blocking message and the bar are three readings of one check
  // list, so no draft, position or high-water mark can make them disagree.
  for (const draft of drafts) {
    for (const step of CHECKOUT_STEPS) {
      assert.equal(
        stepShare(step.id, draft, CONTEXT, NOW) === 1,
        isStepComplete(step.id, draft, CONTEXT, NOW),
        `share and completion disagree on "${step.id}"`
      );
    }

    for (const current of CHECKOUT_STEPS) {
      for (let reached = stepIndex(current.id); reached < 4; reached += 1) {
        for (const step of CHECKOUT_STEPS) {
          const status = stepStatus(
            step.id,
            current.id,
            draft,
            CONTEXT,
            NOW,
            reached
          );
          const share = stepShare(step.id, draft, CONTEXT, NOW);

          // A tick is always a full quarter...
          if (status === "complete") assert.equal(share, 1);
          // ...and a counted full quarter is always a tick, unless it is the
          // step being stood on.
          if (share === 1 && stepIndex(step.id) <= reached) {
            assert.ok(
              status === "complete" || step.id === current.id,
              `full quarter without a tick on "${step.id}"`
            );
          }
        }
      }
    }
  }
});

test("only a submittable application reads 100%", () => {
  const draft = completeDraft();
  assert.equal(checkoutProgress(draft, CONTEXT, "review", NOW, 3), 100);

  // 27 of 28 answers in is 96%, not a rounded-up 100 — the clamp is what makes
  // a full bar mean "you can submit this" rather than "the maths landed there".
  draft.account.email = "";
  assert.equal(checkoutProgress(draft, CONTEXT, "review", NOW, 3), 96);
  assert.equal(firstIncompleteStep(draft, CONTEXT, NOW), "account");
});

test("the bar moves when an answer changes, never when the visitor moves", () => {
  const draft = completeDraft();

  // Walk back from review to re-read step 1: the work is still done, so the
  // bar must not slide backwards to punish the visitor for looking.
  for (const step of CHECKOUT_STEPS) {
    assert.equal(
      checkoutProgress(draft, CONTEXT, step.id, NOW, 3),
      100,
      `the bar regressed on "${step.id}"`
    );
  }
});

test("a step ahead of the visitor is never ticked, however valid it is", () => {
  const blank = emptyCheckoutDraft({
    moveInDate: "2026-09-01",
    termMonths: 12,
    occupants: { adults: 1, children: 0, pets: 0 },
    petDetails: "",
    vehicles: "",
  });

  // The lease step arrives pre-filled from the booking card, so it validates on
  // a checkout nobody has typed into yet. Ticking it would put a filled disc
  // beside an empty bar — which is exactly what the stepper used to draw.
  assert.equal(isStepComplete("lease", blank, CONTEXT, NOW), true);
  assert.equal(stepStatus("lease", "account", blank, CONTEXT, NOW), "upcoming");
  assert.equal(stepStatus("account", "account", blank, CONTEXT, NOW), "current");
  assert.equal(completedStepCount(blank, CONTEXT, "account", NOW), 0);
});

test("a step left behind broken reads as needing attention, not as done", () => {
  const draft = completeDraft();
  draft.account.email = "";

  assert.equal(
    stepStatus("account", "review", draft, CONTEXT, NOW),
    "needsAttention"
  );
  assert.equal(stepStatus("lease", "review", draft, CONTEXT, NOW), "complete");
  assert.equal(stepStatus("review", "review", draft, CONTEXT, NOW), "current");
});

test("an incomplete step behind you is not counted as progress", () => {
  const draft = completeDraft();
  // Jump ahead to review, then empty a required field back on step 1.
  draft.account.email = "";

  // Step 1 keeps six of its seven answers, so it holds six sevenths of its
  // quarter — but not the quarter, and so not the tick either.
  assert.equal(checkoutProgress(draft, CONTEXT, "review", NOW), 96);
  assert.ok(checkoutProgress(draft, CONTEXT, "review", NOW) < 100);
  assert.equal(completedStepCount(draft, CONTEXT, "review", NOW), 2);
  assert.equal(firstIncompleteStep(draft, CONTEXT, NOW), "account");
});

test("a blank checkout is worth nothing, however many boxes agree", () => {
  const blank = emptyCheckoutDraft({
    moveInDate: "2026-09-01",
    termMonths: 12,
    occupants: { adults: 1, children: 0, pets: 0 },
    petDetails: "",
    vehicles: "",
  });

  // Two empty password boxes match each other, and the employment trio is
  // vacuously consistent when all three are blank. Neither is work done.
  assert.equal(stepShare("account", blank, CONTEXT, NOW), 0);
  assert.equal(stepShare("profile", blank, CONTEXT, NOW), 0);
  assert.equal(checkoutProgress(blank, CONTEXT, "account", NOW), 0);
});

test("a signed-in visitor's details step is worth its quarter on sight", () => {
  const blank = emptyCheckoutDraft(
    {
      moveInDate: "2026-09-01",
      termMonths: 12,
      occupants: { adults: 1, children: 0, pets: 0 },
      petDetails: "",
      vehicles: "",
    },
    { mode: "existing", firstName: "Ada", email: "ada@example.com" }
  );

  // Nothing to answer means nothing outstanding, not zero credit.
  assert.equal(stepChecks("account", blank, CONTEXT, NOW).length, 0);
  assert.equal(stepShare("account", blank, CONTEXT, NOW), 1);
  assert.equal(checkoutProgress(blank, CONTEXT, "account", NOW), 25);
});

test("a broken constraint holds a step's quarter open", () => {
  const draft = completeDraft();
  // An employer with no job title: the trio is all-or-nothing, so step 3 is
  // blocked even though every asterisked field on it is answered.
  draft.profile.employer = "Analytical Engines Ltd";

  assert.match(profileStepError(draft) ?? "", /employer, job title and start/);
  assert.ok(stepShare("profile", draft, CONTEXT, NOW) < 1);
  assert.ok(checkoutProgress(draft, CONTEXT, "review", NOW, 3) < 100);
});

// ---------------------------------------------------------------------------
// URL round-trip
// ---------------------------------------------------------------------------

test("lease terms survive a round trip through the query string", () => {
  const terms = {
    moveInDate: "2026-09-15",
    termMonths: 18,
    occupants: { adults: 2, children: 1, pets: 1 },
    petDetails: "",
    vehicles: "",
  };

  const query = Object.fromEntries(new URLSearchParams(leaseTermsToQuery(terms)));
  const restored = leaseTermsFromQuery(query, CONTEXT, NOW);

  assert.equal(restored.moveInDate, "2026-09-15");
  assert.equal(restored.termMonths, 18);
  assert.deepEqual(restored.occupants, { adults: 2, children: 1, pets: 1 });
});

test("a hand-edited query falls back to a usable offer instead of breaking", () => {
  const restored = leaseTermsFromQuery(
    { moveIn: "1999-01-01", term: "99", adults: "-4", children: "abc", pets: "500" },
    CONTEXT,
    NOW
  );

  // Out of window, so it snaps to the soonest date actually on offer.
  assert.equal(restored.moveInDate, "2026-08-02");
  assert.equal(restored.termMonths, DEFAULT_LEASE_TERM_MONTHS);
  assert.deepEqual(restored.occupants, { adults: 1, children: 0, pets: 5 });
});

test("a no-pets listing zeroes a pet count arriving in the URL", () => {
  const restored = leaseTermsFromQuery(
    { pets: "3" },
    { availableFrom: null, petsOk: false },
    NOW
  );
  assert.equal(restored.occupants.pets, 0);
});
