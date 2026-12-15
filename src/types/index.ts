/**
 * PropertyPro - Core Type Definitions
 * Comprehensive TypeScript interfaces for the Property Management System
 */

import { ClientSession, Document, Types } from "mongoose";

// ============================================================================
// USER TYPES - SINGLE COMPANY ARCHITECTURE
// ============================================================================

export enum UserRole {
  ADMIN = "admin", // Property Admin - Full system access
  MANAGER = "manager", // Property Manager - Management access
  TENANT = "tenant", // Tenant - Limited access to own data
}

// ============================================================================
// ROLE MANAGEMENT TYPES
// ============================================================================

export interface IRoleConfig {
  _id?: string;
  name: string;
  label: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  isActive: boolean;
  color: "default" | "destructive" | "outline" | "secondary";
  userCount: number;
  canEdit: boolean;
  canDelete: boolean;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

// User instance methods interface
export interface IUserMethods {
  changeStatus(
    newStatus: string,
    changedBy: string,
    reason?: string,
    notes?: string,
    moveDate?: Date,
  ): Promise<Document>;
  approveApplication(
    changedBy: string,
    reason?: string,
    notes?: string,
  ): Promise<Document>;
  rejectApplication(
    changedBy: string,
    reason?: string,
    notes?: string,
  ): Promise<Document>;
  softDelete(): Promise<Document>;
  restore(): Promise<Document>;
}

export interface IUser extends Document, IUserMethods {
  _id: Types.ObjectId;
  email: string;
  /** Address this account signed up with, kept when a soft-deleted user's email was released for reuse. */
  originalEmail?: string;
  password?: string;
  firstName: string;
  lastName: string;
  phone?: string;
  role: string;
  avatar?: string;
  bio?: string;
  location?: string;
  city?: string;
  website?: string;
  address?: string;
  isActive: boolean;
  emailVerified?: Date;
  lastLogin?: Date;
  passwordChangedAt?: Date;
  failedLoginAttempts?: number;
  isLocked?: boolean;
  lockedUntil?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
  // Tenant-specific fields (only applicable when role is 'tenant')
  dateOfBirth?: Date;
  ssn?: string; // Encrypted
  employmentInfo?: {
    employer: string;
    position: string;
    income: number;
    startDate: Date;
  };
  emergencyContacts: IEmergencyContact[];
  documents: string[]; // File paths
  creditScore?: number;
  backgroundCheckStatus?: "pending" | "approved" | "rejected";
  // Enhanced tenant status management
  tenantStatus?:
    | "application_submitted"
    | "under_review"
    | "approved"
    | "active"
    | "inactive"
    | "moved_out"
    | "terminated";
  applicationDate: Date;
  moveInDate?: Date;
  moveOutDate?: Date;
  // Additional tenant fields
  screeningScore?: number;
  applicationNotes?: string;
  currentLeaseId?: Types.ObjectId;
  leaseHistory?: Array<{
    leaseId: Types.ObjectId;
    startDate: Date;
    endDate?: Date;
    status: "active" | "completed" | "terminated" | "cancelled";
  }>;
  statusHistory?: Array<{
    status: string;
    changedBy: Types.ObjectId;
    changedAt: Date;
    reason?: string;
    notes?: string;
  }>;
  preferredContactMethod?: "email" | "phone" | "text" | "app";
  emergencyContactVerified?: boolean;
  backgroundCheckCompletedAt?: Date;
  lastStatusUpdate?: Date;
  displayStatus?: string;
  statusColor?: string;
  // Notification preferences
  notificationPreferences?: {
    calendar?: {
      email?: {
        enabled?: boolean;
        invitations?: boolean;
        reminders?: boolean;
        updates?: boolean;
        cancellations?: boolean;
        dailyDigest?: boolean;
        weeklyDigest?: boolean;
      };
      sms?: {
        enabled?: boolean;
        reminders?: boolean;
        urgentUpdates?: boolean;
      };
      push?: {
        enabled?: boolean;
        reminders?: boolean;
        updates?: boolean;
        invitations?: boolean;
      };
      reminderTiming?: {
        default?: number[];
        highPriority?: number[];
        lowPriority?: number[];
      };
      digestTiming?: {
        dailyTime?: string;
        weeklyDay?: number;
        weeklyTime?: string;
      };
      quietHours?: {
        enabled?: boolean;
        startTime?: string;
        endTime?: string;
        timezone?: string;
      };
    };
  };
}

// ============================================================================
// PROPERTY TYPES
// ============================================================================

export enum PropertyType {
  APARTMENT = "apartment",
  HOUSE = "house",
  CONDO = "condo",
  TOWNHOUSE = "townhouse",
  COMMERCIAL = "commercial",
  OFFICE = "office",
  RETAIL = "retail",
}

export enum PropertyStatus {
  AVAILABLE = "available",
  OCCUPIED = "occupied",
  MAINTENANCE = "maintenance",
  UNAVAILABLE = "unavailable",
}

/**
 * Resolved map position for an address. Optional throughout: properties
 * created before geocoding existed carry none, and an owner may type an
 * address the geocoder cannot place. Every map surface treats a missing
 * `coordinates` as "no map", never as 0,0 (which is a real place in the
 * Atlantic).
 */
export interface IGeoPoint {
  lat: number;
  lng: number;
}

export interface IAddress {
  street: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  coordinates?: IGeoPoint;
  /**
   * Google Place ID for the selection. Stable across geocoder revisions, so
   * it — not the lat/lng — is what a re-geocode should key off.
   */
  placeId?: string;
  /** Google's own one-line rendering of the place the owner picked. */
  formattedAddress?: string;
  /** When `coordinates` was last resolved, for staleness checks/backfills. */
  geocodedAt?: Date;
}

export interface IAmenity {
  name: string;
  description?: string;
  category: string;
}

export interface IPropertyAttachment {
  fileName: string;
  fileUrl: string;
  fileSize: number;
  fileType: string;
  uploadedAt: Date;
  uploadedBy?: Types.ObjectId;
}

// Built-in unit types; admins may add custom ones via Property Configuration
// settings, so consumers must accept any string while keeping autocomplete.
export type UnitTypeValue =
  | "apartment"
  | "house"
  | "studio"
  | "penthouse"
  | "loft"
  | "room"
  | (string & {});

// Embedded Unit Interface for unified property-unit model
export interface IEmbeddedUnit {
  _id?: Types.ObjectId;
  unitNumber: string;
  unitType: UnitTypeValue;
  floor?: number;
  bedrooms: number;
  bathrooms: number;
  squareFootage: number;
  rentAmount: number;
  securityDeposit: number;
  status: PropertyStatus;

