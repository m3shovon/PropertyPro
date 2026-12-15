/**
 * PropertyPro - Rental checkout shapes (shared, dependency-free)
 *
 * Lives apart from the service layer so the browser can import the draft, the
 * quote and the step vocabulary without pulling mongoose into the bundle —
 * the same split `lib/listings/types.ts` makes for public listings.
 *
 * Dates are ISO `YYYY-MM-DD` strings rather than `Date`s: the draft round-trips
 * through query params, `<input type="date">` and JSON, and a Date that has been
 * through `JSON.parse` is a string wearing the wrong type.
 */

// ---------------------------------------------------------------------------
// What is being applied for
// ---------------------------------------------------------------------------

/**
 * The unit a checkout is quoting, flattened out of `PublicListing`/`PublicUnit`
 * so the client component depends on the four numbers it actually needs rather
 * than the whole listing tree.
 */
export interface CheckoutContext {
  propertyId: string;
  unitId: string;
  propertyName: string;
  unitLabel: string;
  address: string;
  image: string;
  beds: number;
  baths: number;
  sqft: number;
  rent: number;
  deposit: number;
  /** ISO date the unit frees up; null when it is ready today. */
  availableFrom: string | null;
  petsOk: boolean;
}

// ---------------------------------------------------------------------------
// The draft the visitor is filling in
// ---------------------------------------------------------------------------

export interface CheckoutOccupants {
  adults: number;
  children: number;
  pets: number;
}

/**
 * Step 1. `mode` is what the whole flow branches on: a signed-in visitor has an
 * account already and never sees a password field, an anonymous one is
 * registering and applying in the same pass.
 */
export interface CheckoutAccount {
  mode: "existing" | "new";
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  /** ISO date. Required to register — every applicant must be 18+. */
  dateOfBirth: string;
  password: string;
  confirmPassword: string;
}

/** Step 2 — the lease the visitor is asking for. */
export interface CheckoutLeaseTerms {
  /** ISO date. */
  moveInDate: string;
  termMonths: number;
  occupants: CheckoutOccupants;
  /** Free text: "2 cats, both neutered". Only meaningful when pets > 0. */
  petDetails: string;
  /** Free text: "2019 Honda Civic, plate ABC-1234". */
  vehicles: string;
}

/** Step 3 — who the applicant is, in screening terms. */
export interface CheckoutApplicantProfile {
  employer: string;
  position: string;
  /** Gross annual income, in the install's currency. Empty string when unstated. */
  annualIncome: string;
  /** ISO date the applicant started that job. */
  employmentStartDate: string;
  employerContact: string;

  currentAddress: string;
  currentLandlordName: string;
  currentLandlordContact: string;
  reasonForMoving: string;

  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactPhone: string;
  emergencyContactEmail: string;

  additionalNotes: string;
}

/** Step 4 — the two things the applicant has to actually agree to. */
export interface CheckoutConsent {
  /** Authorises credit / background / eviction screening. */
  screening: boolean;
  /** Confirms the information given is true and the terms are accepted. */
  terms: boolean;
}

export interface CheckoutDraft {
  account: CheckoutAccount;
  leaseTerms: CheckoutLeaseTerms;
  profile: CheckoutApplicantProfile;
  consent: CheckoutConsent;
}

// ---------------------------------------------------------------------------
// What it costs
// ---------------------------------------------------------------------------

export interface QuoteLine {
  /** Stable key — the renderer's React key, and what tests assert against. */
  id: "first-month-rent" | "security-deposit" | "pet-deposit" | "application-fee";
  label: string;
  amount: number;
  /** Small print under the line, e.g. why the first month is short. */
  note?: string;
}

export interface CheckoutQuote {
  monthlyRent: number;
  /**
   * The first month, prorated when the move-in date is not the 1st. This is a
   * real charge difference, not a display nicety: it is what the first invoice
   * will read once the lease is activated.
   */
  firstMonthRent: number;
  isProrated: boolean;
  /** Days of the move-in month the applicant is actually paying for. */
  proratedDays: number;
  securityDeposit: number;
  petDeposit: number;
  applicationFee: number;
  lines: QuoteLine[];
  /** Everything owed when the lease is signed. */
  dueAtSigning: number;
  /**
   * Owed right now, at submit time. Zero unless the install charges an
   * application fee — applying never collects rent or deposit.
   */
  dueToday: number;
  /** ISO date the requested term ends. */
  leaseEndDate: string;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export type CheckoutStepId = "account" | "lease" | "profile" | "review";

export interface CheckoutStep {
  id: CheckoutStepId;
  title: string;
  /** One line under the heading, telling the visitor what this step is for. */
  blurb: string;
}

/**
 * How one step reads in the stepper.
 *
 * Position matters as much as validity, which is why this is not a boolean. The
 * lease-terms step validates the moment the page loads — the booking card
 * already chose a date and a term — so "valid" alone would tick step 2 while the
 * visitor is still on a blank step 1.
 *
 * `needsAttention` is a step already walked past and since broken: jump back
 * from Review, empty a required field, jump forward again. Not `upcoming` (it
 * has been visited) and not `complete` (it no longer validates).
 */
export type CheckoutStepStatus =
  | "complete"
  | "current"
  | "needsAttention"
  | "upcoming";

/**
 * What a check is asking of the applicant, which decides whether it counts
 * toward how full the progress bar reads.
 *
 * `required` is an answer they must supply — it has an asterisk on the form and
 * an empty draft fails it. `constraint` is a rule over answers they may never
 * give at all: the employment trio is all-or-nothing, an emergency-contact
 * email must be well formed *if* typed. Constraints pass vacuously on a blank
 * draft, so counting them as satisfied would open an untouched step at a third
 * done.
 */
export type CheckoutCheckKind = "required" | "constraint";

/**
 * One thing a step asks for, and whether the draft currently provides it.
 *
 * The ordered list of these per step is the single definition of completion:
 * the blocking message is the first one failing, the step is done when none
 * fail, and the share of the progress bar it has earned is how many of them
 * pass. Three readings, one array — the shape that keeps them from drifting.
 */
export interface CheckoutCheck {
  /** Stable identifier, e.g. `account.email`. What tests anchor to. */
  id: string;
  kind: CheckoutCheckKind;
  /** Why this check fails, in the applicant's words, or null when it passes. */
  error: string | null;
}

/** What the API answers with, and what the confirmation panel renders. */
export interface CheckoutSubmitResult {
  referenceNumber: string;
  applicationId: string;
  /** True when the submission also created the applicant's account. */
  accountCreated: boolean;
  email: string;
}
