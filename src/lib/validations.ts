/**
 * PropertyPro - Validation Schemas
 * Zod schemas for form validation and API request validation
 */

import { z } from "zod";
import { isTenantDocumentLink } from "@/lib/tenant-document-links";
import {
  PropertyType,
  PropertyStatus,
  UserRole,
  PaymentType,
  PaymentMethod,
  MaintenancePriority,
  TicketPriority,
  TicketCategory,
  InquiryStatus,
  InquiryTopic,
} from "@/types";
import { AMENITY_CATEGORIES } from "@/lib/properties/property-config";
import { isValidPhoneNumber } from "@/lib/utils";
import {
  PASSWORD_MIN_LENGTH,
} from "@/lib/password-policy";
import { parseISODate } from "@/lib/checkout/checkout-algorithms";
import { isPlayableVideoUrl, VIDEO_URL_HINT } from "@/lib/listings/video";

// ============================================================================
// PHONE NUMBER VALIDATION
// ============================================================================

// Custom phone number validation that accepts various formats
const phoneValidation = z
  .string()
  .refine((phone) => isValidPhoneNumber(phone), {
    message: "Invalid phone number format",
  });

// ============================================================================
// USER VALIDATIONS
// ============================================================================

// Emergency contact validation schema (all fields optional)
export const emergencyContactSchema = z.object({
  name: z.string().max(100, "Name too long").optional(),
  relationship: z.string().max(50, "Relationship too long").optional(),
  phone: z.string().optional(),
  email: z.string().email("Invalid email address").optional(),
});

// Employment info validation schema
// Employer is the only required part: employment is an optional section on the
// tenant form, and a half-known employer must not block the whole save.
export const employmentInfoSchema = z.object({
  employer: z
    .string()
    .min(1, "Employer is required")
    .max(200, "Employer name too long"),
  position: z.string().max(100, "Position too long").optional(),
  income: z
    .number()
    .min(0, "Income cannot be negative")
    .max(10000000, "Income too high")
    .optional(),
  startDate: z.date().optional(),
});

