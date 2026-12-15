/**
 * PropertyPro - User Registration API Route
 * Public tenant self-registration. A successful registration creates a TENANT
 * user whose `tenantStatus` defaults to "application_submitted", so the new
 * account immediately surfaces under Tenants → Applications for staff review.
 * The applicant cannot sign in until an admin approves the application.
 */

import { NextRequest } from "next/server";
import { User } from "@/models";
import { UserRole } from "@/types";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  withDatabase,
} from "@/lib/api-utils";
import { isValidPhoneNumber, normalizePhoneNumber } from "@/lib/utils";
import {
  ipBasedKeyGenerator,
  withRateLimit,
} from "@/lib/rate-limit";
import {
  setUserPassword,
  validatePasswordStrength,
} from "@/lib/auth-credentials";

// Parse a client-supplied date string; returns `null` when the value is present
// but unparseable so the caller can reject it, or `undefined` when absent.
const parseOptionalDate = (value: unknown): Date | null | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  const date = new Date(value as string);
  return isNaN(date.getTime()) ? null : date;
};

// Years between `date` and now (fractional).
const yearsSince = (date: Date): number =>
  (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

// ============================================================================
// POST /api/auth/register - Register a new tenant applicant
// ============================================================================

const handleRegister = withDatabase(async (request: NextRequest) => {
  try {
    const { success, data: body, error } = await parseRequestBody(request);
    if (!success) {
      console.error("Failed to parse request body:", error);
      return createErrorResponse(error!, 400);
    }

    const {
      firstName,
      lastName,
      email,
      phone,
      password,
      avatar,
      dateOfBirth,
      employmentInfo,
      emergencyContact,
    } = body;

    // SECURITY: public self-registration always creates a TENANT. The caller's
    // `role` (if any) is intentionally ignored — privileged accounts must be
    // provisioned through the guarded admin APIs (`/api/users`), never here.
    // Previously this endpoint trusted a body-supplied role, which let anyone
    // register as `admin`.
    const role = UserRole.TENANT;

    // Validate required account fields
    if (!firstName || !lastName || !email || !password) {
      return createErrorResponse("Missing required fields", 400);
    }

    // Validate email format
    const emailRegex = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;
    if (!emailRegex.test(email)) {
      return createErrorResponse("Invalid email format", 400);
    }

    const weakness = validatePasswordStrength(password);
    if (weakness) {
      return createErrorResponse(weakness, 400);
    }

    // Validate phone number if provided
    if (phone && !isValidPhoneNumber(phone)) {
      return createErrorResponse("Invalid phone number format", 400);
    }

    // Validate date of birth (required for a rental application, must be 18+)
    const dob = parseOptionalDate(dateOfBirth);
    if (dob === undefined) {
      return createErrorResponse("Date of birth is required", 400);
    }
    if (dob === null) {
      return createErrorResponse("Invalid date of birth", 400);
    }
    const age = yearsSince(dob);
    if (age < 18 || age > 120) {
      return createErrorResponse(
        "Applicant must be between 18 and 120 years old",
        400
      );
    }

    // Validate employment info. It is optional as a section, but all-or-nothing:
    // the User model's employmentInfo subdocument requires every field once set.
    let employment:
      | { employer: string; position: string; income: number; startDate: Date }
      | undefined;
    const hasAnyEmployment =
      employmentInfo &&
      (employmentInfo.employer ||
        employmentInfo.position ||
        employmentInfo.income !== undefined ||
        employmentInfo.startDate);
    if (hasAnyEmployment) {
      const income = Number(employmentInfo.income);
      const startDate = parseOptionalDate(employmentInfo.startDate);
      if (
        !employmentInfo.employer ||
        !employmentInfo.position ||
        Number.isNaN(income) ||
        !startDate
      ) {
        return createErrorResponse(
          "Please complete all employment fields (employer, position, income, start date)",
          400
        );
      }
      if (income < 0) {
        return createErrorResponse("Income cannot be negative", 400);
      }
      employment = {
        employer: String(employmentInfo.employer).trim(),
        position: String(employmentInfo.position).trim(),
        income,
        startDate,
      };
    }

    // Emergency contact is optional; keep it only when a name is supplied.
    let emergencyContacts:
      | Array<{
          name: string;
          relationship?: string;
          phone?: string;
          email?: string;
        }>
      | undefined;
    if (emergencyContact && emergencyContact.name) {
      emergencyContacts = [
        {
          name: String(emergencyContact.name).trim(),
          relationship: emergencyContact.relationship
            ? String(emergencyContact.relationship).trim()
            : undefined,
          phone: emergencyContact.phone
            ? String(emergencyContact.phone).trim()
            : undefined,
          email: emergencyContact.email
            ? String(emergencyContact.email).toLowerCase().trim()
            : undefined,
        },
      ];
    }

    try {
      // Check if user already exists
      const existingUser = await User.findOne({ email: email.toLowerCase() });
      if (existingUser) {
        return createErrorResponse("User with this email already exists", 409);
      }

      // Create new tenant applicant. `tenantStatus` defaults to
      // "application_submitted" via the User model, which is what makes the
      // account appear in Tenants → Applications as a pending application.
      const newUser = new User({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.toLowerCase().trim(),
        phone: phone ? normalizePhoneNumber(phone.trim()) : undefined,
        role,
        avatar: avatar || null,
        isActive: true,
        emailVerified: null, // Will be set when email is verified
        dateOfBirth: dob,
        ...(employment ? { employmentInfo: employment } : {}),
        ...(emergencyContacts ? { emergencyContacts } : {}),
      });

      const savedUser = await newUser.save();

      // The credential lives on the Better Auth account record, not the user.
      await setUserPassword(savedUser._id, password, { revokeSessions: false });

      // Remove password from response
      const userResponse = savedUser.toJSON();
      delete userResponse.password;

      return createSuccessResponse(
        {
          user: userResponse,
          pendingApproval: true,
          message:
            "Your application has been submitted and is pending approval.",
        },
        "Application submitted successfully"
      );
    } catch (error: any) {
      // Handle duplicate email error
      if (
        error.code === 11000 ||
        error.message?.includes("Email already exists")
      ) {
        return createErrorResponse("User with this email already exists", 409);
      }

      // Handle validation errors
      if (error.name === "ValidationError") {
        const validationErrors = Object.values(error.errors).map(
          (err: any) => err.message
        );
        return createErrorResponse(
          `Validation error: ${validationErrors.join(", ")}`,
          400
        );
      }

      throw error;
    }
  } catch (error) {
    console.error("Registration error:", error);
    return handleApiError(error);
  }
});

// ============================================================================
// GET /api/auth/register - Get registration information (for testing)
// ============================================================================

// IP-limited: anonymous account-creation attempts, matching the ceiling
// Better Auth applies to its own (disabled) /sign-up/email rule.
export const POST = withRateLimit(
  {
    windowMs: 60 * 60 * 1000,
    maxRequests: 5,
    keyGenerator: ipBasedKeyGenerator,
  },
  handleRegister
);

export const GET = async () => {
  return createSuccessResponse(
    {
      message: "Registration endpoint is available",
      note: "Self-registration always creates a tenant application. The applicant cannot sign in until an admin approves it. Staff/admin accounts are provisioned through the admin panel.",
      requirements: {
        firstName: "Required, max 50 characters",
        lastName: "Required, max 50 characters",
        email: "Required, valid email format",
        password: "Required, minimum 6 characters",
        phone: "Optional, valid phone number format",
        dateOfBirth: "Required, applicant must be 18+",
        employmentInfo:
          "Optional; if provided, requires employer, position, income and startDate",
        emergencyContact: "Optional; kept when a name is supplied",
      },
    },
    "Registration endpoint information"
  );
};