  // Unit-specific features
  balcony?: boolean;
  patio?: boolean;
  garden?: boolean;
  dishwasher?: boolean;
  inUnitLaundry?: boolean;
  hardwoodFloors?: boolean;
  fireplace?: boolean;
  walkInClosets?: boolean;
  centralAir?: boolean;
  ceilingFans?: boolean;

  // Appliances
  appliances?: {
    refrigerator?: boolean;
    stove?: boolean;
    oven?: boolean;
    microwave?: boolean;
    dishwasher?: boolean;
    washer?: boolean;
    dryer?: boolean;
    washerDryerHookups?: boolean;
  };

  // Parking
  parking?: {
    included: boolean;
    spaces?: number;
    type?: "garage" | "covered" | "open" | "street";
    gated?: boolean;
    assigned?: boolean;
  };

  // Utilities
  utilities?: {
    electricity?: "included" | "tenant" | "shared";
    water?: "included" | "tenant" | "shared";
    gas?: "included" | "tenant" | "shared";
    internet?: "included" | "tenant" | "shared";
    cable?: "included" | "tenant" | "shared";
    heating?: "included" | "tenant" | "shared";
    cooling?: "included" | "tenant" | "shared";
    trash?: "included" | "tenant" | "shared";
    sewer?: "included" | "tenant" | "shared";
  };

  // Additional details
  notes?: string;
  images?: string[];
  /** Optional video tour — YouTube/Vimeo link or a direct video file URL. */
  videoUrl?: string;
  availableFrom?: Date;
  lastRenovated?: Date;

  attachments?: IPropertyAttachment[];

  // Current tenant information
  currentTenantId?: Types.ObjectId;
  currentLeaseId?: Types.ObjectId;
}

// Built-in property types plus admin-configured custom types (see Property
// Configuration settings) — accepts any string while keeping enum autocomplete.
export type PropertyTypeValue = PropertyType | (string & {});

export interface IProperty extends Document {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  type: PropertyTypeValue;
  status: PropertyStatus;
  address: IAddress;
  // Note: bedrooms, bathrooms, squareFootage, rentAmount, securityDeposit
  // are now stored only at the unit level in the units array
  yearBuilt?: number;
  amenities: IAmenity[];

  // Enhanced fields
  isMultiUnit: boolean;
  totalUnits: number;
  // Unified approach: units are embedded in the property document
  units: IEmbeddedUnit[];
  attachments: IPropertyAttachment[];

  images: string[];
  /** Optional building-level video tour; units fall back to it. */
  videoUrl?: string;
  ownerId: Types.ObjectId;
  managerId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;