export const userSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z
    .string()
    .min(
      PASSWORD_MIN_LENGTH,
      `Password must be at least ${PASSWORD_MIN_LENGTH} characters`
    ),
  firstName: z
    .string()
    .min(1, "First name is required")
    .max(50, "First name too long"),
  lastName: z
    .string()
    .min(1, "Last name is required")
    .max(50, "Last name too long"),
  phone: z.string().optional(),
  role: z.nativeEnum(UserRole),
  avatar: z.string().url("Invalid avatar URL").optional().or(z.literal("")),
  bio: z.string().max(500, "Bio too long").optional(),
  location: z.string().max(100, "Location too long").optional(),
  city: z.string().max(50, "City too long").optional(),
  website: z.string().url("Invalid website URL").optional().or(z.literal("")),
  address: z.string().max(200, "Address too long").optional(),
  // Tenant-specific fields (optional for all users, only used when role is 'tenant')
  tenantStatus: z
    .enum([
      "application_submitted",
      "under_review",
      "approved",
      "active",
      "inactive",
      "moved_out",
      "terminated",
    ])
    .optional(),
  dateOfBirth: z.date().optional(),
  ssn: z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === "") return undefined;
      return val.trim();
    })
    .refine(
      (val) => {
        if (!val) return true; // Allow empty/undefined values
        return /^\d{3}-?\d{2}-?\d{4}$/.test(val);
      },
      { message: "Invalid SSN format" }
    ),
  employmentInfo: employmentInfoSchema.optional(),
  emergencyContacts: z
    .array(emergencyContactSchema)
    .max(5, "Too many emergency contacts")
    .optional(),
  documents: z.array(z.string()).max(20, "Too many documents").optional(),
  creditScore: z
    .number()
    .min(300, "Credit score too low")
    .max(850, "Credit score too high")
    .optional(),
  backgroundCheckStatus: z.enum(["pending", "approved", "rejected"]).optional(),
  applicationDate: z.date().optional(),
  moveInDate: z.date().optional(),
  moveOutDate: z.date().optional(),
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export const registerSchema = userSchema
  .extend({
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

// ============================================================================
// PROPERTY VALIDATIONS
// ============================================================================

// Dates arrive as Date instances from server-side merges and as ISO strings
// from JSON payloads; ""/null mean "clear the date". Declared here rather than
// beside the unit schema because `addressSchema` below is the first consumer.
const optionalCoercedDate = z.preprocess(
  (value) => (value === "" || value === null ? undefined : value),
  z.coerce.date().optional()
);

export const addressSchema = z.object({
  street: z
    .string()
    .min(1, "Street address is required")
    .max(200, "Street address too long"),
  city: z.string().min(1, "City is required").max(100, "City name too long"),
  state: z.string().min(1, "State is required").max(50, "State name too long"),
  zipCode: z
    .string()
    .min(1, "ZIP/Postal code is required")
    .max(20, "ZIP/Postal code is too long"),
  country: z
    .string()
    .min(1, "Country is required")
    .max(100, "Country name too long")
    .default("United States"),
  // Geocoding output. Optional so an address the geocoder cannot place still
  // saves — the map surfaces degrade to "no map" rather than blocking the
  // owner. A partial/garbage pair is dropped instead of failing the save:
  // coordinates are display metadata, not something worth rejecting a
  // property over.
  coordinates: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .optional()
    .catch(undefined),
  placeId: z.string().max(200).optional().catch(undefined),
  formattedAddress: z.string().max(300).optional().catch(undefined),
  geocodedAt: optionalCoercedDate.catch(undefined),
});

export const amenitySchema = z.object({
  name: z
    .string()
    .min(1, "Amenity name is required")
    .max(100, "Amenity name too long"),
  description: z.string().max(500, "Description too long").optional(),
  category: z.enum([
    "Kitchen",
    "Bathroom",
    "Living",
    "Bedroom",
    "Outdoor",
    "Parking",
    "Security",
    "Utilities",
    "Recreation",
    "Laundry",
    "Climate",
    "Other",
  ]),
});

// Unit amenities schema
const unitAmenitiesSchema = z.object({
  parking: z
    .enum(["none", "street", "garage", "covered", "open"])
    .default("none"),
  laundry: z.enum(["none", "in-unit", "shared", "hookups"]).default("none"),
  airConditioning: z
    .enum(["none", "central", "window", "split"])
    .default("none"),
  heating: z
    .enum(["none", "central", "baseboard", "radiator", "fireplace"])
    .default("none"),
});

// Stored files live in the configured object store (absolute URL). A
// root-relative /uploads/... path is a file left behind by the retired local
// backend, which stays valid so pre-3.1 records keep resolving.
const storedFileUrlSchema = z
  .string()
  .min(1, "File URL is required")
  .refine(
    (value) => /^https?:\/\//i.test(value) || value.startsWith("/"),
    "Invalid file URL"
  );

/**
 * Optional video tour link, on a property and on each unit.
 *
 * Empty string is allowed and means "no tour" — that is how clearing the field
 * reaches the server. Anything non-empty has to be something the public page's
 * player can actually open, so a typo is rejected at save time rather than
 * shipping a Video Tour button that opens a broken frame.
 */
const videoUrlSchema = z
  .string()
  .trim()
  .max(500, "Video URL too long")
  .refine((value) => value === "" || isPlayableVideoUrl(value), {
    message: `Unsupported video link. ${VIDEO_URL_HINT}`,
  })
  .optional();

// Attachment audit metadata must survive validation round-trips: these
// schemas previously stripped uploadedAt/uploadedBy, so every edit reset the
// upload date and dropped the uploader. Invalid values fall back to undefined
// (audit metadata must never fail a save).
const attachmentAuditFields = {
  uploadedAt: optionalCoercedDate.catch(undefined),
  uploadedBy: z.preprocess(
    (value) => (value == null ? undefined : String(value)),
    z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/)
      .optional()
      .catch(undefined)
  ),
};

// Enhanced unit schema for comprehensive unit management
export const unitSchema = z.object({
  // Existing embedded-unit id. Must survive validation on property updates:
  // leases/invoices/payments reference units by this _id, and dropping it here
  // forces Mongoose to mint new subdocument ids, orphaning those references.
  // Placeholder/invalid values (new units) are coerced to undefined.
  _id: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .optional()
    .catch(undefined),
  // Basic Information
  unitNumber: z.string().min(1).max(20),
  // Free string: offered unit types are admin-configured; routes enforce new
  // values against the enabled list (property-config), legacy values pass.
  unitType: z.string().trim().min(1).max(30),
  floor: z.number().min(0).max(200).optional(),
  bedrooms: z.number().min(0).max(20),
  bathrooms: z.number().min(0).max(20),
  squareFootage: z.number().min(50).max(50000),
  rentAmount: z.number().min(0).max(100000),
  securityDeposit: z.number().min(0).max(50000),
  status: z.nativeEnum(PropertyStatus).default(PropertyStatus.AVAILABLE),

  // Outdoor Features
  balcony: z.boolean().default(false),
  patio: z.boolean().default(false),
  garden: z.boolean().default(false),

  // Interior Features
  dishwasher: z.boolean().default(false),
  inUnitLaundry: z.boolean().default(false),
  hardwoodFloors: z.boolean().default(false),
  fireplace: z.boolean().default(false),
  walkInClosets: z.boolean().default(false),
  centralAir: z.boolean().default(false),
  ceilingFans: z.boolean().default(false),

  // Appliances
  appliances: z
    .object({
      refrigerator: z.boolean().default(false),
      stove: z.boolean().default(false),
      oven: z.boolean().default(false),
      microwave: z.boolean().default(false),
      dishwasher: z.boolean().default(false),
      washer: z.boolean().default(false),
      dryer: z.boolean().default(false),
      washerDryerHookups: z.boolean().default(false),
    })
    .default({}),

  // Parking Details
  parking: z
    .object({
      included: z.boolean().default(false),
      spaces: z.number().min(0).max(10).default(0),
      type: z.enum(["garage", "covered", "open", "street"]).default("open"),
      gated: z.boolean().default(false),
      assigned: z.boolean().default(false),
    })
    .default({}),

  // Utilities Included
  utilities: z
    .object({
      electricity: z.enum(["included", "tenant", "shared"]).default("tenant"),
      water: z.enum(["included", "tenant", "shared"]).default("tenant"),
      gas: z.enum(["included", "tenant", "shared"]).default("tenant"),
      internet: z.enum(["included", "tenant", "shared"]).default("tenant"),
      cable: z.enum(["included", "tenant", "shared"]).default("tenant"),
      heating: z.enum(["included", "tenant", "shared"]).default("tenant"),
      cooling: z.enum(["included", "tenant", "shared"]).default("tenant"),
      trash: z.enum(["included", "tenant", "shared"]).default("included"),
      sewer: z.enum(["included", "tenant", "shared"]).default("included"),
    })
    .default({}),

  // Additional Details
  notes: z.string().max(1000).optional(),
  images: z.array(z.string()).default([]),
  videoUrl: videoUrlSchema,
  attachments: z
    .array(
      z.object({
        fileName: z.string().min(1),
        fileUrl: storedFileUrlSchema,
        fileSize: z.number().min(0),
        fileType: z.string().min(1),
        ...attachmentAuditFields,
      })
    )
    .max(20)
    .default([]),
  availableFrom: optionalCoercedDate,
  lastRenovated: optionalCoercedDate,
});

// Property attachment schema
const propertyAttachmentSchema = z.object({
  fileName: z.string().min(1),
  fileUrl: storedFileUrlSchema,
  fileSize: z.number().min(0),
  fileType: z.string().min(1),
  ...attachmentAuditFields,
});

// Export unit form data type
export type InlineUnitFormData = z.infer<typeof unitSchema>;

// Enhanced property validation schemas
export const propertyCreateSchema = z.object({
  // Basic Information
  name: z
    .string()
    .min(1, "Property name is required")
    .max(200, "Property name too long"),
  description: z.string().max(2000, "Description too long").optional(),
  // Free string: offered property types are admin-configured; routes enforce
  // new values against the enabled list (property-config), legacy values pass.
  type: z
    .string({ required_error: "Property type is required" })
    .trim()
    .min(1, "Property type is required")
    .max(30, "Property type too long"),
  status: z.nativeEnum(PropertyStatus).default(PropertyStatus.AVAILABLE),

  // Address
  address: addressSchema,

  // Property Type Configuration
  isMultiUnit: z.boolean().default(false),
  totalUnits: z.number().min(1).max(1000).default(1),

  // Embedded Units array (unified approach)
  units: z
    .array(unitSchema)
    .default([])
    .refine((units) => units.length <= 1000, {
      message: "Cannot have more than 1000 units",
    }),

  // Note: bedrooms, bathrooms, squareFootage, rentAmount, securityDeposit
  // are now stored only at the unit level in the units array
  // These fields have been removed from property-level validation

  // Year Built
  yearBuilt: z
    .number()
    .min(1800, "Year built cannot be before 1800")
    .max(
      new Date().getFullYear() + 5,
      "Year built cannot be more than 5 years in the future"
    )
    .optional(),

  // No property-level `features`: the model has no such path, so anything
  // validated here was defaulted and then dropped by mongoose's strict mode.
  // Property features are amenities (see `amenities` below); unit features are
  // the boolean flags on each embedded unit.

  // Property Amenities
  amenities: z.array(amenitySchema).max(50, "Too many amenities").default([]),

  // Images, video tour and Attachments
  images: z.array(z.string()).max(20, "Too many images").default([]),
  videoUrl: videoUrlSchema,
  attachments: z
    .array(propertyAttachmentSchema)
    .max(20, "Too many attachments")
    .default([]),

  // Ownership (optional for API, will be set from user context)
  ownerId: z.string().min(1, "Owner ID is required").optional(),
  managerId: z.string().min(1, "Manager ID is required").optional(),

});

// Authorization for owner/manager changes is enforced in the route: admins may
// assign them, while the route strips them for other roles.
export const propertyUpdateSchema = propertyCreateSchema.partial();

// ============================================================================
// PROPERTY CONFIGURATION (admin settings module)
// ============================================================================

const configurableTypeOptionSchema = z.object({
  value: z
    .string()
    .min(1)
    .max(30)
    .regex(/^[a-z0-9_]+$/, "Type values must be lowercase slugs"),
  label: z.string().trim().min(1).max(50),
  // Recomputed server-side from the built-in set; accepted for round-trips.
  builtIn: z.boolean().optional(),
  enabled: z.boolean().default(true),
});

export const propertyConfigurationSchema = z.object({
  propertyTypes: z.array(configurableTypeOptionSchema).max(60),
  unitTypes: z.array(configurableTypeOptionSchema).max(60),
  amenities: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        category: z.enum(AMENITY_CATEGORIES),
      })
    )
    .max(100),
  unitDefaults: z.object({
    unitType: z.string().trim().min(1).max(30),
    bedrooms: z.number().min(0).max(20),
    bathrooms: z.number().min(0).max(20),
    squareFootage: z.number().min(50).max(50000),
    rentAmount: z.number().min(0).max(100000),
    securityDeposit: z.number().min(0).max(50000),
  }),
  defaultCountry: z.string().trim().min(1).max(100),
});

export const propertyQuerySchema = z.object({
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(100).default(10),
  search: z.string().optional(),
  type: z.string().trim().min(1).max(30).optional(),
  status: z.nativeEnum(PropertyStatus).optional(),
  minRent: z.coerce.number().min(0).optional(),
  maxRent: z.coerce.number().min(0).optional(),
  bedrooms: z.coerce.number().min(0).optional(),
  bathrooms: z.coerce.number().min(0).optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  unitType: z.string().trim().min(1).max(30).optional(),
  isMultiUnit: z.coerce.boolean().optional(),
  amenities: z.string().optional(),
  hasAvailableUnits: z.coerce.boolean().optional(),
  sortBy: z
    .enum(["name", "rentAmount", "createdAt", "squareFootage"])
    .default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

// Legacy schema for backward compatibility
export const propertySchema = propertyCreateSchema;

// ============================================================================
// TENANT VALIDATIONS
// ============================================================================

// Note: emergencyContactSchema and employmentInfoSchema are defined above in USER VALIDATIONS section

export const tenantSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
  dateOfBirth: z
    .union([z.string(), z.date()])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      if (typeof val === "string") return new Date(val);
      return val;
    }),
  ssn: z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === "") return undefined;
      return val.trim();
    })
    .refine(
      (val) => {
        if (!val) return true; // Allow empty/undefined values
        return /^\d{3}-?\d{2}-?\d{4}$/.test(val);
      },
      { message: "Invalid SSN format" }
    )
    .transform((val) => {
      if (!val) return val;
      // Remove any existing dashes and add them in the correct format
      const cleaned = val.replace(/\D/g, "");
      if (cleaned.length === 9) {
        return `${cleaned.slice(0, 3)}-${cleaned.slice(3, 5)}-${cleaned.slice(
          5
        )}`;
      }
      return val;
    }),
  employmentInfo: employmentInfoSchema.optional(),
  emergencyContacts: z
    .array(emergencyContactSchema)
    .max(5, "Too many emergency contacts")
    .default([]),
  creditScore: z
    .number()
    .min(300, "Credit score too low")
    .max(850, "Credit score too high")
    .optional(),
  backgroundCheckStatus: z
    .enum(["pending", "approved", "rejected"])
    .default("pending"),
  moveInDate: z
    .union([z.string(), z.date()])
    .optional()
    .transform((val) => {
      if (!val || (typeof val === "string" && val.trim() === ""))
        return undefined;
      if (typeof val === "string") {
        const date = new Date(val);
        if (isNaN(date.getTime())) return undefined;
        return date;
      }
      return val;
    })
    .refine(
      (val) => {
        if (!val) return true; // Allow empty/undefined values

        // No range cap — historical tenancies and scheduled future move-ins are
        // both legitimate. Only an unparseable date is rejected.
        return !isNaN(new Date(val).getTime());
      },
      {
        message: "Move-in date must be a valid date",
      }
    ),
  applicationDate: z
    .union([z.string(), z.date()])
    .optional()
    .transform((val) => {
      if (!val) return new Date();
      if (typeof val === "string") return new Date(val);
      return val;
    }),
  documents: z.array(z.string()).default([]),
});

