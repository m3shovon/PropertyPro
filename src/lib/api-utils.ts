import { NextRequest, NextResponse } from "next/server";
import type { Db } from "mongodb";
import { auth } from "@/lib/auth";
import { ApiResponse, PaginationParams, UserRole } from "@/types";
import connectDB, { connectDBSafe } from "./mongodb";
import {
  resolveTenantIdentityContext,
  type TenantIdentityContext,
} from "./tenant-utils";
import {
  AccessProfile,
  hasAllPermissions,
  hasAnyPermission,
  matchesRequiredRoles,
} from "./role-utils";
import { resolveAccessProfile } from "./server-permissions";
import { getDatabaseRestoreMaintenanceState } from "./backups/operation-lock";
import { getSchemaVersionState, schemaUpgradeMessage } from "./schema-version";
import { synchronizeCachesAfterDatabaseRestore } from "./backups/post-restore";
// Import will be done dynamically to avoid circular dependencies

export { formatCurrency } from "@/lib/utils/formatting";
// Re-export connectDB for convenience
export { default as connectDB } from "./mongodb";

// ============================================================================
// RESPONSE HELPERS
// ============================================================================

export function createSuccessResponse<T>(
  data: T,
  message?: string,
  paginationOrStatus?: ApiResponse["pagination"] | number
): NextResponse<ApiResponse<T>> {
  const status =
    typeof paginationOrStatus === "number" ? paginationOrStatus : 200;
  const pagination =
    typeof paginationOrStatus === "number" ? undefined : paginationOrStatus;
  return NextResponse.json(
    {
      success: true,
      data,
      message,
      pagination,
    },
    { status },
  );
}

export function createErrorResponse(
  error: string,
  statusCode: number = 400,
  message?: string
): NextResponse<ApiResponse> {
  return NextResponse.json(
    {
      success: false,
      error,
      message,
    },
    { status: statusCode }
  );
}

// ============================================================================
// AUTHENTICATION HELPERS
// ============================================================================

// ============================================================================
// DATABASE HELPERS
// ============================================================================

export function withDatabase(
  handler: (request: NextRequest, context?: unknown) => Promise<NextResponse>
) {
  return async (request: NextRequest, context?: unknown) => {
    try {
      const connection = await connectDBSafe();
      if (!connection && process.env.NODE_ENV === "production") {
        return createErrorResponse("Database connection failed", 500);
      }
      return handler(request, context);
    } catch (error) {
      console.error("Database connection error:", error);
      if (process.env.NODE_ENV === "production") {
        return createErrorResponse("Database connection failed", 500);
      }
      // In development, continue without database
      console.warn(
        "⚠️ Continuing without database connection in development mode"
      );
      return handler(request, context);
    }
  };
}

// ============================================================================
// PAGINATION HELPERS
// ============================================================================

export function parsePaginationParams(
  searchParams: URLSearchParams
): PaginationParams {
  return {
    page: parseInt(searchParams.get("page") || "1"),
  limit: Math.min(parseInt(searchParams.get("limit") || "12"), 100),
    sortBy: searchParams.get("sortBy") || undefined,
    sortOrder: (searchParams.get("sortOrder") as "asc" | "desc") || "desc",
    search: searchParams.get("search") || undefined,
  };
}

export function createPaginationInfo(
  page: number,
  limit: number,
  total: number
) {
  const totalPages = Math.ceil(total / limit);

  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}

export async function paginateQuery(
  model: any,
  query: any = {},
  params: PaginationParams
) {
  const { page = 1, limit = 10, sortBy, sortOrder, search } = params;

  // Add search functionality
  // IMPORTANT: Don't overwrite $or if it already exists (e.g., from status filtering)
  if (search && model.schema.paths.name) {
    if (query.$or) {
      // If $or already exists, combine with $and to preserve both conditions
      query.$and = [
        { $or: query.$or }, // Keep existing $or (e.g., status filter)
        {
          $or: [
            { name: { $regex: search, $options: "i" } },
            { description: { $regex: search, $options: "i" } },
          ],
        },
      ];
      delete query.$or; // Remove the old $or since we're using $and now
    } else {
      // No existing $or, safe to add search $or
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
      ];
    }
  }

  // Calculate skip value
  const skip = (page - 1) * limit;

  // Build sort object
  const sort: any = {};
  if (sortBy) {
    sort[sortBy] = sortOrder === "asc" ? 1 : -1;
  } else {
    sort.createdAt = -1; // Default sort by creation date
  }

  // Execute queries
  const [data, total] = await Promise.all([
    model.find(query).sort(sort).skip(skip).limit(limit).lean(),
    model.countDocuments(query),
  ]);

  const pagination = createPaginationInfo(page, limit, total);

  return { data, pagination };
}