  // Instance methods for property status management
  calculatePropertyStatus(): PropertyStatus;
  updatePropertyStatusFromUnits(): Promise<PropertyStatus>;
  updateStatus(status: PropertyStatus): Promise<IProperty>;
  softDelete(): Promise<IProperty>;
  restore(): Promise<IProperty>;
}

// ============================================================================
// UNIT TYPES
// ============================================================================

export interface IUnitParking {
  included: boolean;
  spaces?: number;
  type?: "garage" | "covered" | "open" | "street";
}

export interface IUnitUtilities {
  electricity?: "included" | "tenant" | "shared";
  water?: "included" | "tenant" | "shared";
  gas?: "included" | "tenant" | "shared";
  internet?: "included" | "tenant" | "shared";
  cable?: "included" | "tenant" | "shared";
  heating?: "included" | "tenant" | "shared";
  cooling?: "included" | "tenant" | "shared";
}

// ============================================================================
// TENANT TYPES
// ============================================================================

export interface IEmergencyContact {
  name: string;
  relationship: string;
  phone: string;
  email?: string;
}

export interface ITenant extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  dateOfBirth?: Date;
  ssn?: string; // Encrypted
  employmentInfo?: {
    employer: string;
    position: string;
    income: number;
    startDate: Date;
  };
  emergencyContacts: IEmergencyContact[];
  documents: string[]; // File paths
  stripeCustomerId?: string;
  creditScore?: number;
  backgroundCheckStatus?: "pending" | "approved" | "rejected";
  applicationDate: Date;
  moveInDate?: Date;
  moveOutDate?: Date;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// APPLICATION TYPES
// ============================================================================

export enum ApplicationStatus {
  DRAFT = "draft",
  SUBMITTED = "submitted",
  UNDER_REVIEW = "under_review",
  APPROVED = "approved",
  REJECTED = "rejected",
  WITHDRAWN = "withdrawn",
}

export enum ApplicationFeeStatus {
  PENDING = "pending",
  PAID = "paid",
  REFUNDED = "refunded",
  WAIVED = "waived",
}

export interface IApplicationFee {
  amount: number;
  status: ApplicationFeeStatus;
  paymentMethod?: string;
  transactionId?: string;
  paidAt?: Date;
}

export interface IApplicationDocument {
  type: string;
  fileName: string;
  fileUrl: string;
  uploadedAt: Date;
  verified?: boolean;
}

/** Where an application came from — a public checkout, or staff data entry. */
export enum ApplicationSource {
  PUBLIC_CHECKOUT = "public_checkout",
  DASHBOARD = "dashboard",
}

/**
 * The lease the applicant is actually asking for, captured at checkout.
 *
 * This is what turns an application into something actionable: without a
 * requested move-in date and term, approving one leaves staff to re-key every
 * figure by hand before a lease can exist.
 */
export interface IApplicationLeaseTerms {
  moveInDate: Date;
  termMonths: number;
  /** Derived from move-in + term at submit time; stored so it cannot drift. */
  endDate: Date;
  occupants: {
    adults: number;
    children: number;
    pets: number;
  };
  petDetails?: string;
  vehicles?: string;
}

/**
 * What was quoted when the application was submitted, computed server-side.
 *
 * A snapshot, deliberately: rent on the unit may be edited afterwards, and the
 * reviewer needs to see the offer the applicant actually accepted.
 */
export interface IApplicationPricing {
  rentAmount: number;
  securityDeposit: number;
  /** First month, prorated when the move-in date is not the 1st. */
  proratedFirstMonthRent: number;
  petDeposit: number;
  applicationFee: number;
  dueAtSigning: number;
}

/** Pre-qualification signal shown to the applicant and stored for review. */
export interface IApplicationScreening {
  consentedAt: Date;
  annualIncome?: number;
  /** Gross annual income divided by annual rent, to two decimals. */
  rentToIncomeRatio?: number;
  /** Whether the income clears the conventional 3x-rent threshold. */
  meetsIncomeRequirement?: boolean;
}

export interface IApplication extends Document {
  _id: Types.ObjectId;
  /** Quotable on the confirmation panel and in email — "APP-A1B2C3D4". */
  referenceNumber?: string;
  propertyId: Types.ObjectId;
  /**
   * The embedded unit being applied for. Optional because applications
   * predating the checkout flow named only a property.
   */
  unitId?: Types.ObjectId;
  applicantId: Types.ObjectId; // User ID of the applicant
  status: ApplicationStatus;
  source?: ApplicationSource;
  leaseTerms?: IApplicationLeaseTerms;
  pricing?: IApplicationPricing;
  screening?: IApplicationScreening;
  applicationFee: IApplicationFee;
  personalInfo: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: Date;
    ssn?: string; // Encrypted
  };
  employmentInfo?: {
    employer: string;
    position: string;
    income: number;
    startDate: Date;
    employerContact?: string;
  };
  emergencyContacts: IEmergencyContact[];
  previousAddresses?: {
    address: string;
    landlordName?: string;
    landlordContact?: string;
    moveInDate: Date;
    moveOutDate: Date;
    reasonForLeaving?: string;
  }[];
  documents: IApplicationDocument[];
  additionalInfo?: {
    pets?: string;
    vehicles?: string;
    reasonForMoving?: string;
    additionalNotes?: string;
  };
  submittedAt?: Date;
  reviewedAt?: Date;
  reviewedBy?: Types.ObjectId;
  reviewNotes?: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// INSPECTION TYPES
// ============================================================================

export enum InspectionType {
  MOVE_IN = "move_in",
  MOVE_OUT = "move_out",
  ROUTINE = "routine",
  MAINTENANCE = "maintenance",
}

export interface IInspectionItem {
  room: string;
  item: string;
  condition: "excellent" | "good" | "fair" | "poor" | "damaged";
  notes?: string;
  photos?: string[];
  requiresAttention: boolean;
}

export interface IInspection extends Document {
  _id: Types.ObjectId;
  propertyId: Types.ObjectId;
  tenantId?: Types.ObjectId;
  leaseId?: Types.ObjectId;
  type: InspectionType;
  status: "scheduled" | "in_progress" | "completed" | "cancelled";
  scheduledDate: Date;
  completedDate?: Date;
  inspectorId: Types.ObjectId;
  items: IInspectionItem[];
  overallCondition: "excellent" | "good" | "fair" | "poor";
  tenantSignature?: {
    signedAt: Date;
    signature: string;
    ipAddress?: string;
  };
  inspectorSignature?: {
    signedAt: Date;
    signature: string;
  };
  photos: string[];
  notes?: string;
  /**
   * Why the inspection was cancelled. Its own field because cancelling used to
   * write the reason over `notes`, destroying whatever the scheduler had
   * recorded there.
   */
  cancellationReason?: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// LEASE TYPES
// ============================================================================

export enum LeaseStatus {
  DRAFT = "draft",
  PENDING = "pending",
  PENDING_SIGNATURE = "pending_signature",
  ACTIVE = "active",
  EXPIRED = "expired",
  TERMINATED = "terminated",
  RENEWED = "renewed",
}

export interface ILeasePaymentConfig {
  rentDueDay: number; // Day of month rent is due (1-31)
  lateFeeConfig: ILateFeeConfig;
  acceptedPaymentMethods: PaymentMethod[];
  /** @deprecated v2.3 obligations are generated as Invoice records; keep false. */
  autoCreatePayments: boolean;
  prorationEnabled: boolean; // Enable prorated first/last month
  advancePaymentMonths?: number; // Number of months paid in advance
  // Extended fields used by models/services
  autoGenerateInvoices?: boolean;
  autoEmailInvoices?: boolean;
  enableCommunicationAutomation?: boolean;
  prorationMethod?: "daily" | "calendar" | "banking";
  roundingMethod?: "round" | "floor" | "ceil";
  minimumProrationCharge?: number;
}

export interface ILeaseTerms {
  rentAmount: number;
  securityDeposit: number;
  lateFee: number;
  petDeposit?: number;
  utilities: string[];
  restrictions: string[];
  paymentConfig?: ILeasePaymentConfig;
}

export interface ILease extends Document {
  _id: Types.ObjectId;
  leaseNumber: string;
  propertyId: Types.ObjectId;
  unitId: Types.ObjectId; // References specific unit within the property
  tenantId: Types.ObjectId; // Now references User with role 'tenant'
  /**
   * The application this lease was drafted from, when it came from one. The
   * only durable link between the two halves of the leasing flow — a note in
   * `notes` is not something a query or a page can follow.
   */
  applicationId?: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  status: LeaseStatus;
  // Aggregate payment status derived from linked payments
  paymentStatus?: "current" | "pending" | "overdue";
  terms: ILeaseTerms;
  documents: string[];
  signedDate?: Date;
  signedBy?: Types.ObjectId;
  signatureData?: string;
  signatureIpAddress?: string;
  terminatedDate?: Date;
  terminatedBy?: Types.ObjectId;
  terminationReason?: string;
  terminationNotice?: string;
  renewalOptions?: {
    available: boolean;
    terms?: string;
  };
  renewedLeaseId?: Types.ObjectId;
  parentLeaseId?: Types.ObjectId;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
  archivedAt?: Date | null;