// ============================================================================
// LEASE VALIDATIONS
// ============================================================================

export const lateFeeConfigSchema = z.object({
  enabled: z.boolean().default(false),
  gracePeriodDays: z
    .number()
    .min(0, "Grace period cannot be negative")
    .max(30, "Grace period cannot exceed 30 days")
    .default(5),
  feeType: z.enum(["fixed", "percentage", "tiered", "daily"]).default("fixed"),
  feeAmount: z
    .number()
    .min(0, "Fee amount cannot be negative")
    .max(1000, "Fee amount too high"),
  maxFeeAmount: z
    .number()
    .min(0, "Maximum fee amount cannot be negative")
    .optional(),
  minFeeAmount: z
    .number()
    .min(0, "Minimum fee amount cannot be negative")
    .optional(),
  dailyLateFee: z
    .number()
    .min(0, "Daily late fee cannot be negative")
    .max(1000, "Daily late fee amount too high")
    .optional(),
  percentageFee: z
    .number()
    .min(0, "Percentage fee cannot be negative")
    .max(100, "Percentage fee cannot exceed 100%")
    .optional(),
  flatFee: z
    .number()
    .min(0, "Flat fee cannot be negative")
    .max(1000, "Flat fee amount too high")
    .optional(),
  maxLateFee: z
    .number()
    .min(0, "Maximum late fee cannot be negative")
    .optional(),
  tiers: z
    .array(
      z.object({
        daysOverdue: z.number().int().min(1),
        amount: z.number().min(0),
        percentage: z.number().min(0).max(100).optional(),
      })
    )
    .max(24, "Too many late-fee tiers")
    .default([]),
  compoundDaily: z.boolean().default(false),
  notificationDays: z
    .array(z.number().int().min(1).max(365))
    .default([3, 7, 14]),
});

export const leasePaymentConfigSchema = z.object({
  rentDueDay: z
    .number()
    .min(1, "Rent due day must be between 1 and 31")
    .max(31, "Rent due day must be between 1 and 31")
    .default(1),
  lateFeeConfig: lateFeeConfigSchema,
  acceptedPaymentMethods: z
    .array(z.nativeEnum(PaymentMethod))
    .min(1, "At least one payment method must be accepted")
    .default([PaymentMethod.BANK_TRANSFER, PaymentMethod.CREDIT_CARD]),
  autoGenerateInvoices: z.boolean().default(true),
  autoEmailInvoices: z.boolean().default(false),
  // Payment is a receipt/gateway-attempt record in v2.3. Recurring obligations
  // are represented exclusively by Invoice, so new lease payloads cannot opt
  // back into the retired Payment-schedule writer.
  autoCreatePayments: z.literal(false).default(false),
  prorationEnabled: z.boolean().default(true),
  prorationMethod: z.literal("daily").default("daily"),
  roundingMethod: z.enum(["round", "floor", "ceil"]).default("round"),
  minimumProrationCharge: z
    .number()
    .min(0, "Minimum proration charge cannot be negative")
    .default(0),
  advancePaymentMonths: z
    .number()
    .min(0, "Advance payment months cannot be negative")
    .max(
      0,
      "Advance payment months are not supported; rent is billed by the canonical monthly schedule"
    )
    .default(0),
});

export const leaseTermsSchema = z.object({
  rentAmount: z
    .number()
    .min(0, "Rent cannot be negative")
    .max(100000, "Rent too high"),
  securityDeposit: z
    .number()
    .min(0, "Security deposit cannot be negative")
    .max(50000, "Security deposit too high"),
  lateFee: z
    .number()
    .min(0, "Late fee cannot be negative")
    .max(1000, "Late fee too high"),
  petDeposit: z
    .number()
    .min(0, "Pet deposit cannot be negative")
    .max(5000, "Pet deposit too high")
    .optional(),
  utilities: z
    .array(
      z.enum([
        "electricity",
        "gas",
        "water",
        "sewer",
        "trash",
        "internet",
        "cable",
        "heating",
        "cooling",
        "landscaping",
      ])
    )
    .default([]),
  restrictions: z
    .array(z.string())
    .max(20, "Too many restrictions")
    .default([]),
  paymentConfig: leasePaymentConfigSchema.optional(),
});

export const leaseSchema = z
  .object({
    propertyId: z.string().min(1, "Property ID is required"),
    unitId: z.string().min(1, "Unit ID is required"),
    tenantId: z.string().min(1, "Tenant ID is required"),
    // Set when staff build the lease from an approved application, so the two
    // records point at each other exactly as an auto-drafted lease does. The
    // route checks the application really exists and is not already leased.
    applicationId: z.string().min(1).optional(),
    startDate: z
      .string()
      .min(1, "Start date is required")
      .transform((val) => {
        const date = new Date(val);
        if (isNaN(date.getTime())) {
          throw new Error("Invalid start date format");
        }
        return date;
      }),
    endDate: z
      .string()
      .min(1, "End date is required")
      .transform((val) => {
        const date = new Date(val);
        if (isNaN(date.getTime())) {
          throw new Error("Invalid end date format");
        }
        return date;
      }),
    status: z
      .enum(["draft", "pending_signature", "active"])
      .optional(),
    terms: leaseTermsSchema,
    documents: z.array(z.string().url("Invalid document URL")).optional(),
    renewalOptions: z
      .object({
        available: z.boolean().default(false),
        terms: z.string().max(1000, "Renewal terms too long").optional(),
      })
      .optional(),
    notes: z.string().max(2000, "Notes too long").optional(),
  })
  .refine((data) => data.endDate > data.startDate, {
    message: "End date must be after start date",
    path: ["endDate"],
  });

// Lease update schema (partial without refinement for updates)
export const leaseUpdateSchema = z.object({
  propertyId: z.string().min(1, "Property ID is required").optional(),
  unitId: z.string().min(1, "Unit ID is required").optional(),
  tenantId: z.string().min(1, "Tenant ID is required").optional(),
  startDate: z
    .string()
    .min(1, "Start date is required")
    .transform((val) => {
      const date = new Date(val);
      if (isNaN(date.getTime())) {
        throw new Error("Invalid start date format");
      }
      return date;
    })
    .optional(),
  endDate: z
    .string()
    .min(1, "End date is required")
    .transform((val) => {
      const date = new Date(val);
      if (isNaN(date.getTime())) {
        throw new Error("Invalid end date format");
      }
      return date;
    })
    .optional(),
  terms: leaseTermsSchema.partial().optional(),
  documents: z.array(z.string().url("Invalid document URL")).optional(),
  renewalOptions: z
    .object({
      available: z.boolean().default(false),
      terms: z.string().max(1000, "Renewal terms too long").optional(),
    })
    .optional(),
  notes: z.string().max(2000, "Notes too long").optional(),
});

export const leaseRenewalSchema = z.object({
  newStartDate: z
    .string()
    .transform((value) => new Date(value))
    .refine((value) => !Number.isNaN(value.getTime()), "Invalid start date")
    .optional(),
  newEndDate: z
    .string()
    .min(1, "New end date is required")
    .transform((value) => new Date(value))
    .refine((value) => !Number.isNaN(value.getTime()), "Invalid end date"),
  newTerms: leaseTermsSchema.deepPartial().optional(),
  notes: z.string().max(2000, "Notes too long").optional(),
});

// ============================================================================
// PAYMENT VALIDATIONS
// ============================================================================

