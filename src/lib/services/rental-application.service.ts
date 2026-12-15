/**
 * PropertyPro - Rental Application Service
 *
 * Owns everything that happens when someone applies for a unit through the
 * public checkout: resolving the unit, registering the applicant when they are
 * new, storing the application, and telling staff about it. It also owns the
 * other end of the lifecycle — turning an approved application into the draft
 * lease its captured terms describe.
 *
 * Route handlers stay thin on purpose. This is the part that must behave the
 * same whether it was reached from the marketing site or the dashboard.
 */

import mongoose from "mongoose";
import { Application, Lease, Property, User } from "@/models";
import {
  ApplicationSource,
  ApplicationStatus,
  ApplicationFeeStatus,
  LeaseStatus,
  PropertyStatus,
  UserRole,
} from "@/types";
import type { IApplication } from "@/types";
import { emailService } from "@/lib/email-service";
import {
  notificationService,
  NotificationType,
  NotificationPriority,
} from "@/lib/notification-service";
import { setUserPassword, deleteUserCredentials } from "@/lib/auth-credentials";
import { derivePetsOk } from "@/lib/listings/public-listings";
import {
  describeClashingLease,
  findClashingUnitLease,
  getPendingReservedUnitIds,
} from "@/lib/leases/unit-availability";
import { normalizePhoneNumber } from "@/lib/utils";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import {
  DEFAULT_APPLICATION_FEE,
  PET_DEPOSIT_PER_ANIMAL,
  calculateLeaseEndDate,
  formatMoveInLabel,
  incomeRequirement,
  leaseTermLabel,
  meetsIncomeRequirement,
  occupantsSummary,
  quoteCheckout,
  rentToIncomeRatio,
  validateMoveInDate,
  validateOccupants,
  formatISODate,
} from "@/lib/checkout/checkout-algorithms";
import type { RentalApplicationInput } from "@/lib/validations";

/**
 * An error the applicant is meant to read. Carries the status the route should
 * answer with, so the service can say "409, that email is taken" without the
 * handler having to pattern-match on message text.
 */
export class RentalApplicationError extends Error {
  statusCode: number;
  /** Machine-readable, so the client can react (e.g. offer sign-in on 409). */
  code: string;