  // Virtual property for populated unit information from unified model
  unit?: IEmbeddedUnit;
  durationDays?: number | null;
  durationMonths?: number;
  daysRemaining?: number;
  progressPercentage?: number;
  monthlyRent?: number | null;
  totalValue?: number | null;

  activate(): Promise<ILease>;
  terminate(
    userId: string,
    terminationDate: Date,
    reason: string,
    notice?: string,
  ): Promise<ILease>;
  expire(): Promise<ILease>;
  sign(userId: string, signature: string, ipAddress?: string): Promise<ILease>;
  handleLeaseStatusSideEffects(options?: {
    session?: ClientSession;
  }): Promise<void>;
}

// ============================================================================
// INVOICE TYPES
// ============================================================================

export enum InvoiceStatus {
  SCHEDULED = "scheduled",
  ISSUED = "issued",
  PAID = "paid",
  PARTIAL = "partial",
  OVERDUE = "overdue",
  CANCELLED = "cancelled",
}

export enum InvoiceType {
  // Tenant Charges & Fees
  RENT = "rent",
  SECURITY_DEPOSIT = "security_deposit",
  LATE_FEE = "late_fee",
  APPLICATION_FEE = "application_fee",
  MOVE_IN_FEE = "move_in_fee",
  MOVE_OUT_FEE = "move_out_fee",
  PET_DEPOSIT = "pet_deposit",
  PET_RENT = "pet_rent",
  PARKING_FEE = "parking_fee",
  STORAGE_FEE = "storage_fee",
  LEASE_BREAK_FEE = "lease_break_fee",
  NSF_FEE = "nsf_fee",

  // Utilities
  ELECTRICITY = "electricity",
  WATER_SEWER = "water_sewer",
  GAS = "gas",
  TRASH = "trash",
  INTERNET = "internet",
  CABLE = "cable",
  UTILITY = "utility",

  // Maintenance & Repairs
  MAINTENANCE = "maintenance",
  REPAIR = "repair",
  CLEANING = "cleaning",
  LANDSCAPING = "landscaping",

  // Other
  MANAGEMENT_FEE = "management_fee",
  LEGAL_FEE = "legal_fee",
  INSURANCE = "insurance",
  OTHER = "other",
}

export interface IInvoiceLineItem {
  description: string;
  amount: number;
  type: InvoiceType;
  quantity?: number;
  unitPrice?: number;
  dueDate?: Date;
}

export interface IInvoice extends Document {
  _id: Types.ObjectId;
  invoiceNumber: string;
  tenantId: Types.ObjectId;
  propertyId: Types.ObjectId;
  leaseId?: Types.ObjectId;
  unitId?: Types.ObjectId;

  // Invoice Details
  category: InvoiceType;
  issueDate: Date;
  dueDate: Date;
  status: InvoiceStatus;

  // Financial Information
  subtotal: number;
  taxAmount?: number;
  discountAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;

  // Line Items
  lineItems: IInvoiceLineItem[];

  // Payment Tracking
  paymentIds: Types.ObjectId[];
  lastPaymentDate?: Date;

  // Late Fee Tracking
  lateFeeAmount: number;
  lateFeeAppliedDate?: Date;
  gracePeriodEnd?: Date;

  // Communication
  emailSent: boolean;
  emailSentDate?: Date;
  // Metadata
  notes?: string;
  metadata?: Record<string, any>;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;