export const paymentSchema = z.object({
  tenantId: z.string().min(1, "Tenant ID is required"),
  propertyId: z.string().min(1, "Property ID is required"),
  leaseId: z.string().optional(),
  amount: z
    .number()
    .min(0.01, "Amount must be at least $0.01")
    .max(100000, "Amount too high"),
  type: z.nativeEnum(PaymentType),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  dueDate: z.date(),
  description: z.string().max(500, "Description too long").optional(),
  notes: z.string().max(1000, "Notes too long").optional(),
});

export const paymentCreateSchema = z.object({
  tenantId: z.string().min(1, "Tenant is required"),
  propertyId: z.string().min(1, "Property is required"),
  leaseId: z.string().optional(),
  amount: z
    .number({ required_error: "Amount is required" })
    .min(0.01, "Amount must be at least $0.01")
    .max(100000, "Amount cannot exceed $100,000"),
  type: z.nativeEnum(PaymentType, {
    required_error: "Payment type is required",
  }),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  dueDate: z.date({ required_error: "Due date is required" }),
  description: z.string().max(500, "Description too long").optional(),
  notes: z.string().max(1000, "Notes too long").optional(),
});

export const paymentUpdateSchema = paymentCreateSchema.partial().extend({
  status: z
    .enum(["pending", "paid", "partial", "overdue", "cancelled", "refunded", "failed"])
    .optional(),
  paidDate: z.date().optional(),
});

// ============================================================================
// MAINTENANCE VALIDATIONS
// ============================================================================

export const maintenanceRequestSchema = z.object({
  propertyId: z.string().min(1, "Property ID is required"),
  unitId: z.string().optional(),
  tenantId: z.string().min(1, "Tenant ID is required"),
  assignedTo: z.string().optional(),
  title: z.string().min(1, "Title is required").max(200, "Title too long"),
  description: z
    .string()
    .min(1, "Description is required")
    .max(2000, "Description too long"),
  priority: z
    .nativeEnum(MaintenancePriority)
    .default(MaintenancePriority.MEDIUM),
  category: z.enum([
    "Plumbing",
    "Electrical",
    "HVAC",
    "Appliances",
    "Flooring",
    "Painting",
    "Roofing",
    "Windows",
    "Doors",
    "Landscaping",
    "Cleaning",
    "Pest Control",
    "Security",
    "General Repair",
    "Emergency",
    "Other",
  ]),
  images: z
    .array(z.string().url("Invalid image URL"))
    .max(10, "Too many images")
    .default([]),
  contactPhone: z
    .string()
    .trim()
    .min(7, "Contact phone must be at least 7 characters")
    .max(20, "Contact phone cannot exceed 20 characters")
    .optional(),
  estimatedCost: z
    .number()
    .min(0, "Cost cannot be negative")
    .max(100000, "Cost too high")
    .optional(),
  scheduledDate: z
    .union([z.string(), z.date()])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      if (typeof val === "string") {
        const date = new Date(val);
        if (isNaN(date.getTime())) {
          throw new Error("Invalid date format");
        }
        return date;
      }
      return val;
    }),
  notes: z.string().max(1000, "Notes too long").optional(),
});

// ============================================================================
// SUPPORT TICKET VALIDATIONS
// ============================================================================

export const ticketSchema = z.object({
  tenantId: z.string().min(1, "Tenant ID is required"),
  propertyId: z.string().optional(),
  unitId: z.string().optional(),
  assignedTo: z.string().optional(),
  createdBy: z.object({
    userId: z.string().min(1, "Creator user ID is required"),
    role: z.string().min(1, "Creator role is required"),
  }),
  title: z.string().min(1, "Title is required").max(200, "Title too long"),
  description: z
    .string()
    .min(1, "Description is required")
    .max(3000, "Description too long"),
  category: z.nativeEnum(TicketCategory),
  priority: z.nativeEnum(TicketPriority).default(TicketPriority.MEDIUM),
  attachments: z
    .array(
      z.string().refine(
        (value) => isTenantDocumentLink(value) || /^https?:\/\//i.test(value),
        "Invalid attachment URL"
      )
    )
    .max(10, "Too many attachments")
    .default([]),
});

export const ticketCommentSchema = z.object({
  message: z
    .string()
    .min(1, "Comment is required")
    .max(2000, "Comment too long"),
  attachments: z
    .array(
      z.string().refine(
        (value) => isTenantDocumentLink(value) || /^https?:\/\//i.test(value),
        "Invalid attachment URL"
      )
    )
    .max(5, "Too many attachments")
    .default([]),
  isInternal: z.boolean().default(false),
});

// ============================================================================
// CONTACT INQUIRY VALIDATIONS
// ============================================================================

/**
 * Public payload — anyone on the internet can post this, so every field is
 * bounded and nothing here can set status, assignment or the reference number.
 */
export const contactInquirySchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(1, "First name is required")
    .max(100, "First name too long"),
  lastName: z
    .string()
    .trim()
    .min(1, "Last name is required")
    .max(100, "Last name too long"),
  email: z.string().trim().email("Invalid email address").max(200),
  phone: z
    .string()
    .trim()
    .max(40, "Phone too long")
    .refine((value) => !value || isValidPhoneNumber(value), "Invalid phone number")
    .optional()
    .or(z.literal("")),
  topic: z.nativeEnum(InquiryTopic).default(InquiryTopic.GENERAL),
  propertyRef: z.string().trim().max(200).optional().or(z.literal("")),
  propertyLabel: z.string().trim().max(200).optional().or(z.literal("")),
  message: z
    .string()
    .trim()
    .min(10, "Please add a little more detail")
    .max(5000, "Message too long"),
  /**
   * Honeypot: hidden from real users, so anything in it is a bot. It is only
   * accepted here — rejecting it in validation would echo the field name back
   * in the error and tell a scraper exactly what to leave blank next time.
   */
  company: z.string().max(200).optional().or(z.literal("")),
});

export const inquiryReplySchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Reply is required")
    .max(5000, "Reply too long"),
});

export const inquiryUpdateSchema = z.object({
  status: z.nativeEnum(InquiryStatus).optional(),
  assignedTo: z.string().nullable().optional(),
  read: z.boolean().optional(),
});

// ============================================================================
// SEARCH AND FILTER VALIDATIONS
// ============================================================================

export const paginationSchema = z.object({
  page: z.number().min(1, "Page must be at least 1").default(1),
  limit: z
    .number()
    .min(1, "Limit must be at least 1")
    .max(100, "Limit too high")
    .default(10),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  search: z.string().optional(),
});

export const activeLeaseFilterSchema = paginationSchema.extend({
  propertyId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid property ID").optional(),
  tenantId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid tenant ID").optional(),
});

export const propertyFilterSchema = paginationSchema.extend({
  type: z.nativeEnum(PropertyType).optional(),
  status: z.nativeEnum(PropertyStatus).optional(),
  minRent: z.number().min(0).optional(),
  maxRent: z.number().min(0).optional(),
  bedrooms: z.number().min(0).optional(),
  bathrooms: z.number().min(0).optional(),
  city: z.string().optional(),
  state: z.string().optional(),
});

export const paymentFilterSchema = paginationSchema.extend({
  type: z.nativeEnum(PaymentType).optional(),
  status: z
    .enum(["pending", "paid", "partial", "overdue", "cancelled", "refunded", "failed"])
    .optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  tenantId: z.string().optional(),
  propertyId: z.string().optional(),
  startDate: z.date().optional(),
  endDate: z.date().optional(),
});

// ============================================================================
// TENANT PAYMENT VALIDATIONS
// ============================================================================

export const tenantPaymentProcessSchema = z.object({
  paymentId: z.string().min(1, "Payment ID is required"),
  paymentMethod: z.string().min(1, "Payment method is required"),
  savePaymentMethod: z.boolean().optional().default(false),
  confirmAmount: z
    .number()
    .min(0.01, "Amount must be at least $0.01")
    .max(100000, "Amount too high")
    .optional(),
});

export const tenantPaymentFilterSchema = z.object({
  status: z.enum(["all", "paid", "pending", "overdue", "failed"]).optional(),
  type: z
    .enum(["all", "rent", "security_deposit", "late_fee", "utility", "other"])
    .optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.number().min(1).optional().default(1),
  limit: z.number().min(1).max(100).optional().default(10),
});

export const receiptRequestSchema = z.object({
  paymentId: z.string().min(1, "Payment ID is required"),
  format: z.enum(["pdf", "json"]).optional().default("pdf"),
});

// ============================================================================
// API RESPONSE VALIDATIONS
// ============================================================================