// ============================================================================
// ERROR HANDLING
// ============================================================================

function getExactErrorMessage(
  error: unknown,
  fallbackMessage: string = "Internal server error"
): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  if (typeof error === "string" && error.trim()) {
    return error;
  }

  if (error && typeof error === "object") {
    const possibleMessage = (error as { message?: unknown }).message;
    if (typeof possibleMessage === "string" && possibleMessage.trim()) {
      return possibleMessage;
    }
  }

  return fallbackMessage;
}

export function handleApiError(
  error: any,
  fallbackMessage: string = "Internal server error"
): NextResponse<ApiResponse> {
  console.error("API Error:", error);

  // A password rejected by the policy is the caller's mistake, not ours.
  // setUserPassword enforces it as a last line of defence behind the request
  // schemas, so without this the fallback below would report a 500 for what is
  // simply a too-short password.
  if (error?.name === "WeakPasswordError") {
    return createErrorResponse(error.message, 400);
  }

  // Mongoose validation error
  if (error.name === "ValidationError") {
    const errors = Object.values(error.errors).map((err: any) => err.message);
    return createErrorResponse(errors.join(", "), 400);
  }

  // Mongoose duplicate key error
  if (error.code === 11000) {
    // Handle different error formats from MongoDB
    let field = "record";
    if (error.keyPattern && typeof error.keyPattern === "object") {
      field = Object.keys(error.keyPattern)[0];
    } else if (error.keyValue && typeof error.keyValue === "object") {
      field = Object.keys(error.keyValue)[0];
    } else if (error.message && error.message.includes("dup key")) {
      // Extract field from error message if keyPattern is not available
      const match = error.message.match(/dup key: \{ (\w+):/);
      if (match) {
        field = match[1];
      }
    }
    return createErrorResponse(`${field} already exists`, 409);
  }

  // Optimistic concurrency conflict. Property/unit callers should refresh the
  // latest embedded-unit occupancy before retrying their edit.
  if (error.name === "VersionError") {
    return createErrorResponse(
      "The record changed while it was being updated. Refresh and retry.",
      409
    );
  }

  // Mongoose cast error
  if (error.name === "CastError") {
    return createErrorResponse("Invalid ID format", 400);
  }

  // Custom API error
  if (error.statusCode) {
    return createErrorResponse(
      getExactErrorMessage(error, fallbackMessage),
      error.statusCode
    );
  }

  // Default server error
  return createErrorResponse(getExactErrorMessage(error, fallbackMessage), 500);
}

// ============================================================================
// REQUEST VALIDATION
// ============================================================================

export async function parseRequestBody(request: NextRequest) {
  try {
    const body = await request.json();
    return { success: true, data: body };
  } catch (error) {
    return { success: false, error: "Invalid JSON body" };
  }
}

export function validateRequiredFields(data: any, fields: string[]) {
  const missing = fields.filter((field) => !data[field]);

  if (missing.length > 0) {
    throw new Error(`Missing required fields: ${missing.join(", ")}`);
  }
}

// ============================================================================
// AUTHENTICATION MIDDLEWARE
// ============================================================================

export interface AuthenticatedAccessUser extends AccessProfile {
  id: string;
  email: string;
  isActive: boolean;
  firstName?: string;
  lastName?: string;
  sessionId?: string;
}

export interface AccessRequirement {
  roles?: string[];
  permissions?: string[];
  requireAllPermissions?: boolean;
  match?: "all" | "any";
}

async function resolveAuthenticatedUser(): Promise<AuthenticatedAccessUser | null> {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  if (!session?.user?.id || !session?.user?.email) {
    throw new Error("Invalid session");
  }

  const originalRole = session.user.role || UserRole.TENANT;
  const accessProfile = await resolveAccessProfile(originalRole);

  return {
    ...accessProfile,
    id: session.user.id,
    email: session.user.email,
    isActive: session?.user?.isActive !== false,
    firstName: session.user.firstName,
    lastName: session.user.lastName,
    sessionId: session.sessionId,
  };
}

export function hasAccess(
  user: AccessProfile,
  requirement: AccessRequirement
): boolean {
  const requiredRoles = requirement.roles ?? [];
  const requiredPermissions = requirement.permissions ?? [];
  const requireAllPermissions = requirement.requireAllPermissions ?? false;
  const match = requirement.match ?? "all";

  const matchesRole = matchesRequiredRoles(user, requiredRoles);
  const matchesPermissions =
    requiredPermissions.length === 0
      ? true
      : requireAllPermissions
      ? hasAllPermissions(user.permissions, requiredPermissions)
      : hasAnyPermission(user.permissions, requiredPermissions);

  if (requiredRoles.length > 0 && requiredPermissions.length > 0 && match === "any") {
    return matchesRole || matchesPermissions;
  }

  return matchesRole && matchesPermissions;
}

export function withAccessAndDB(requirement: AccessRequirement) {
  return function (handler: any): any {
    return async (
      request: NextRequest,
      context?: any
    ): Promise<NextResponse> => {
      try {
        const connection = await connectDB();

        const database = connection.connection.db as unknown as Db | undefined;

        if (!request.nextUrl.pathname.startsWith("/api/backups/restore")) {
          const restoreState = await getDatabaseRestoreMaintenanceState(
            database,
          );
          if (restoreState.active) {
            return createErrorResponse(
              "Database maintenance is in progress. Try again after the restore finishes.",
              503,
            );
          }
          synchronizeCachesAfterDatabaseRestore(restoreState.completedToken);
        }

        // Refuse to serve an upgraded application against a database that has
        // not been migrated. Without this the app answers correct passwords
        // with "invalid credentials", which reads as a broken release rather
        // than an unfinished upgrade. `upgradeRequired` rather than
        // `!satisfied`: a database this release created itself has never been
        // stamped and has nothing to migrate, and telling a first-time
        // installer to run a migration is the same misleading failure in the
        // opposite direction.
        const schemaState = await getSchemaVersionState(database);
        if (schemaState.upgradeRequired) {
          return createErrorResponse(schemaUpgradeMessage(schemaState), 503);
        }

        const user = await resolveAuthenticatedUser();

        if (!user) {
          return createErrorResponse("Authentication required", 401);
        }

        if (!user.isActive) {
          return createErrorResponse("Account is deactivated", 403);
        }

        if (!hasAccess(user, requirement)) {
          return createErrorResponse("Insufficient permissions", 403);
        }

        let tenantIdentityContext: TenantIdentityContext | null = null;

        if (user.isTenant) {
          try {
            tenantIdentityContext = await resolveTenantIdentityContext(user.id);
          } catch (tenantError) {
            console.error("Failed to resolve tenant identity:", tenantError);
            return createErrorResponse("Unable to resolve tenant identity", 500);
          }

          if (!tenantIdentityContext) {
            return createErrorResponse("Invalid tenant identity", 500);
          }
        }

        const augmentedContext = {
          ...(context ?? {}),
          tenantProfile: tenantIdentityContext?.tenantProfile ?? null,
          tenantUserId: tenantIdentityContext?.tenantUserId ?? null,
          tenantIdentityIds: tenantIdentityContext?.tenantIdentityIds ?? [],
        };

        const result = await handler(user, request, augmentedContext);

        if (!result) {
          console.error("Handler returned null/undefined");
          return createErrorResponse(
            "Internal server error: no response from handler",
            500
          );
        }

        return result;
      } catch (error) {
        console.error("withAccessAndDB error:", error);
        return handleApiError(error);
      }
    };
  };
}

// Primary authentication middleware for Next.js 15 App Router
export function withRoleAndDB(roles: string | string[]) {
  return withAccessAndDB({
    roles: Array.isArray(roles) ? roles : [roles],
  });
}

export function withPermissionAndDB(
  permissions: string | string[],
  options: { requireAllPermissions?: boolean; roles?: string[] } = {}
) {
  return withAccessAndDB({
    roles: options.roles,
    permissions: Array.isArray(permissions) ? permissions : [permissions],
    requireAllPermissions: options.requireAllPermissions,
  });
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

export function sanitizeUser(user: any) {
  const { password, ...sanitized } = user;
  return sanitized;
}

export function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// export function formatCurrency(amount: number): string {
//   return new Intl.NumberFormat("en-US", {
//     style: "currency",
//     currency: "USD",
//   }).format(amount);
// }

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function isValidObjectId(id: string): boolean {
  if (!id) return false;

  // Use MongoDB's ObjectId validation for more robust checking
  try {
    const { ObjectId } = require("mongoose").Types;
    return ObjectId.isValid(id);
  } catch {
    // Fallback to regex if mongoose is not available
    return /^[0-9a-fA-F]{24}$/.test(id);
  }
}