  // Instance methods declared on InvoiceSchema.methods
  updateStatus(): Promise<IInvoice>;
  addPayment(paymentId: Types.ObjectId, amount: number): Promise<IInvoice>;
  addLateFee(amount: number): Promise<IInvoice>;
  generateInvoiceNumber(): string;
  daysOverdue?: number;
  isOverdue?: boolean;
  paymentStatus?: "paid" | "partial" | "overdue" | "pending";
}

// ============================================================================
// PAYMENT TYPES
// ============================================================================

export enum PaymentType {
  RENT = "rent",
  SECURITY_DEPOSIT = "security_deposit",
  LATE_FEE = "late_fee",
  PET_DEPOSIT = "pet_deposit",
  UTILITY = "utility",
  MAINTENANCE = "maintenance",
  INVOICE = "invoice",
  OTHER = "other",
}

export enum PaymentStatus {
  PENDING = "pending",
  PAID = "paid",
  PARTIAL = "partial",
  OVERDUE = "overdue",
  CANCELLED = "cancelled",
  REFUNDED = "refunded",
  FAILED = "failed",
}

export enum PaymentMethod {
  CREDIT_CARD = "credit_card",
  DEBIT_CARD = "debit_card",
  BANK_TRANSFER = "bank_transfer",
  ACH = "ach",
  CHECK = "check",
  CASH = "cash",
  MONEY_ORDER = "money_order",
  PAYPAL = "paypal",
  RAZORPAY = "razorpay",
  PAYSTACK = "paystack",
  OTHER = "other",
}

export enum PaymentFrequency {
  ONE_TIME = "one_time",
  WEEKLY = "weekly",
  MONTHLY = "monthly",
  QUARTERLY = "quarterly",
  ANNUALLY = "annually",
  CUSTOM = "custom",
}

export interface IPaymentSchedule {
  frequency: PaymentFrequency;
  startDate: Date;
  endDate?: Date;
  dayOfMonth?: number; // For monthly payments (1-31)
  dayOfWeek?: number; // For weekly payments (0-6, Sunday = 0)
  customInterval?: number; // For custom frequency (e.g., every 2 months)
  isActive: boolean;
  nextDueDate?: Date;
  lastGeneratedDate?: Date;
}

export interface ILateFeeConfig {
  enabled: boolean;
  gracePeriodDays: number;
  feeType: "fixed" | "percentage" | "tiered" | "daily";
  feeAmount: number; // Fixed amount or percentage
  maxFeeAmount?: number; // Maximum fee for percentage-based
  minFeeAmount?: number; // Minimum fee amount
  compoundDaily?: boolean;
  dailyLateFee?: number; // Daily late fee amount
  percentageFee?: number; // Percentage-based fee
  flatFee?: number; // Flat fee amount
  maxLateFee?: number; // Maximum late fee cap
  notificationDays: number[]; // Days after due date to send notifications
  tiers?: Array<{
    daysOverdue: number;
    amount: number;
    percentage?: number;
  }>; // Tiered fee structure
}

export interface IPayment extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  propertyId: Types.ObjectId;
  unitId?: Types.ObjectId;
  leaseId?: Types.ObjectId;
  invoiceId?: Types.ObjectId;
  amount: number;
  amountPaid?: number; // For partial payments
  type: PaymentType;
  status: PaymentStatus;
  paymentMethod?: PaymentMethod;
  dueDate: Date;
  paidDate?: Date;
  stripePaymentIntentId?: string;
  stripeCheckoutSessionId?: string;
  stripePaymentMethodId?: string;
  stripeCustomerId?: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paystackReference?: string;
  gatewayAttempt?: {
    key: string;
    provider: "stripe" | "paypal" | "razorpay" | "paystack";
    flow?: "checkout" | "intent";
    balanceSnapshot?: number;
    checkoutUrl?: string;
    accessCode?: string;
    currency?: string;
    amountMinor?: number;
  };
  description?: string;
  notes?: string;
  receiptUrl?: string;
  allocations?: Array<{
    invoiceId: Types.ObjectId;
    amount: number;
  }>;

  // Enhanced payment scheduling
  schedule?: IPaymentSchedule;
  parentPaymentId?: Types.ObjectId; // For recurring payments
  isRecurring: boolean;

  // Late fee management
  lateFeeConfig?: ILateFeeConfig;
  lateFeeApplied?: number;
  lateFeeDate?: Date;

  // Proration tracking
  prorationData?: {
    isProrated: boolean;
    originalAmount: number;
    proratedAmount: number;
    startDate: Date;
    endDate: Date;
    daysInPeriod: number;
    dailyRate: number;
    method: "daily" | "calendar" | "banking";
  };

  // Payment tracking
  paymentHistory: Array<{
    amount: number;
    paymentMethod: PaymentMethod;
    paidDate: Date;
    transactionId?: string;
    notes?: string;
  }>;

  // Notifications
  remindersSent: Array<{
    type: "reminder" | "overdue" | "final_notice" | "confirmation";
    sentDate: Date;
    method: "email" | "sms" | "push" | "email,sms";
    templateId?: string;
    success?: boolean;
  }>;
  statusHistory?: Array<{
    status: PaymentStatus;
    changedAt: Date;
    changedBy?: string;
    reason?: string;
  }>;

  // Synchronization and versioning
  version?: number;
  lastSyncedAt?: Date;
  syncStatus?: "synced" | "pending" | "failed";
  createdBy?: Types.ObjectId;
  deletedBy?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;