export const apiResponseSchema = z.object({
  success: z.boolean(),
  data: z.any().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
  pagination: z
    .object({
      page: z.number(),
      limit: z.number(),
      total: z.number(),
      totalPages: z.number(),
    })
    .optional(),
});

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Parse `data` against a schema, returning either the parsed value or a flat
 * list of messages.
 *
 * The input type parameter is deliberately `any`. `z.ZodSchema<T>` is
 * `ZodType<T, ZodTypeDef, T>` — it demands that a schema's input and output
 * types match, which is false for any schema using `.transform()` or
 * `.default()`. Since this function accepts `unknown` and parses it, the input
 * side carries no information worth constraining, and pinning it only forced
 * call sites to cast (`validateSchema(leaseSchema as any, body)`) or to drop
 * transforms they wanted.
 */
export function validateSchema<TOutput>(
  schema: z.ZodType<TOutput, z.ZodTypeDef, any>,
  data: unknown
): { success: true; data: TOutput } | { success: false; errors: string[] } {
  try {
    const validatedData = schema.parse(data);
    return { success: true, data: validatedData };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const errors = error.errors.map(
        (err) => `${err.path.join(".")}: ${err.message}`
      );
      return { success: false, errors };
    }
    return { success: false, errors: ["Validation failed"] };
  }
}

export function createApiError(message: string, statusCode: number = 400) {
  const error = new Error(message) as unknown;
  (error as { statusCode: number }).statusCode = statusCode;
  return error;
}

// ============================================================================
// WORK ORDER VALIDATION SCHEMAS
// ============================================================================

export const workOrderSchema = z.object({
  maintenanceRequestId: z.string().min(1, "Maintenance request ID is required"),
  assignedTo: z.string().min(1, "Assigned user ID is required"),
  title: z.string().min(1, "Title is required").max(200, "Title too long"),
  description: z
    .string()
    .min(1, "Description is required")
    .max(2000, "Description too long"),
  status: z
    .enum(["pending", "assigned", "in_progress", "completed", "cancelled"])
    .optional(),
  priority: z.enum(["low", "medium", "high", "emergency"]).optional(),
  estimatedCost: z
    .number()
    .min(0, "Estimated cost must be non-negative")
    .optional(),
  actualCost: z.number().min(0, "Actual cost must be non-negative").optional(),
  scheduledDate: z.string().datetime().optional(),
  completedDate: z.string().datetime().optional(),
  notes: z.string().max(2000, "Notes too long").optional(),
  materials: z.array(z.string().max(200, "Material name too long")).optional(),
  laborHours: z.number().min(0, "Labor hours must be non-negative").optional(),
});

export const workOrderUpdateSchema = workOrderSchema.partial();

// ============================================================================
// APPLICATION VALIDATIONS
// ============================================================================

export const applicationFeeSchema = z.object({
  amount: z
    .number()
    .min(0, "Application fee cannot be negative")
    .max(1000, "Application fee too high"),
  status: z.enum(["pending", "paid", "refunded", "waived"]).default("pending"),
  paymentMethod: z.string().optional(),
  transactionId: z.string().optional(),
  paidAt: z.coerce.date().optional(),
});

export const applicationDocumentSchema = z.object({
  type: z.enum([
    "id_verification",
    "income_verification",
    "employment_letter",
    "bank_statement",
    "reference_letter",
    "previous_lease",
    "other",
  ]),
  fileName: z.string().min(1, "File name is required"),
  fileUrl: z.string().refine(
    (value) =>
      /^\/api\/tenant\/documents\/[0-9a-fA-F]{24}\/download$/.test(value) ||
      /^https?:\/\//i.test(value),
    "Invalid file URL"
  ),
  uploadedAt: z.coerce.date().default(() => new Date()),
  verified: z.boolean().default(false),
});

export const previousAddressSchema = z.object({
  address: z
    .string()
    .min(1, "Address is required")
    .max(500, "Address too long"),
  landlordName: z.string().max(100, "Landlord name too long").optional(),
  landlordContact: z.string().max(100, "Landlord contact too long").optional(),
  moveInDate: z.coerce.date(),
  moveOutDate: z.coerce.date(),
  reasonForLeaving: z.string().max(500, "Reason too long").optional(),
});

export const applicationSchema = z.object({
  propertyId: z.string().min(1, "Property ID is required"),
  applicantId: z.string().min(1, "Applicant ID is required"),
  status: z
    .enum([
      "draft",
      "submitted",
      "under_review",
      "screening_in_progress",
      "approved",
      "rejected",
      "withdrawn",
    ])
    .default("draft"),
  applicationFee: applicationFeeSchema,
  personalInfo: z.object({
    firstName: z
      .string()
      .min(1, "First name is required")
      .max(50, "First name too long"),
    lastName: z
      .string()
      .min(1, "Last name is required")
      .max(50, "Last name too long"),
    email: z.string().email("Invalid email address"),
    phone: z.string().min(1, "Phone number is required"),
      dateOfBirth: z.coerce.date(),
    ssn: z
      .string()
      .regex(/^\d{3}-\d{2}-\d{4}$/, "SSN must be in format XXX-XX-XXXX")
      .optional(),
  }),
  employmentInfo: z
    .object({
      employer: z.string().max(200, "Employer name too long").optional(),
      position: z.string().max(100, "Position too long").optional(),
      income: z
        .number()
        .min(0, "Income cannot be negative")
        .max(10000000, "Income too high")
        .optional(),
      startDate: z.coerce.date().optional(),
      employerContact: z
        .string()
        .max(100, "Employer contact too long")
        .optional(),
    })
    .optional(),
  emergencyContacts: z
    .array(emergencyContactSchema)
    .max(5, "Too many emergency contacts")
    .default([]),
  previousAddresses: z
    .array(previousAddressSchema)
    .max(10, "Too many previous addresses")
    .default([]),
  documents: z
    .array(applicationDocumentSchema)
    .max(20, "Too many documents")
    .default([]),
  additionalInfo: z
    .object({
      pets: z.string().max(1000, "Pet information too long").optional(),
      vehicles: z.string().max(1000, "Vehicle information too long").optional(),
      reasonForMoving: z
        .string()
        .max(1000, "Reason for moving too long")
        .optional(),
      additionalNotes: z
        .string()
        .max(2000, "Additional notes too long")
        .optional(),
    })
    .optional(),
  submittedAt: z.coerce.date().optional(),
  reviewedAt: z.coerce.date().optional(),
  reviewedBy: z.string().optional(),
  reviewNotes: z.string().max(2000, "Review notes too long").optional(),
});

export const applicationUpdateSchema = applicationSchema.partial();

// ============================================================================
// PUBLIC RENTAL CHECKOUT
//
// The payload the public checkout posts. Deliberately its own schema rather
// than a loosened `applicationSchema`: this one is filled in by an anonymous
// visitor, so it accepts registration details and accepts NOTHING that decides
// the outcome — status, fees, pricing and the applicant id are all server-set.
// ============================================================================

const trimmed = (max: number, label: string) =>
  z.string().trim().max(max, `${label} too long`);

const optionalText = (max: number, label: string) =>
  trimmed(max, label).optional().or(z.literal(""));

/**
 * A calendar date the visitor picked, as a LOCAL midnight `Date`.
 *
 * `z.coerce.date()` is wrong for these. It hands "2026-09-16" to the Date
 * constructor, which reads a bare date as UTC — so on any install west of
 * Greenwich the stored day is the one before the applicant chose, and the
 * move-in guard then rejects the earliest date its own picker offered.
 * `parseISODate` is what the browser used to build the value, so using it here
 * is what makes both ends mean the same day.
 */
const calendarDate = z
  .string()
  .trim()
  // A full ISO timestamp is tolerated so a caller that sent one still works;
  // only the date half was ever meaningful.
  .transform((value) => parseISODate(value.slice(0, 10)))
  .refine((date): date is Date => date !== null, "Enter a valid date");

/**
 * Step 1. `mode` mirrors `CheckoutAccount` in lib/checkout/types.ts — an
 * `existing` account contributes nothing, because the server reads the session
 * rather than believing whatever name and email the body claims.
 */
const checkoutAccountSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("existing") }),
  z.object({
    mode: z.literal("new"),
    firstName: trimmed(50, "First name").min(1, "First name is required"),
    lastName: trimmed(50, "Last name").min(1, "Last name is required"),
    email: z.string().trim().toLowerCase().email("Invalid email address").max(200),
    phone: z
      .string()
      .trim()
      .min(1, "Phone number is required")
      .max(40, "Phone too long")
      .refine((value) => isValidPhoneNumber(value), "Invalid phone number"),
    dateOfBirth: calendarDate,
    password: z
      .string()
      .min(
        PASSWORD_MIN_LENGTH,
        `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`
      )
      .max(128, "Password too long"),
  }),
]);