  constructor(message: string, statusCode = 400, code = "invalid_request") {
    super(message);
    this.name = "RentalApplicationError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** Statuses that mean "this application is still in play". */
const LIVE_APPLICATION_STATUSES = [
  ApplicationStatus.DRAFT,
  ApplicationStatus.SUBMITTED,
  ApplicationStatus.UNDER_REVIEW,
];

/**
 * Statuses that still need closing out once the unit is gone. Wider than
 * LIVE_APPLICATION_STATUSES by APPROVED: more than one applicant can be
 * approved for a home, and only one of them ends up living in it.
 */
const OPEN_APPLICATION_STATUSES = [
  ...LIVE_APPLICATION_STATUSES,
  ApplicationStatus.APPROVED,
];

const currency = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;

/** "Unit 2B" from free text an owner typed, which may already say "Unit". */
function unitHeading(unitNumber: string): string {
  return /^unit\b/i.test(unitNumber) ? unitNumber : `Unit ${unitNumber}`;
}

/**
 * The id behind a reference that may or may not have been populated.
 *
 * `String(doc.applicantId)` looks like it yields an id and does — right up
 * until something calls `.populate()` on that document, after which it yields
 * Mongoose's whole inspect dump. The routes here populate for their response
 * while the notification fan-out runs afterwards on the same document, so the
 * reference is populated by the time it is read. Reaching for `_id` first is
 * what makes the read order stop mattering.
 */
function refId(value: unknown): string {
  if (!value) return "";
  if (typeof value === "object" && "_id" in (value as Record<string, unknown>)) {
    const inner = (value as { _id?: unknown })._id;
    // A Mongoose ObjectId answers `_id` with itself, so this terminates.
    if (inner && inner !== value) return String(inner);
  }
  return String(value);
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

export interface RentalApplicationSubmitter {
  /** The signed-in applicant, when there is one. */
  userId?: string;
}

export interface RentalApplicationMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface RentalApplicationResult {
  application: IApplication;
  referenceNumber: string;
  accountCreated: boolean;
  email: string;
  /**
   * Sends the applicant's acknowledgement and the staff alerts.
   *
   * Handed back rather than awaited internally so the caller can flush the
   * response first. None of it affects whether the application exists — it is
   * already saved — but SMTP is slow and can hang, and making an applicant
   * watch a "Submitting…" spinner for the length of a mail handshake is the
   * difference between a checkout that feels instant and one that feels broken.
   *
   * Never rejects: individual failures are logged inside.
   */
  notify: () => Promise<void>;
}

/**
 * The unit being applied for, resolved and confirmed rentable.
 *
 * Availability is checked on the unit rather than the property: in a building
 * where one flat is free, the property rolls up as available and a
 * property-level check would happily accept an application for an occupied one.
 */
async function resolveRentableUnit(propertyId: string, unitId: string) {
  if (
    !mongoose.isValidObjectId(propertyId) ||
    !mongoose.isValidObjectId(unitId)
  ) {
    throw new RentalApplicationError("That home could not be found", 404, "not_found");
  }

  const property = await Property.findById(propertyId);
  if (!property) {
    throw new RentalApplicationError("That home could not be found", 404, "not_found");
  }

  const unit = (property.units ?? []).find(
    (candidate: { _id?: unknown }) => candidate?._id?.toString() === unitId
  );
  if (!unit) {
    throw new RentalApplicationError("That unit could not be found", 404, "not_found");
  }

  if (unit.status !== PropertyStatus.AVAILABLE) {
    throw new RentalApplicationError(
      "This unit has just been taken. Please choose another home.",
      409,
      "unit_unavailable"
    );
  }

  // A unit whose lease is out for signature keeps its AVAILABLE status by
  // design, so status alone would let a second applicant through a checkout the
  // listing page has already stopped linking to. Same helper the listing query
  // subtracts with, so the page and the server cannot answer differently.
  const reserved = await getPendingReservedUnitIds([property._id]);
  if (reserved.some((reservedId) => String(reservedId) === unitId)) {
    throw new RentalApplicationError(
      "This unit has just been reserved. Please choose another home.",
      409,
      "unit_unavailable"
    );
  }

  return { property, unit };
}

/**
 * The applicant, signed in or newly registered.
 *
 * A new account is created exactly as `/api/auth/register` creates one — TENANT
 * role, `tenantStatus` defaulting to "application_submitted" via the model — so
 * both entry points produce the same pending applicant, and the sign-in gate
 * treats them identically.
 */
async function resolveApplicant(
  input: RentalApplicationInput,
  submitter: RentalApplicationSubmitter
): Promise<{ user: any; created: boolean }> {
  if (input.account.mode === "existing") {
    if (!submitter.userId) {
      throw new RentalApplicationError(
        "Please sign in again to continue",
        401,
        "signin_required"
      );
    }

    const user = await User.findById(submitter.userId);
    if (!user || !user.isActive) {
      throw new RentalApplicationError(
        "Please sign in again to continue",
        401,
        "signin_required"
      );
    }
    return { user, created: false };
  }

  const email = input.account.email.toLowerCase().trim();

  // Checked up front for a clear message. The unique index is still the real
  // guard against two concurrent submissions racing past this read.
  const existing = await User.findOne({ email });
  if (existing) {
    throw new RentalApplicationError(
      "An account already exists for this email. Sign in to continue your application.",
      409,
      "email_taken"
    );
  }

  const user = new User({
    firstName: input.account.firstName,
    lastName: input.account.lastName,
    email,
    phone: normalizePhoneNumber(input.account.phone),
    role: UserRole.TENANT,
    isActive: true,
    emailVerified: null,
    dateOfBirth: input.account.dateOfBirth,
  });

  try {
    await user.save();
  } catch (error: unknown) {
    // Lost the race against a concurrent registration on the same address.
    if ((error as { code?: number })?.code === 11000) {
      throw new RentalApplicationError(
        "An account already exists for this email. Sign in to continue your application.",
        409,
        "email_taken"
      );
    }
    throw error;
  }

  // The credential lives on the Better Auth account record, not the user. This
  // writes through the raw driver and so cannot join a transaction — the caller
  // compensates by deleting the account if anything downstream fails.
  await setUserPassword(user._id, input.account.password, {
    revokeSessions: false,
  });

  return { user, created: true };
}

/**
 * Store a public rental application and run the notification fan-out.
 *
 * The record is saved first and the emails awaited afterwards, so a failed send
 * can never lose an application the applicant believes they submitted.
 */
export async function submitRentalApplication(
  input: RentalApplicationInput,
  submitter: RentalApplicationSubmitter = {},
  meta: RentalApplicationMeta = {}
): Promise<RentalApplicationResult> {
  const { property, unit } = await resolveRentableUnit(
    input.propertyId,
    input.unitId
  );

  // Re-validate the offer against the unit as it stands right now. The browser
  // checked the same rules, but a checkout tab left open for a week — or a
  // hand-edited payload — must not book a move-in the unit cannot honour.
  const moveInISO = formatISODate(input.leaseTerms.moveInDate);
  const moveInError = validateMoveInDate(moveInISO, {
    availableFrom: unit.availableFrom
      ? new Date(unit.availableFrom).toISOString()
      : null,
  });
  if (moveInError) {
    throw new RentalApplicationError(moveInError, 400, "invalid_move_in");
  }

  // The same derivation the listing page displayed, so the server cannot reject
  // a pet on a home whose page said "Pets OK".
  const occupantsError = validateOccupants(input.leaseTerms.occupants, {
    petsOk: derivePetsOk(property.amenities),
  });
  if (occupantsError) {
    throw new RentalApplicationError(occupantsError, 400, "invalid_occupants");
  }

  const { user: applicant, created: accountCreated } = await resolveApplicant(
    input,
    submitter
  );

  try {
    const existingApplication = await Application.findOne({
      unitId: input.unitId,
      applicantId: applicant._id,
      status: { $in: LIVE_APPLICATION_STATUSES },
    });
    if (existingApplication) {
      throw new RentalApplicationError(
        "You already have an application in progress for this home.",
        409,
        "duplicate_application"
      );
    }

    // Quoted server-side. Whatever totals the browser rendered are display
    // only — this is the figure that gets stored and shown to the reviewer.
    const quote = quoteCheckout({
      monthlyRent: unit.rentAmount,
      securityDeposit: unit.securityDeposit,
      moveInDate: moveInISO,
      termMonths: input.leaseTerms.termMonths,
      pets: input.leaseTerms.occupants.pets,
      petDepositPerAnimal: PET_DEPOSIT_PER_ANIMAL,
      applicationFee: DEFAULT_APPLICATION_FEE,
    });

    const annualIncome = input.profile.annualIncome;
    const employmentComplete = Boolean(
      input.profile.employer &&
        input.profile.position &&
        input.profile.employmentStartDate
    );

    const application = new Application({
      referenceNumber: undefined, // stamped by the model's pre-save hook
      propertyId: property._id,
      unitId: unit._id,
      applicantId: applicant._id,
      status: ApplicationStatus.SUBMITTED,
      source: ApplicationSource.PUBLIC_CHECKOUT,
      submittedAt: new Date(),
      // Applying is free on a default install; the amount is still recorded so
      // an install that starts charging has a value to reconcile against.
      applicationFee: {
        amount: quote.applicationFee,
        status:
          quote.applicationFee > 0
            ? ApplicationFeeStatus.PENDING
            : ApplicationFeeStatus.WAIVED,
      },
      personalInfo: {
        firstName: applicant.firstName,
        lastName: applicant.lastName,
        email: applicant.email,
        phone: applicant.phone,
        dateOfBirth: applicant.dateOfBirth,
      },
      ...(employmentComplete
        ? {
            employmentInfo: {
              employer: input.profile.employer,
              position: input.profile.position,
              income: annualIncome,
              startDate: input.profile.employmentStartDate,
              employerContact: input.profile.employerContact || undefined,
            },
          }
        : {}),
      emergencyContacts: [
        {
          name: input.profile.emergencyContactName,
          relationship: input.profile.emergencyContactRelationship || undefined,
          phone: input.profile.emergencyContactPhone,
          email: input.profile.emergencyContactEmail || undefined,
        },
      ],
      // The checkout asks where the applicant lives now, not a full address
      // history. `previousAddresses` wants a move-in/move-out pair, which a
      // current tenancy has no honest answer for, so it goes in additionalInfo
      // where a reviewer will actually read it.
      previousAddresses: [],
      leaseTerms: {
        moveInDate: input.leaseTerms.moveInDate,
        termMonths: input.leaseTerms.termMonths,
        endDate: calculateLeaseEndDate(
          input.leaseTerms.moveInDate,
          input.leaseTerms.termMonths
        ),
        occupants: input.leaseTerms.occupants,
        petDetails: input.leaseTerms.petDetails || undefined,
        vehicles: input.leaseTerms.vehicles || undefined,
      },
      pricing: {
        rentAmount: quote.monthlyRent,
        securityDeposit: quote.securityDeposit,
        proratedFirstMonthRent: quote.firstMonthRent,
        petDeposit: quote.petDeposit,
        applicationFee: quote.applicationFee,
        dueAtSigning: quote.dueAtSigning,
      },
      screening: {
        consentedAt: new Date(),
        annualIncome,
        rentToIncomeRatio: rentToIncomeRatio(annualIncome, unit.rentAmount),
        meetsIncomeRequirement: meetsIncomeRequirement(
          annualIncome,
          unit.rentAmount
        ),
      },
      additionalInfo: {
        pets: input.leaseTerms.petDetails || undefined,
        vehicles: input.leaseTerms.vehicles || undefined,
        reasonForMoving: input.profile.reasonForMoving || undefined,
        additionalNotes:
          [
            `Current address: ${input.profile.currentAddress}`,
            input.profile.currentLandlordName &&
              `Current landlord: ${input.profile.currentLandlordName}`,
            input.profile.currentLandlordContact &&
              `Landlord contact: ${input.profile.currentLandlordContact}`,
            input.profile.additionalNotes,
          ]
            .filter(Boolean)
            .join("\n") || undefined,
      },
    });

    await application.save();

    const context: ApplicationNotificationContext = {
      propertyLabel: property.name,
      unitLabel: unitHeading(unit.unitNumber),
      moveInLabel: formatMoveInLabel(input.leaseTerms.moveInDate),
      termLabel: leaseTermLabel(input.leaseTerms.termMonths),
      occupantsLabel: occupantsSummary(input.leaseTerms.occupants),
      monthlyRent: currency(unit.rentAmount),
      dueAtSigning: currency(quote.dueAtSigning),
      incomeSummary: annualIncome
        ? `${currency(annualIncome)}/yr — ${rentToIncomeRatio(
            annualIncome,
            unit.rentAmount
          )}x rent (${
            meetsIncomeRequirement(annualIncome, unit.rentAmount)
              ? "meets"
              : "below"
          } the ${currency(incomeRequirement(unit.rentAmount))} guideline)`
        : "Not provided",
      accountCreated,
    };

    return {
      application,
      referenceNumber: application.referenceNumber!,
      accountCreated,
      email: applicant.email,
      notify: async () => {
        try {
          await Promise.all([
            acknowledgeApplicant(application, applicant, context),
            notifyStaffOfApplication(application, applicant, context),
          ]);
        } catch (error) {
          // Both halves already swallow their own delivery failures; this is
          // the backstop for anything else, because a rejection here would be
          // unhandled — the caller has long since answered the applicant.
          console.error("Application notification fan-out failed:", error);
        }
      },
    };
  } catch (error) {
    // Compensating rollback. An account created moments ago and then orphaned
    // would hold the applicant's email hostage: their retry would be refused as
    // a duplicate, against an account nobody can sign in to.
    if (accountCreated) {
      try {
        await deleteUserCredentials(applicant._id);
        await User.deleteOne({ _id: applicant._id });
      } catch (cleanupError) {
        console.error(
          "Failed to roll back a partially created applicant:",
          cleanupError
        );
      }
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

interface ApplicationNotificationContext {
  propertyLabel: string;
  unitLabel: string;
  moveInLabel: string;
  termLabel: string;
  occupantsLabel: string;
  monthlyRent: string;
  dueAtSigning: string;
  incomeSummary: string;
  accountCreated: boolean;
}

/**
 * Staff who should hear about a new application: every active admin and
 * manager, matched on base role, exactly as inquiries are routed.
 */
async function findNotifiableStaff() {
  return User.find({
    role: { $in: [UserRole.ADMIN, UserRole.MANAGER] },
    isActive: true,
    deletedAt: null,
  })
    .select("_id firstName lastName email")
    .lean();
}

async function acknowledgeApplicant(
  application: IApplication,
  applicant: { email: string; firstName: string },
  context: ApplicationNotificationContext
): Promise<void> {
  try {
    await emailService.sendRentalApplicationAcknowledgement({
      to: applicant.email,
      firstName: applicant.firstName,
      referenceNumber: application.referenceNumber!,
      propertyLabel: context.propertyLabel,
      unitLabel: context.unitLabel,
      moveInLabel: context.moveInLabel,
      termLabel: context.termLabel,
      dueAtSigning: context.dueAtSigning,
      accountCreated: context.accountCreated,
    });
  } catch (error) {
    console.error("Failed to send application acknowledgement:", error);
  }
}

/**
 * Notify staff in-app (which also raises push and the realtime bell) and by
 * email. Delivery failures are logged, never thrown: an SMTP outage must not
 * cost us the application itself.
 */
async function notifyStaffOfApplication(
  application: IApplication,
  applicant: { firstName: string; lastName: string; email: string; phone?: string },
  context: ApplicationNotificationContext
): Promise<void> {
  const staff = await findNotifiableStaff();
  if (staff.length === 0) return;

  const applicantName = `${applicant.firstName} ${applicant.lastName}`.trim();
  const applicationId = application._id.toString();

  await Promise.all(
    staff.map(async (member: any) => {
      const memberName =
        `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim() || "there";

      try {
        await notificationService.sendNotification({
          type: NotificationType.RENTAL_APPLICATION,
          priority: NotificationPriority.HIGH,
          userId: String(member._id),
          title: `New application from ${applicantName}`,
          message: `${context.unitLabel} at ${context.propertyLabel} — move-in ${context.moveInLabel}, ${context.termLabel}`,
          // The email below carries the full detail; the generic notification
          // email would only repeat a worse version of it.
          preferences: { email: false, inApp: true },
          data: {
            actionUrl: `/dashboard/applications/${applicationId}`,
            applicationId,
            referenceNumber: application.referenceNumber,
          },
        });
      } catch (error) {
        console.error("Failed to raise application notification:", error);
      }

      if (!member.email) return;

      try {
        await emailService.sendRentalApplicationAlert({
          to: member.email,
          staffName: memberName,
          referenceNumber: application.referenceNumber!,
          applicationId,
          applicantName,
          applicantEmail: applicant.email,
          applicantPhone: applicant.phone,
          propertyLabel: context.propertyLabel,
          unitLabel: context.unitLabel,
          moveInLabel: context.moveInLabel,
          termLabel: context.termLabel,
          occupantsLabel: context.occupantsLabel,
          monthlyRent: context.monthlyRent,
          incomeSummary: context.incomeSummary,
        });
      } catch (error) {
        console.error("Failed to email application alert:", error);
      }
    })
  );
}

// ---------------------------------------------------------------------------
// Approval -> draft lease
// ---------------------------------------------------------------------------

/**
 * Defaults for a lease nobody has configured yet, matching what the dashboard's
 * lease form pre-fills. A draft created here is meant to be opened and adjusted
 * before it is sent for signature, not signed as-is.
 */
const DRAFT_LEASE_DEFAULTS = {
  rentDueDay: 1,
  lateFeeAmount: 50,
  lateFeeGracePeriodDays: 5,
} as const;

export interface DraftLeaseOutcome {
  lease: any | null;
  /** Why no lease was created, for the reviewer. Null when one was. */
  warning: string | null;
}

/**
 * Turn an approved application into a DRAFT lease.
 *
 * Never throws for a business reason: the approval decision is the reviewer's
 * and has already been made, so a unit taken in the meantime downgrades to a
 * warning rather than unwinding it. The reviewer sees why and creates the lease
 * by hand.
 */
export async function createDraftLeaseFromApplication(
  application: IApplication,
  session?: mongoose.ClientSession
): Promise<DraftLeaseOutcome> {
  if (!application.unitId || !application.leaseTerms) {
    return {
      lease: null,
      warning: null, // A pre-checkout application; nothing to build from.
    };
  }

  const { leaseTerms, pricing } = application;

  const property = await Property.findById(application.propertyId).session(
    session ?? null
  );
  if (!property) {
    return { lease: null, warning: "The property could not be found." };
  }

  const unitId = application.unitId.toString();
  const unit = (property.units ?? []).find(
    (candidate: { _id?: unknown }) => candidate?._id?.toString() === unitId
  );
  if (!unit) {
    return { lease: null, warning: "The unit is no longer part of this property." };
  }
  if (unit.status !== PropertyStatus.AVAILABLE) {
    return {
      lease: null,
      warning:
        "The requested unit is no longer available, so no lease was drafted.",
    };
  }

  // The same rule POST /api/leases enforces, from the same helper — two leases
  // must never claim one unit over the same dates. Drafts count here even
  // though they leave the unit on the market: approving a second applicant for
  // a home that already has a draft used to produce a second draft in silence.
  const clashing = await findClashingUnitLease(
    {
      propertyId: application.propertyId,
      unitId: application.unitId,
      startDate: leaseTerms.moveInDate,
      endDate: leaseTerms.endDate,
    },
    { session }
  );

  if (clashing) {
    return {
      lease: null,
      warning: `${describeClashingLease(
        clashing
      )} already covers these dates for this unit, so no lease was drafted.`,
    };
  }

  const rentAmount = pricing?.rentAmount ?? unit.rentAmount;
  const securityDeposit = pricing?.securityDeposit ?? unit.securityDeposit;

  const lease = new Lease({
    propertyId: application.propertyId,
    unitId: application.unitId,
    tenantId: application.applicantId,
    applicationId: application._id,
    startDate: leaseTerms.moveInDate,
    endDate: leaseTerms.endDate,
    status: LeaseStatus.DRAFT,
    terms: {
      rentAmount,
      securityDeposit,
      lateFee: DRAFT_LEASE_DEFAULTS.lateFeeAmount,
      // Only carried when there are pets — a $0 pet deposit on a pet-free lease
      // is noise in every view that renders the terms.
      ...(pricing?.petDeposit ? { petDeposit: pricing.petDeposit } : {}),
      utilities: [],
      restrictions: [],
      paymentConfig: {
        rentDueDay: DRAFT_LEASE_DEFAULTS.rentDueDay,
        lateFeeConfig: {
          enabled: true,
          gracePeriodDays: DRAFT_LEASE_DEFAULTS.lateFeeGracePeriodDays,
          feeType: "fixed",
          feeAmount: DRAFT_LEASE_DEFAULTS.lateFeeAmount,
          compoundDaily: false,
          notificationDays: [3, 7, 14],
        },
        autoGenerateInvoices: true,
        autoEmailInvoices: false,
        autoCreatePayments: false,
        prorationEnabled: true,
        advancePaymentMonths: 0,
      },
    },
    notes: `Drafted from application ${application.referenceNumber ?? application._id}.`,
  });

  await lease.save({ session: session ?? undefined });

  return { lease, warning: null };
}

/**
 * Convenience wrapper for callers outside an existing transaction.
 * The approve route runs inside one already and calls the function above.
 */
export async function draftLeaseForApplication(
  application: IApplication
): Promise<DraftLeaseOutcome> {
  return withOptionalTransaction((session) =>
    createDraftLeaseFromApplication(application, session)
  );
}

// ---------------------------------------------------------------------------
// Telling the applicant what was decided
// ---------------------------------------------------------------------------

/**
 * The property and unit an application names, as labels.
 *
 * Tolerant of a populated or unpopulated `propertyId`, because the routes call
 * this both before and after populating. Returns nulls rather than throwing —
 * a missing label must not cost the applicant their notification.
 */
async function resolveApplicationLabels(application: IApplication) {
  const propertyRef = application.propertyId as unknown as
    | { _id?: unknown; name?: string }
    | mongoose.Types.ObjectId;

  let property: { _id?: unknown; name?: string; units?: unknown[] } | null =
    null;

  if (
    propertyRef &&
    typeof propertyRef === "object" &&
    "name" in propertyRef &&
    (propertyRef as { name?: string }).name
  ) {
    property = propertyRef as { _id?: unknown; name?: string };
  }

  // Populated or not, the unit label needs the embedded units array, which the
  // routes never populate. One read covers both cases.
  //
  // Through the raw collection on purpose: Property's pre-find hook hides
  // soft-deleted rows, and the loudest caller here is the property-deletion
  // path, whose declines are sent after the property is gone. Going through the
  // model would name every one of those homes "the property" in the very email
  // explaining that it is no longer available.
  const propertyId = refId(propertyRef);
  const loaded = mongoose.isValidObjectId(propertyId)
    ? ((await Property.collection.findOne(
        { _id: new mongoose.Types.ObjectId(propertyId) },
        { projection: { name: 1, "units._id": 1, "units.unitNumber": 1 } }
      )) as {
        name?: string;
        units?: Array<{ _id?: unknown; unitNumber?: string }>;
      } | null)
    : null;

  if (loaded) property = loaded;

  const unit = application.unitId
    ? (loaded?.units ?? []).find(
        (candidate) => String(candidate?._id) === String(application.unitId)
      )
    : undefined;

  return {
    propertyLabel: property?.name ?? "the property",
    unitLabel: unit?.unitNumber ? unitHeading(unit.unitNumber) : null,
  };
}

export type ApplicationDecision = "approved" | "declined";

export interface ApplicantDecisionOptions {
  /** The reviewer's note, when there is one worth passing on. */
  notes?: string;
  /**
   * Shown on an approval so the applicant knows what happens next. Omitted
   * when approval did not produce a lease — promising a lease that does not
   * exist is worse than saying nothing.
   */
  leaseDrafted?: boolean;
}

/**
 * Tell the applicant what was decided, by email and in-app.
 *
 * Until this existed, staff were emailed the moment an application arrived and
 * the applicant heard nothing ever again: the acknowledgement said "you'll hear
 * back by email once it has been reviewed" and nothing in the codebase made
 * that true.
 *
 * Never throws. The decision is already committed; a mail outage must not turn
 * a successful approval into a 500 the reviewer retries.
 */
export async function notifyApplicantOfDecision(
  application: IApplication,
  decision: ApplicationDecision,
  options: ApplicantDecisionOptions = {}
): Promise<void> {
  try {
    // Resolved once, through refId: the approve and reject routes populate the
    // application for their response while this runs afterwards on the same
    // document, so by now the reference may be a whole User document.
    const applicantId = refId(application.applicantId);
    if (!applicantId) return;

    const applicant = await User.findById(applicantId)
      .select("firstName email")
      .lean<{ firstName?: string; email?: string }>();
    if (!applicant?.email) return;

    const { propertyLabel, unitLabel } = await resolveApplicationLabels(
      application
    );
    const homeLabel = unitLabel ? `${unitLabel} at ${propertyLabel}` : propertyLabel;
    const referenceNumber =
      application.referenceNumber ?? String(application._id);

    try {
      await notificationService.sendNotification({
        type: NotificationType.RENTAL_APPLICATION,
        priority: NotificationPriority.HIGH,
        userId: applicantId,
        title:
          decision === "approved"
            ? "Your application was approved"
            : "Update on your application",
        message:
          decision === "approved"
            ? `${homeLabel} — we'll be in touch with your lease next.`
            : `${homeLabel} — this home is no longer being offered to you.`,
        // The email below carries the full wording; the generic notification
        // email would only repeat a worse version of it.
        preferences: { email: false, inApp: true },
        data: {
          actionUrl: `/dashboard/applications/${application._id}`,
          applicationId: String(application._id),
          referenceNumber,
        },
      });
    } catch (error) {
      console.error("Failed to raise applicant decision notification:", error);
    }

    if (decision === "approved") {
      await emailService.sendRentalApplicationApproved({
        to: applicant.email,
        firstName: applicant.firstName ?? "there",
        referenceNumber,
        homeLabel,
        moveInLabel: application.leaseTerms?.moveInDate
          ? formatMoveInLabel(application.leaseTerms.moveInDate)
          : null,
        leaseDrafted: Boolean(options.leaseDrafted),
        notes: options.notes,
      });
      return;
    }

    await emailService.sendRentalApplicationDeclined({
      to: applicant.email,
      firstName: applicant.firstName ?? "there",
      referenceNumber,
      homeLabel,
      notes: options.notes,
    });
  } catch (error) {
    console.error("Failed to notify the applicant of a decision:", error);
  }
}

// ---------------------------------------------------------------------------
// Closing out the applicants who did not get the home
// ---------------------------------------------------------------------------

export interface CompetingApplicationOutcome {
  closed: number;
  /** Ids of the applications that were closed, for the caller's log. */
  applicationIds: string[];
  /**
   * Sends the declines. Already awaited by the time you see it unless the
   * caller asked to defer, in which case it is still pending and theirs to run
   * — the same contract as {@link RentalApplicationResult.notify}, and for the
   * same reason: the mail transport has no timeout, so a route that would
   * otherwise hold a request open behind a hung SMTP handshake can flush its
   * response first. Never rejects.
   */
  notify: () => Promise<void>;
}

/**
 * Close the other live applications for a unit once it has actually been let.
 *
 * Called when a lease activates, not when an application is approved: an
 * approval can still fall through (the draft is never signed, the applicant
 * walks), and closing the runners-up at that point would throw away the queue
 * the reviewer needs if it does. Activation is the point of no return.
 *
 * Deliberately touches only the Application documents. The losing applicants
 * may well have other applications in flight elsewhere in the portfolio, so
 * their `tenantStatus` is left alone — that field tracks the person, not this
 * application, and the reject route's own status handling is for the
 * single-application case.
 *
 * Never throws for a business reason; the lease is already active.
 */
export async function closeOpenApplications(input: {
  propertyId: unknown;
  /** Narrow to one unit. Omit to close the whole property's queue. */
  unitId?: unknown;
  /** The winning application, when the closure came from a lease. */
  keepApplicationId?: unknown;
  actorId?: string;
  /** Told to the applicant verbatim, so it has to read as an explanation. */
  reason: string;
  /** Hand the declines back unsent instead of awaiting them here. */
  deferNotifications?: boolean;
}): Promise<CompetingApplicationOutcome> {
  const query: Record<string, unknown> = {
    propertyId: input.propertyId,
    status: { $in: OPEN_APPLICATION_STATUSES },
    deletedAt: null,
  };
  if (input.unitId) {
    query.unitId = input.unitId;
  }
  if (input.keepApplicationId) {
    query._id = { $ne: input.keepApplicationId };
  }

  const open = await Application.find(query);
  const closed: string[] = [];
  const toNotify: IApplication[] = [];

  for (const application of open) {
    try {
      // Instance method; IApplication declares data, not behaviour — the same
      // reason the approve and reject routes hold their application as `any`.
      await (application as any).reject(input.actorId, input.reason);
      closed.push(String(application._id));
      toNotify.push(application);
    } catch (error) {
      console.error(`Failed to close application ${application._id}:`, error);
    }
  }

  // Runs only after every close has committed, and fanned out rather than
  // walked: the unit path runs while its caller holds the unit lifecycle lock,
  // so the mail handshakes go out side by side instead of one activation
  // waiting on as many round-trips as there were losing applicants.
  // `notifyApplicantOfDecision` swallows its own failures, so this cannot
  // reject and undo a closure that already happened.
  const notify = async () => {
    await Promise.all(
      toNotify.map((application) =>
        notifyApplicantOfDecision(application, "declined", {
          notes: input.reason,
        })
      )
    );
  };
  if (!input.deferNotifications) {
    await notify();
  }

  if (closed.length > 0) {
    // Nothing renders LeaseLifecycleResult.warnings today, so the server log is
    // where an operator would go looking for why an applicant was declined
    // without anyone clicking Reject.
    console.info(
      `Declined ${closed.length} application(s) for ${
        input.unitId
          ? `unit ${refId(input.unitId)}`
          : `property ${refId(input.propertyId)}`
      }: ${closed.join(", ")}`
    );
  }

  return { closed: closed.length, applicationIds: closed, notify };
}

/**
 * The unit-scoped case: a home was let, so everyone else queued for it is out.
 * Kept as its own name because that is the event the lifecycle DAL reports.
 */
export async function closeCompetingApplications(input: {
  propertyId: unknown;
  unitId: unknown;
  keepApplicationId?: unknown;
  actorId?: string;
}): Promise<CompetingApplicationOutcome> {
  return closeOpenApplications({
    ...input,
    reason: "This home has been leased to another applicant.",
  });
}