  // Virtuals and instance methods
  daysOverdue: number;
  isLate: boolean;
  paymentPeriod?: string | null;
  formattedAmount: string;
  softDelete(): Promise<IPayment>;
  restore(): Promise<IPayment>;
  markAsPaid(paymentDate?: Date): Promise<IPayment>;
  markAsFailed(): Promise<IPayment>;
  refund(): Promise<IPayment>;
  getValidStatusTransitions(currentStatus: PaymentStatus): PaymentStatus[];
  checkIsOverdue(): boolean;
  getRemainingAmount(): number;
  isFullyPaid(): boolean;
}

// ============================================================================
// SECURITY DEPOSIT TYPES
// ============================================================================

export enum SecurityDepositStatus {
  PENDING = "pending", // Awaiting collection
  PARTIALLY_COLLECTED = "partially_collected",
  COLLECTED = "collected", // Deposit received and held
  PARTIALLY_REFUNDED = "partially_refunded",
  FULLY_REFUNDED = "fully_refunded",
  FORFEITED = "forfeited", // Entire deposit kept for damages/violations
}

export enum DeductionCategory {
  DAMAGE = "damage",
  UNPAID_RENT = "unpaid_rent",
  CLEANING = "cleaning",
  KEY_REPLACEMENT = "key_replacement",
  LEASE_BREAK = "lease_break",
  OTHER = "other",
}

export interface ISecurityDepositDeduction {
  category: DeductionCategory;
  description: string;
  amount: number;
  photos?: string[]; // S3 keys for damage photos
  createdAt: Date;
}

export interface ISecurityDeposit extends Document {
  _id: Types.ObjectId;
  leaseId: Types.ObjectId;
  tenantId: Types.ObjectId;
  propertyId: Types.ObjectId;
  unitId: Types.ObjectId;
  amount: number; // Original deposit amount
  status: SecurityDepositStatus;
  invoiceId?: Types.ObjectId;
  collectedAmount: number;
  collectedDate?: Date;
  collectedPaymentId?: Types.ObjectId; // Link to Payment record
  collectionPaymentIds: Types.ObjectId[];
  collectionClaimId?: Types.ObjectId;
  deductions: ISecurityDepositDeduction[];
  totalDeductions: number; // Virtual or computed
  refundAmount?: number;
  refundDate?: Date;
  refundMethod?: string;
  refundPaymentId?: Types.ObjectId; // Link to refund Payment record
  refundId?: Types.ObjectId; // Canonical PaymentRefund cash movement
  refundNotes?: string;
  notes?: string;
  accountingSyncStatus: "synced" | "reconciliation_required";
  accountingSyncError?: string;
  lastAccountingSyncAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// ACCOUNTING / TRANSACTION TYPES
// ============================================================================

export enum TransactionType {
  INCOME = "income",
  EXPENSE = "expense",
  CHARGE = "charge",
  CREDIT = "credit",
  ADJUSTMENT = "adjustment",
}

export enum ExpenseCategory {
  MAINTENANCE = "maintenance",
  REPAIR = "repair",
  UTILITIES = "utilities",
  INSURANCE = "insurance",
  TAXES = "taxes",
  MANAGEMENT_FEE = "management_fee",
  ADVERTISING = "advertising",
  LEGAL = "legal",
  SUPPLIES = "supplies",
  LANDSCAPING = "landscaping",
  CLEANING = "cleaning",
  CAPITAL_IMPROVEMENT = "capital_improvement",
  OTHER = "other",
}

export enum ExpenseStatus {
  PENDING = "pending",
  APPROVED = "approved",
  PAID = "paid",
  CANCELLED = "cancelled",
}

export interface IUnifiedTransaction {
  id: string;
  date: Date;
  type: TransactionType;
  category: string;
  description: string;
  reference: string;
  amount: number;
  status: string;
  sourceType: "payment" | "refund" | "invoice" | "expense";
  sourceId: string;
  tenantId?: {
    _id: string;
    firstName: string;
    lastName: string;
    email?: string;
  };
  propertyId?: {
    _id: string;
    name: string;
  };
  runningBalance?: number;
}

export interface ITransactionSummary {
  totalIncome: number;
  totalExpenses: number;
  netAmount: number;
  outstanding: number;
  transactionCount: number;
}

export interface IExpense extends Document {
  _id: Types.ObjectId;
  expenseNumber: string;
  propertyId?: Types.ObjectId;
  unitId?: Types.ObjectId;
  category: ExpenseCategory;
  description: string;
  amount: number;
  date: Date;
  paymentMethod?: PaymentMethod;
  referenceNumber?: string;
  receiptUrl?: string;
  notes?: string;
  isRecurring: boolean;
  recurringConfig?: {
    frequency: PaymentFrequency;
    nextDate?: Date;
    endDate?: Date;
  };
  status: ExpenseStatus;
  taxDeductible: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// MAINTENANCE TYPES
// ============================================================================

export enum MaintenancePriority {
  LOW = "low",
  MEDIUM = "medium",
  HIGH = "high",
  EMERGENCY = "emergency",
}

export enum MaintenanceStatus {
  SUBMITTED = "submitted",
  ASSIGNED = "assigned",
  IN_PROGRESS = "in_progress",
  COMPLETED = "completed",
  CANCELLED = "cancelled",
}

export interface IMaintenanceRequest extends Document {
  _id: Types.ObjectId;
  propertyId: Types.ObjectId;
  unitId?: Types.ObjectId; // Optional - for multi-unit properties
  tenantId: Types.ObjectId;
  assignedTo?: Types.ObjectId;
  title: string;
  description: string;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  category: string;
  images: string[];
  contactPhone?: string;
  estimatedCost?: number;
  actualCost?: number;
  scheduledDate?: Date;
  completedDate?: Date;
  notes?: string;
  escalationLevel?: number;
  escalationLogs?: Array<{
    escalatedBy?: Types.ObjectId;
    escalatedTo?: Types.ObjectId;
    reason?: string;
    urgencyLevel?: "high" | "critical";
    notes?: string;
    level?: number;
    timestamp?: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
  daysSinceCreation: number;
  daysToCompletion?: number | null;
  isOverdue?: boolean;
}

// ============================================================================
// CONTACT INQUIRY TYPES
// ============================================================================

/**
 * Inquiries come from the public contact form, so the sender is a prospect
 * with no account — everything identifying them is stored on the record
 * itself rather than referenced from User.
 */
export enum InquiryStatus {
  NEW = "new",
  IN_PROGRESS = "in_progress",
  REPLIED = "replied",
  CLOSED = "closed",
  SPAM = "spam",
}

/** Mirrors the "Regarding…" select on the public contact form. */
export enum InquiryTopic {
  GENERAL = "general",
  TOUR = "tour",
  APPLICATION = "application",
  MAINTENANCE = "maintenance",
  PARTNERSHIP = "partnership",
}

export interface IInquiryReply {
  _id?: Types.ObjectId;
  userId: Types.ObjectId;
  message: string;
  /** False when the SMTP send failed — the reply is kept either way. */
  emailDelivered: boolean;
  createdAt?: Date;
}

export interface IContactInquiry extends Document {
  _id: Types.ObjectId;
  referenceNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  topic: InquiryTopic;
  /**
   * The public site lists properties by slug, not by Property ObjectId, so the
   * selection is kept as the slug plus the label the sender actually saw.
   */
  propertyRef?: string;
  propertyLabel?: string;
  message: string;
  status: InquiryStatus;
  source: string;
  assignedTo?: Types.ObjectId;
  replies: IInquiryReply[];
  readAt?: Date | null;
  meta?: {
    ipAddress?: string;
    userAgent?: string;
  };
  lastRepliedAt?: Date;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
}

// ============================================================================
// SUPPORT TICKET TYPES
// ============================================================================

export enum TicketStatus {
  OPEN = "open",
  IN_PROGRESS = "in_progress",
  RESOLVED = "resolved",
  CLOSED = "closed",
}

export enum TicketPriority {
  LOW = "low",
  MEDIUM = "medium",
  HIGH = "high",
  URGENT = "urgent",
}

export enum TicketCategory {
  BILLING = "billing",
  LEASE = "lease",
  MAINTENANCE = "maintenance",
  NOISE_COMPLAINT = "noise_complaint",
  SAFETY = "safety",
  GENERAL = "general",
  SUGGESTION = "suggestion",
  OTHER = "other",
}

export interface ITicketComment {
  _id?: Types.ObjectId;
  userId: Types.ObjectId;
  message: string;
  attachments?: string[];
  isInternal?: boolean;
  createdAt?: Date;
}

export interface ITicket extends Document {
  _id: Types.ObjectId;
  ticketNumber: string;
  tenantId: Types.ObjectId;
  propertyId?: Types.ObjectId;
  unitId?: Types.ObjectId;
  assignedTo?: Types.ObjectId;
  createdBy: {
    userId: Types.ObjectId;
    role: string;
  };
  title: string;
  description: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  attachments: string[];
  comments: ITicketComment[];
  resolvedAt?: Date;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// WORK ORDER TYPES
// ============================================================================

export enum WorkOrderStatus {
  PENDING = "pending",
  ASSIGNED = "assigned",
  IN_PROGRESS = "in_progress",
  COMPLETED = "completed",
  CANCELLED = "cancelled",
}

export interface IWorkOrder extends Document {
  _id: Types.ObjectId;
  maintenanceRequestId: Types.ObjectId;
  assignedTo: Types.ObjectId;
  title: string;
  description: string;
  status: WorkOrderStatus;
  priority: MaintenancePriority;
  estimatedCost?: number;
  actualCost?: number;
  scheduledDate?: Date;
  completedDate?: Date;
  notes?: string;
  materials?: string[];
  laborHours?: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// DOCUMENT TYPES
// ============================================================================

export enum DocumentType {
  LEASE = "lease",
  APPLICATION = "application",
  INSPECTION = "inspection",
  MAINTENANCE = "maintenance",
  FINANCIAL = "financial",
  PHOTO = "photo",
  OTHER = "other",
}

export enum DocumentStatus {
  ACTIVE = "active",
  PENDING_APPROVAL = "pending_approval",
  APPROVED = "approved",
  REJECTED = "rejected",
  ARCHIVED = "archived",
}

export interface IDocument extends Document {
  _id: Types.ObjectId;
  title: string;
  description?: string;
  type: DocumentType;
  status: DocumentStatus;
  fileName: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  propertyId?: Types.ObjectId;
  tenantId?: Types.ObjectId;
  leaseId?: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  isShared: boolean;
  tags: string[];
  category: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// API RESPONSE TYPES
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PaginationParams {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  search?: string;
}

// ============================================================================
// FORM TYPES
// ============================================================================

// The property write shape lives with the form that produces it:
// `PropertySubmissionData` in components/properties/PropertyForm, re-exported
// as `PropertyFormData` from lib/services/property.service. A copy here only
// drifted (it still had property-level bedrooms/rent, which moved to units).

export interface TenantFormData {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  dateOfBirth?: Date;
  employmentInfo?: {
    employer: string;
    position: string;
    income: number;
    startDate: Date;
  };
  emergencyContacts: IEmergencyContact[];
}

export interface LeaseFormData {
  propertyId: string;
  tenantId: string;
  startDate: Date;
  endDate: Date;
  terms: ILeaseTerms;
}

// ============================================================================
// DASHBOARD TYPES
// ============================================================================

export interface DashboardStats {
  totalProperties: number;
  occupiedProperties: number;
  vacantProperties: number;
  totalTenants: number;
  monthlyRevenue: number;
  pendingMaintenance: number;
  overduePayments: number;
}

export interface RecentActivity {
  id: string;
  type: "payment" | "maintenance" | "lease" | "tenant";
  description: string;
  timestamp: Date;
  userId?: string;
  propertyId?: string;
}

// ============================================================================
// CALENDAR & SCHEDULING TYPES
// ============================================================================

export enum EventType {
  LEASE_RENEWAL = "lease_renewal",
  PROPERTY_INSPECTION = "property_inspection",
  MAINTENANCE_APPOINTMENT = "maintenance_appointment",
  PROPERTY_SHOWING = "property_showing",
  TENANT_MEETING = "tenant_meeting",
  RENT_COLLECTION = "rent_collection",
  MOVE_IN = "move_in",
  MOVE_OUT = "move_out",
  GENERAL = "general",
}

export enum EventStatus {
  SCHEDULED = "scheduled",
  CONFIRMED = "confirmed",
  IN_PROGRESS = "in_progress",
  COMPLETED = "completed",
  CANCELLED = "cancelled",
  RESCHEDULED = "rescheduled",
}

export enum EventPriority {
  LOW = "low",
  MEDIUM = "medium",
  HIGH = "high",
  URGENT = "urgent",
}

export enum LocationType {
  PHYSICAL = "physical",
  ONLINE = "online",
}

export enum OnlinePlatform {
  ZOOM = "zoom",
  GOOGLE_MEET = "google_meet",
  MICROSOFT_TEAMS = "microsoft_teams",
  WEBEX = "webex",
  OTHER = "other",
}

export enum RecurrenceType {
  NONE = "none",
  DAILY = "daily",
  WEEKLY = "weekly",
  MONTHLY = "monthly",
  YEARLY = "yearly",
  CUSTOM = "custom",
}

export interface IEventRecurrence {
  type: RecurrenceType;
  interval: number; // Every X days/weeks/months/years
  endDate?: Date;
  occurrences?: number; // Number of occurrences
  daysOfWeek?: number[]; // For weekly recurrence (0 = Sunday, 6 = Saturday)
  dayOfMonth?: number; // For monthly recurrence
  exceptions?: Date[]; // Dates to skip
}

export interface IEventReminder {
  type: "email" | "sms" | "push" | "in_app";
  minutesBefore: number;
  sent: boolean;
  sentAt?: Date;
}

export interface IEventLocation {
  type: LocationType;
  // For physical locations
  address?: string;
  // For online locations
  platform?: OnlinePlatform;
  meetingLink?: string;
  meetingId?: string;
  passcode?: string;
}

export interface IEventAttendee {
  userId: Types.ObjectId;
  email: string;
  name: string;
  role: UserRole;
  status: "pending" | "accepted" | "declined" | "tentative";
  responseAt?: Date;
  notes?: string;
}

export interface IEvent extends Document {
  _id: Types.ObjectId;
  title: string;
  description?: string;
  type: EventType;
  status: EventStatus;
  priority: EventPriority;