const checkoutLeaseTermsSchema = z.object({
  moveInDate: calendarDate,
  termMonths: z.number().int().min(1).max(60),
  // Every count is required rather than defaulted: the checkout always sends
  // all three, and a default here would make the schema's parsed output differ
  // from its input, which is exactly the shape `validateSchema` cannot express.
  occupants: z.object({
    adults: z.number().int().min(1, "There must be at least one adult").max(10),
    children: z.number().int().min(0).max(10),
    pets: z.number().int().min(0).max(5),
  }),
  petDetails: optionalText(1000, "Pet details"),
  vehicles: optionalText(1000, "Vehicle details"),
});

const checkoutProfileSchema = z.object({
  employer: optionalText(200, "Employer name"),
  position: optionalText(100, "Position"),
  annualIncome: z
    .number()
    .min(0, "Income cannot be negative")
    .max(10000000, "Income too high"),
  employmentStartDate: calendarDate.optional(),
  employerContact: optionalText(100, "Employer contact"),

  currentAddress: trimmed(500, "Address").min(1, "Current address is required"),
  currentLandlordName: optionalText(100, "Landlord name"),
  currentLandlordContact: optionalText(100, "Landlord contact"),
  reasonForMoving: optionalText(1000, "Reason for moving"),

  emergencyContactName: trimmed(100, "Emergency contact name").min(
    1,
    "Emergency contact name is required"
  ),
  emergencyContactRelationship: optionalText(50, "Relationship"),
  emergencyContactPhone: z
    .string()
    .trim()
    .min(1, "Emergency contact phone is required")
    .max(40, "Phone too long")
    .refine((value) => isValidPhoneNumber(value), "Invalid phone number"),
  emergencyContactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email address")
    .max(200)
    .optional()
    .or(z.literal("")),

  additionalNotes: optionalText(2000, "Additional notes"),
});

export const rentalApplicationSchema = z.object({
  propertyId: z.string().min(1, "Property is required"),
  unitId: z.string().min(1, "Unit is required"),
  account: checkoutAccountSchema,
  leaseTerms: checkoutLeaseTermsSchema,
  profile: checkoutProfileSchema,
  consent: z.object({
    screening: z.literal(true, {
      errorMap: () => ({
        message: "Authorise the background and credit check to continue",
      }),
    }),
    terms: z.literal(true, {
      errorMap: () => ({ message: "Confirm your information is accurate" }),
    }),
  }),
  /**
   * Honeypot, same contract as the contact form: only accepted here so the
   * error message never names the field a scraper should leave blank.
   */
  company: optionalText(200, "Company"),
});

export type RentalApplicationInput = z.infer<typeof rentalApplicationSchema>;

// ============================================================================
// SCREENING VALIDATIONS
// ============================================================================

export const creditReportSchema = z.object({
  score: z
    .number()
    .min(300, "Credit score too low")
    .max(850, "Credit score too high"),
  reportDate: z.date().default(() => new Date()),
  provider: z.enum(["TransUnion", "Experian", "Equifax", "Other"]),
  reportId: z.string().min(1, "Report ID is required"),
  details: z.any().optional(),
});

export const backgroundCheckSchema = z.object({
  status: z.enum(["clear", "flagged", "failed"]),
  reportDate: z.date().default(() => new Date()),
  provider: z.string().min(1, "Provider is required"),
  reportId: z.string().min(1, "Report ID is required"),
  findings: z.array(z.string()).max(50, "Too many findings").default([]),
  details: z.any().optional(),
});

export const evictionHistorySchema = z.object({
  hasEvictions: z.boolean().default(false),
  reportDate: z.date().default(() => new Date()),
  provider: z.string().min(1, "Provider is required"),
  reportId: z.string().min(1, "Report ID is required"),
  evictions: z
    .array(
      z.object({
        date: z.date(),
        location: z.string().max(200, "Location too long"),
        amount: z.number().min(0, "Amount cannot be negative").optional(),
        status: z.enum(["filed", "judgment", "dismissed", "settled"]),
      })
    )
    .max(20, "Too many eviction records")
    .default([]),
});

export const screeningReportSchema = z.object({
  applicationId: z.string().min(1, "Application ID is required"),
  applicantId: z.string().min(1, "Applicant ID is required"),
  status: z
    .enum(["pending", "in_progress", "completed", "failed"])
    .default("pending"),
  creditReport: creditReportSchema.optional(),
  backgroundCheck: backgroundCheckSchema.optional(),
  evictionHistory: evictionHistorySchema.optional(),
  overallScore: z
    .number()
    .min(0, "Score cannot be negative")
    .max(100, "Score cannot exceed 100")
    .optional(),
  recommendation: z.enum(["approve", "reject", "conditional"]).optional(),
  notes: z.string().max(2000, "Notes too long").optional(),
  completedAt: z.date().optional(),
});

// ============================================================================
// INSPECTION VALIDATIONS
// ============================================================================

export const inspectionItemSchema = z.object({
  room: z.string().min(1, "Room is required").max(100, "Room name too long"),
  item: z
    .string()
    .min(1, "Item is required")
    .max(200, "Item description too long"),
  condition: z.enum(["excellent", "good", "fair", "poor", "damaged"]),
  notes: z.string().max(1000, "Notes too long").optional(),
  photos: z
    .array(z.string().url("Invalid photo URL"))
    .max(10, "Too many photos per item")
    .default([]),
  requiresAttention: z.boolean().default(false),
});

export const inspectionSignatureSchema = z.object({
  signedAt: z.coerce.date().default(() => new Date()),
  signature: z.string().min(1, "Signature data is required"),
  ipAddress: z.string().optional(),
});

export const inspectionSchema = z.object({
  propertyId: z.string().min(1, "Property ID is required"),
  tenantId: z.string().optional(),
  leaseId: z.string().optional(),
  type: z.enum(["move_in", "move_out", "routine", "maintenance"]),
  status: z
    .enum(["scheduled", "in_progress", "completed", "cancelled"])
    .default("scheduled"),
  // Dates arrive as ISO strings over JSON, so coerce instead of requiring Date
  scheduledDate: z.coerce.date(),
  completedDate: z.coerce.date().optional(),
  inspectorId: z.string().min(1, "Inspector ID is required"),
  items: z
    .array(inspectionItemSchema)
    .max(200, "Too many inspection items")
    .default([]),
  overallCondition: z.enum(["excellent", "good", "fair", "poor"]).optional(),
  tenantSignature: inspectionSignatureSchema.optional(),
  inspectorSignature: inspectionSignatureSchema.optional(),
  photos: z
    .array(z.string().url("Invalid photo URL"))
    .max(50, "Too many photos")
    .default([]),
  notes: z.string().max(2000, "Notes too long").optional(),
});

export const inspectionUpdateSchema = inspectionSchema.partial();

// ============================================================================
// DOCUMENT VALIDATION SCHEMAS
// ============================================================================

export const documentSchema = z.object({
  title: z.string().min(1, "Title is required").max(200, "Title too long"),
  description: z.string().max(1000, "Description too long").optional(),
  type: z.enum([
    "lease",
    "application",
    "inspection",
    "maintenance",
    "financial",
    "photo",
    "other",
  ]),
  status: z
    .enum(["active", "pending_approval", "approved", "rejected", "archived"])
    .optional(),
  fileName: z.string().min(1, "File name is required"),
  fileUrl: z.string().url("Invalid file URL"),
  fileSize: z.number().min(0, "File size must be non-negative"),
  mimeType: z.string().min(1, "MIME type is required"),
  propertyId: z.string().optional(),
  tenantId: z.string().optional(),
  leaseId: z.string().optional(),
  uploadedBy: z.string().min(1, "Uploader ID is required"),
  isShared: z.boolean().optional(),
  tags: z.array(z.string().max(50, "Tag too long")).optional(),
  category: z
    .string()
    .min(1, "Category is required")
    .max(100, "Category too long"),
});

export const documentUpdateSchema = documentSchema.partial();

// ============================================================================
// SETTINGS VALIDATIONS
// ============================================================================

export const notificationSettingsSchema = z.object({
  email: z.object({
    enabled: z.boolean().default(true),
    paymentReminders: z.boolean().default(true),
    maintenanceUpdates: z.boolean().default(true),
    leaseReminders: z.boolean().default(true),
    propertyNews: z.boolean().default(false),
    systemAlerts: z.boolean().default(true),
    marketingEmails: z.boolean().default(false),
    weeklyReports: z.boolean().default(true),
    monthlyReports: z.boolean().default(true),
    tenantMessages: z.boolean().default(true),
    documentSharing: z.boolean().default(true),
    calendarReminders: z.boolean().default(true),
    frequency: z.enum(["immediate", "daily", "weekly"]).default("immediate"),
    quietHours: z.object({
      enabled: z.boolean().default(false),
      startTime: z.string().default("22:00"),
      endTime: z.string().default("08:00"),
    }),
  }),
  sms: z.object({
    enabled: z.boolean().default(false),
    emergencyOnly: z.boolean().default(true),
    paymentReminders: z.boolean().default(false),
    maintenanceUpdates: z.boolean().default(false),
    leaseReminders: z.boolean().default(false),
    systemAlerts: z.boolean().default(false),
    frequency: z.enum(["immediate", "daily"]).default("immediate"),
    quietHours: z.object({
      enabled: z.boolean().default(true),
      startTime: z.string().default("22:00"),
      endTime: z.string().default("08:00"),
    }),
  }),
  push: z.object({
    enabled: z.boolean().default(true),
    paymentReminders: z.boolean().default(true),
    maintenanceUpdates: z.boolean().default(true),
    leaseReminders: z.boolean().default(true),
    systemAlerts: z.boolean().default(true),
    tenantMessages: z.boolean().default(true),
    documentSharing: z.boolean().default(true),
    calendarReminders: z.boolean().default(true),
    quietHours: z.object({
      enabled: z.boolean().default(false),
      startTime: z.string().default("22:00"),
      endTime: z.string().default("08:00"),
    }),
  }),
  inApp: z.object({
    enabled: z.boolean().default(true),
    showDesktopNotifications: z.boolean().default(true),
    soundEnabled: z.boolean().default(true),
    badgeCount: z.boolean().default(true),
    autoMarkAsRead: z.boolean().default(false),
    groupSimilar: z.boolean().default(true),
  }),
});

export const securitySettingsSchema = z.object({
  twoFactorAuth: z.object({
    enabled: z.boolean().default(false),
    method: z.enum(["sms", "email", "authenticator"]).default("email"),
    backupCodes: z.array(z.string()).optional(),
  }),
  loginAlerts: z.boolean().default(true),
  sessionTimeout: z.number().min(15).max(480).default(60),
  passwordRequirements: z.object({
    minLength: z.number().min(6).max(32).default(8),
    requireUppercase: z.boolean().default(true),
    requireLowercase: z.boolean().default(true),
    requireNumbers: z.boolean().default(true),
    requireSpecialChars: z.boolean().default(false),
  }),
});

export const displaySettingsSchema = z.object({
  // Core theme settings
  theme: z.enum(["light", "dark", "system"]).default("system"),

  // Language settings (short language code like "en", "es")
  language: z.string().default("en"),

  // Currency settings
  currency: z.string().default("USD"),

  // Quick appearance preferences (Preferences drawer)
  contrast: z.boolean().default(false),
  compact: z.boolean().default(false),
  rtl: z.boolean().default(false),
  navColor: z.enum(["integrate", "apparent"]).default("integrate"),

  // Branding settings (simplified to only what's used in the UI)
  branding: z
    .object({
      logoLight: z.string().default("/images/logo-light.png"),
      logoDark: z.string().default("/images/logo-dark.png"),
      favicon: z.string().default("/favicon.ico"),
      primaryColor: z
        .string()
        .regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/)
        .default("#3B82F6"),
      secondaryColor: z
        .string()
        .regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/)
        .default("#64748B"),
      companyName: z.string().optional(),
      companyAddress: z.string().optional(),
      // Optional R2 metadata saved with branding
      r2: z
        .object({
          logoLight: z
            .object({
              objectKey: z.string().optional(),
              format: z.string().optional(),
              width: z.number().optional(),
              height: z.number().optional(),
              bytes: z.number().optional(),
              optimizedUrls: z.record(z.string()).optional(),
            })
            .optional(),
          logoDark: z
            .object({
              objectKey: z.string().optional(),
              format: z.string().optional(),
              width: z.number().optional(),
              height: z.number().optional(),
              bytes: z.number().optional(),
              optimizedUrls: z.record(z.string()).optional(),
            })
            .optional(),
          favicon: z
            .object({
              objectKey: z.string().optional(),
              format: z.string().optional(),
              width: z.number().optional(),
              height: z.number().optional(),
              bytes: z.number().optional(),
              optimizedUrls: z.record(z.string()).optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

export const privacySettingsSchema = z.object({
  profileVisibility: z
    .enum(["public", "private", "contacts"])
    .default("private"),
  showOnlineStatus: z.boolean().default(true),
  allowDataCollection: z.boolean().default(true),
  allowMarketing: z.boolean().default(false),
  shareUsageData: z.boolean().default(true),
  showContactInfo: z.boolean().default(false),
  allowDirectMessages: z.boolean().default(true),
  showActivityStatus: z.boolean().default(true),
  allowSearchEngineIndexing: z.boolean().default(false),
  shareLocationData: z.boolean().default(false),
  allowThirdPartyIntegrations: z.boolean().default(true),
  dataRetentionPeriod: z.number().min(30).max(2555).default(365),
  cookiePreferences: z.object({
    essential: z.boolean().default(true),
    analytics: z.boolean().default(true),
    marketing: z.boolean().default(false),
    personalization: z.boolean().default(true),
  }),
});

export const profileSettingsSchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  bio: z.string().max(500, "Bio must be 500 characters or less").optional(),
  location: z.string().optional(),
  city: z.string().optional(),
  website: z.string().url("Invalid website URL").optional().or(z.literal("")),
  address: z.string().optional(),
  avatar: z.string().url("Invalid avatar URL").optional().or(z.literal("")),

  // Professional Information
  jobTitle: z.string().optional(),
  company: z.string().optional(),
  dateOfBirth: z
    .union([z.string(), z.date()])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      if (typeof val === "string") {
        if (val.trim() === "") return undefined;
        const date = new Date(val);
        if (isNaN(date.getTime())) {
          throw new Error("Invalid date format");
        }
        return date;
      }
      return val;
    }),
  gender: z
    .enum(["male", "female", "other", "prefer_not_to_say"])
    .default("prefer_not_to_say"),

  // Emergency Contact
  emergencyContact: z
    .object({
      name: z.string().optional(),
      phone: z.string().optional(),
      relationship: z.string().optional(),
    })
    .optional(),

  // Social Links
  socialLinks: z
    .object({
      linkedin: z
        .string()
        .url("Invalid LinkedIn URL")
        .optional()
        .or(z.literal("")),
      twitter: z
        .string()
        .url("Invalid Twitter URL")
        .optional()
        .or(z.literal("")),
      facebook: z
        .string()
        .url("Invalid Facebook URL")
        .optional()
        .or(z.literal("")),
      instagram: z
        .string()
        .url("Invalid Instagram URL")
        .optional()
        .or(z.literal("")),
    })
    .optional(),

  // User Preferences
  preferences: z
    .object({
      preferredContactMethod: z
        .enum(["email", "phone", "sms"])
        .default("email"),
      language: z.string().default("en"),
      timezone: z.string().default("America/New_York"),
      newsletter: z.boolean().default(false),
      marketingEmails: z.boolean().default(false),
    })
    .optional(),
});

// Profile settings schema for updates (with required validation)
export const profileUpdateSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  email: z.string().email("Invalid email address"),
  phone: z.string().optional(),
  bio: z.string().max(500, "Bio must be 500 characters or less").optional(),
  location: z.string().optional(),
  city: z.string().optional(),
  website: z.string().url("Invalid website URL").optional().or(z.literal("")),
  address: z.string().optional(),
  avatar: z.string().optional(),
  jobTitle: z.string().optional(),
  company: z.string().optional(),
  dateOfBirth: z.string().optional(),
  gender: z.enum(["male", "female", "other", "prefer_not_to_say"]).optional(),
  emergencyContact: z
    .object({
      name: z.string().optional(),
      phone: z.string().optional(),
      relationship: z.string().optional(),
    })
    .optional(),
  socialLinks: z
    .object({
      linkedin: z.string().optional(),
      twitter: z.string().optional(),
      facebook: z.string().optional(),
      instagram: z.string().optional(),
    })
    .optional(),
  preferences: z
    .object({
      preferredContactMethod: z.enum(["email", "phone", "sms"]).optional(),
      language: z.string().optional(),
      timezone: z.string().optional(),
      newsletter: z.boolean().optional(),
      marketingEmails: z.boolean().optional(),
    })
    .optional(),
});