  // Date and time
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  timezone: string;

  // Location
  location?: IEventLocation;
  propertyId?: Types.ObjectId;
  unitNumber?: string;

  // Participants
  organizer: Types.ObjectId;
  attendees: IEventAttendee[];

  // Related entities
  tenantId?: Types.ObjectId;
  leaseId?: Types.ObjectId;
  maintenanceRequestId?: Types.ObjectId;

  // Recurrence
  recurrence?: IEventRecurrence;
  parentEventId?: Types.ObjectId; // For recurring event instances
  isRecurring: boolean;

  // Reminders and notifications
  reminders: IEventReminder[];

  // Additional data
  metadata?: Record<string, any>;
  attachments?: string[];
  notes?: string;

  // Audit fields
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

// ============================================================================
// SETTINGS TYPES
// ============================================================================

export interface INotificationSettings {
  email: {
    enabled: boolean;
    paymentReminders: boolean;
    maintenanceUpdates: boolean;
    leaseReminders: boolean;
    propertyNews: boolean;
    systemAlerts: boolean;
    marketingEmails: boolean;
    weeklyReports: boolean;
    monthlyReports: boolean;
    tenantMessages: boolean;
    documentSharing: boolean;
    calendarReminders: boolean;
    frequency: "immediate" | "daily" | "weekly";
    quietHours: {
      enabled: boolean;
      startTime: string;
      endTime: string;
    };
  };
  sms: {
    enabled: boolean;
    emergencyOnly: boolean;
    paymentReminders: boolean;
    maintenanceUpdates: boolean;
    leaseReminders: boolean;
    systemAlerts: boolean;
    frequency: "immediate" | "daily";
    quietHours: {
      enabled: boolean;
      startTime: string;
      endTime: string;
    };
  };
  push: {
    enabled: boolean;
    paymentReminders: boolean;
    maintenanceUpdates: boolean;
    leaseReminders: boolean;
    systemAlerts: boolean;
    tenantMessages: boolean;
    documentSharing: boolean;
    calendarReminders: boolean;
    quietHours: {
      enabled: boolean;
      startTime: string;
      endTime: string;
    };
  };
  inApp: {
    enabled: boolean;
    showDesktopNotifications: boolean;
    soundEnabled: boolean;
    badgeCount: boolean;
    autoMarkAsRead: boolean;
    groupSimilar: boolean;
  };
}

export interface ISecuritySettings {
  twoFactorAuth: {
    enabled: boolean;
    method: "sms" | "email" | "authenticator";
    backupCodes?: string[];
  };
  loginAlerts: boolean;
  sessionTimeout: number; // in minutes
  passwordRequirements: {
    minLength: number;
    requireUppercase: boolean;
    requireLowercase: boolean;
    requireNumbers: boolean;
    requireSpecialChars: boolean;
  };
}

export interface IDisplaySettings {
  theme: "light" | "dark" | "system";
  language: string;
  timezone: string;
  dateFormat: "MM/DD/YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD" | "DD-MM-YYYY";
  timeFormat: "12h" | "24h";
  currency: string;
  compactMode: boolean;
  sidebarCollapsed: boolean;
  showAvatars: boolean;
  animationsEnabled: boolean;
  highContrast: boolean;
  fontSize: "small" | "medium" | "large";
  density: "comfortable" | "compact" | "spacious";
  colorScheme: {
    primary: string;
    secondary: string;
    accent: string;
  };
  dashboardLayout: "grid" | "list" | "cards";
  itemsPerPage: number;
}

export interface IPrivacySettings {
  profileVisibility: "public" | "private" | "contacts";
  showOnlineStatus: boolean;
  allowDataCollection: boolean;
  allowMarketing: boolean;
  shareUsageData: boolean;
  showContactInfo: boolean;
  allowDirectMessages: boolean;
  showActivityStatus: boolean;
  allowSearchEngineIndexing: boolean;
  shareLocationData: boolean;
  allowThirdPartyIntegrations: boolean;
  dataRetentionPeriod: number;
  cookiePreferences: {
    essential: boolean;
    analytics: boolean;
    marketing: boolean;
    personalization: boolean;
  };
}

/**
 * @deprecated This interface is deprecated as of migration 003.
 * Use the unified ISettings interface instead.
 * Kept for backward compatibility and migration purposes.
 */
export interface IUserSettings extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  notifications: INotificationSettings;
  security: ISecuritySettings;
  display: IDisplaySettings;
  privacy: IPrivacySettings;
  createdAt: Date;
  updatedAt: Date;
}

export interface ISystemSettings extends Document {
  _id: Types.ObjectId;
  category:
    | "general"
    | "email"
    | "payment"
    | "maintenance"
    | "security"
    | "branding"
    | "appearance"
    | "localization"
    | "notifications"
    | "integrations";
  key: string;
  value: any;
  dataType:
    | "string"
    | "number"
    | "boolean"
    | "object"
    | "array"
    | "file"
    | "url"
    | "color"
    | "json";
  description?: string;
  isPublic: boolean; // Whether setting can be viewed by non-admins
  isEditable: boolean; // Whether setting can be modified
  validationRules?: {
    required?: boolean;
    min?: number;
    max?: number;
    pattern?: string;
    enum?: string[];
    fileTypes?: string[]; // For file uploads
    maxFileSize?: number; // In bytes
    minLength?: number;
    maxLength?: number;
  };
  metadata?: {
    group?: string; // For grouping related settings
    order?: number; // For ordering within category
    helpText?: string; // Additional help text
    icon?: string; // Icon name for UI
    tags?: string[]; // For search and filtering
    dependencies?: string[]; // Settings that depend on this one
  };
  lastModifiedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  updateValue(newValue: any, modifiedBy: string): Promise<ISystemSettings>;
  isValidValue(value: any): boolean;
}