export const userSettingsSchema = z.object({
  profile: profileSettingsSchema.optional(),
  notifications: notificationSettingsSchema.optional(),
  security: securitySettingsSchema.optional(),
  display: displaySettingsSchema.optional(),
  privacy: privacySettingsSchema.optional(),
});

export const systemSettingSchema = z.object({
  category: z.enum([
    "general",
    "email",
    "payment",
    "maintenance",
    "security",
    "branding",
    "appearance",
    "localization",
    "notifications",
    "integrations",
  ]),
  key: z.string().min(1).max(100),
  value: z.any(),
  dataType: z.enum([
    "string",
    "number",
    "boolean",
    "object",
    "array",
    "file",
    "url",
    "color",
    "json",
  ]),
  description: z.string().max(500).optional(),
  isPublic: z.boolean().default(false),
  isEditable: z.boolean().default(true),
  validationRules: z
    .object({
      required: z.boolean().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      pattern: z.string().optional(),
      enum: z.array(z.string()).optional(),
      fileTypes: z.array(z.string()).optional(),
      maxFileSize: z.number().optional(),
      minLength: z.number().optional(),
      maxLength: z.number().optional(),
    })
    .optional(),
  metadata: z
    .object({
      group: z.string().optional(),
      order: z.number().default(0).optional(),
      helpText: z.string().optional(),
      icon: z.string().optional(),
      tags: z.array(z.string()).optional(),
      dependencies: z.array(z.string()).optional(),
    })
    .optional(),
});

export const systemSettingsQuerySchema = z.object({
  category: z
    .enum([
      "general",
      "email",
      "payment",
      "maintenance",
      "security",
      "branding",
      "appearance",
      "localization",
      "notifications",
      "integrations",
    ])
    .optional(),
  isPublic: z.boolean().optional(),
  isEditable: z.boolean().optional(),
  group: z.string().optional(),
  tags: z.array(z.string()).optional(),
  search: z.string().optional(),
  page: z.number().min(1).default(1),
  limit: z.number().min(1).max(100).default(20),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
});

// ============================================================================
// PUBLIC SITE VALIDATIONS
// ============================================================================

// Body schema for PUT /api/public-site. Every level is .partial(), because a
// section editor posts only the slice it owns and the route merges that over
// what is already stored — requiring a whole config would make the contact
// editor responsible for not losing the FAQ.
//
// The ceilings repeat PUBLIC_SITE_LIMITS from lib/public-site/content.ts
// rather than importing it: that module owns the icon registry and imports
// lucide-react, and this file is pulled into client bundles
// (components/forms/payment-form.tsx), none of which should pay for an icon
// set to validate a payment. Drift is safe in exactly one direction, and it
// is the harmless one — resolvePublicSiteConfig() re-clamps everything it is
// handed, so a stale number here can only make the API stricter than the
// renderer, never looser.
const publicSiteText = z.string().trim().max(4000);

// Deliberately not an enum. content.ts's whitelist is the authority and an
// unrecognised name resolves to a placeholder icon, so renaming or retiring an
// icon degrades one card instead of 400ing a save that touched nothing else.
const publicSiteIconField = z.string().trim().max(64);

const publicSiteSeoSchema = z
  .object({
    title: publicSiteText,
    description: publicSiteText,
    ogTitle: publicSiteText,
    ogDescription: publicSiteText,
    ogImage: publicSiteText,
  })
  .partial();

const publicSitePageToggleSchema = z
  .object({ enabled: z.boolean() })
  .partial();

const publicSiteLinkSchema = z
  .object({ label: publicSiteText, href: publicSiteText })
  .partial();

const publicSiteIconCardSchema = z
  .object({
    icon: publicSiteIconField,
    title: publicSiteText,
    body: publicSiteText,
  })
  .partial();

const publicSiteSocialLinkSchema = z
  .object({
    icon: publicSiteIconField,
    label: publicSiteText,
    href: publicSiteText,
  })
  .partial();

const publicSiteStepSchema = z
  .object({
    eyebrow: publicSiteText,
    num: publicSiteText,
    title: publicSiteText,
    body: publicSiteText,
    image: publicSiteText,
  })
  .partial();

const publicSiteFaqCategorySchema = z
  .object({
    id: publicSiteText,
    label: publicSiteText,
    items: z
      .array(z.object({ q: publicSiteText, a: publicSiteText }).partial())
      .max(20),
  })
  .partial();

const publicSiteContactMethodSchema = z
  .object({
    icon: publicSiteIconField,
    title: publicSiteText,
    value: publicSiteText,
    href: publicSiteText,
    note: publicSiteText,
  })
  .partial();

export const publicSiteConfigSchema = z
  .object({
    enabled: z.boolean(),
    // Left as free text here and narrowed by the resolver, which rejects
    // anything that is not a single-slash-rooted path — a stored
    // "https://evil.example" would turn a disabled page into an open redirect.
    redirectPath: publicSiteText,
    signedInRedirectPath: publicSiteText,
    pages: z
      .object({
        home: publicSitePageToggleSchema,
        properties: publicSitePageToggleSchema,
        propertyDetail: publicSitePageToggleSchema,
        contact: publicSitePageToggleSchema,
      })
      .partial(),
    brand: z
      .object({
        wordmark: publicSiteText,
        logo: publicSiteText,
        tagline: publicSiteText,
      })
      .partial(),
    nav: z
      .object({
        links: z.array(publicSiteLinkSchema).max(12),
        signInLabel: publicSiteText,
        signInLabelShort: publicSiteText,
        dashboardLabel: publicSiteText,
      })
      .partial(),
    footer: z
      .object({
        tagline: publicSiteText,
        navHeading: publicSiteText,
        legalHeading: publicSiteText,
        legalLinks: z.array(publicSiteText).max(12),
        copyright: publicSiteText,
        socialLinks: z.array(publicSiteSocialLinkSchema).max(8),
      })
      .partial(),
    home: z
      .object({
        seo: publicSiteSeoSchema,
        hero: z
          .object({
            title: publicSiteText,
            subtitle: publicSiteText,
            image: publicSiteText,
            locationLabel: publicSiteText,
            locationPlaceholder: publicSiteText,
            priceLabel: publicSiteText,
            anyPriceLabel: publicSiteText,
            bedsLabel: publicSiteText,
            anyBedsLabel: publicSiteText,
            searchLabel: publicSiteText,
          })
          .partial(),
        listings: z
          .object({
            heading: publicSiteText,
            // Deliberately unbounded here. The editor's number field pushes the
            // parsed value up on every keystroke and only clamps on blur, so a
            // Cmd+S fired mid-edit carries a half-typed "60" (or 0, or 6.5) —
            // rejecting it would 400 the whole form and throw away every other
            // edit in it. clampInt() in content.ts rounds and clamps to 1..24
            // on the way in, so accepting the number costs nothing.
            count: z.coerce.number(),
            ctaLabel: publicSiteText,
          })
          .partial(),
        features: z
          .object({ items: z.array(publicSiteIconCardSchema).max(6) })
          .partial(),
        howItWorks: z
          .object({
            heading: publicSiteText,
            eyebrow: publicSiteText,
            steps: z.array(publicSiteStepSchema).max(6),
          })
          .partial(),
        faq: z
          .object({
            heading: publicSiteText,
            eyebrow: publicSiteText,
            categories: z.array(publicSiteFaqCategorySchema).max(12),
          })
          .partial(),
      })
      .partial(),
    properties: z
      .object({
        seo: publicSiteSeoSchema,
        heading: publicSiteText,
        subheading: publicSiteText,
        emptyHeading: publicSiteText,
        emptyBody: publicSiteText,
      })
      .partial(),
    propertyDetail: z
      .object({
        seo: publicSiteSeoSchema,
        unitsHeading: publicSiteText,
        nearbyHeading: publicSiteText,
        ctaLabel: publicSiteText,
      })
      .partial(),
    contact: z
      .object({
        seo: publicSiteSeoSchema,
        heading: publicSiteText,
        subtitle: publicSiteText,
        methods: z.array(publicSiteContactMethodSchema).max(6),
        form: z
          .object({
            heading: publicSiteText,
            subheading: publicSiteText,
            submitLabel: publicSiteText,
            successMessage: publicSiteText,
          })
          .partial(),
      })
      .partial(),
  })
  .partial();

/** Top-level groups a reset may target, i.e. `keyof PublicSiteConfig`. */
export const PUBLIC_SITE_CONFIG_SECTIONS = Object.keys(
  publicSiteConfigSchema.shape
) as (keyof typeof publicSiteConfigSchema.shape)[];
