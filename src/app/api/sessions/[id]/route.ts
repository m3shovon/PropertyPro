/**
 * PropertyPro - Individual Session API Route
 * Get details for and terminate a single tracked session
 */

import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import UserSession from "@/models/UserSession";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { auditService } from "@/lib/audit-service";
import { AuditCategory, AuditAction, AuditSeverity } from "@/models/AuditLog";

type PopulatedSessionUser = {
  _id: mongoose.Types.ObjectId;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
};

// ============================================================================
// GET /api/sessions/[id] - Get session details
// ============================================================================

export const GET = withPermissionAndDB("user_view")(
  async (
    user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid session ID", 400);
      }

      const session = await UserSession.findById(id)
        .populate("userId", "firstName lastName email role")
        .lean();

      if (!session) {
        return createErrorResponse("Session not found", 404);
      }

      const sessionUser = session.userId as unknown as PopulatedSessionUser;
      const isOwnSession = sessionUser?._id?.toString() === user.id;
      if (!user.isAdmin && !user.isManager && !isOwnSession) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      // The list route hides admin sessions from managers; this detail route
      // must hold the same line, or a manager who learned a session id could
      // read an administrator's IP, device and email anyway.
      if (user.isManager && !user.isAdmin && !isOwnSession) {
        const targetAccess = await resolveAccessProfile(sessionUser?.role);
        if (targetAccess.isAdmin) {
          return createErrorResponse("Insufficient permissions", 403);
        }
      }

      return createSuccessResponse({
        session: {
          id: session._id.toString(),
          userId: sessionUser?._id?.toString() ?? "",
          userName:
            [sessionUser?.firstName, sessionUser?.lastName]
              .filter(Boolean)
              .join(" ") || sessionUser?.email ||
            "Unknown user",
          userEmail: sessionUser?.email ?? "",
          userRole: sessionUser?.role ?? UserRole.TENANT,
          deviceType: session.deviceType,
          browser: session.browser,
          os: session.os,
          ipAddress: session.ipAddress ?? "Unknown",
          lastActivity: session.updatedAt,
          createdAt: session.createdAt,
          // A revoked session no longer exists, so anything returned is live.
          isRevoked: false,
        },
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/sessions/[id] - Terminate a session
// ============================================================================

export const DELETE = withPermissionAndDB("user_view")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid session ID", 400);
      }

      const session = await UserSession.findById(id);

      if (!session) {
        return createErrorResponse("Session not found", 404);
      }

      // Admins can terminate any session; other users only their own
      const isOwnSession = session.userId.toString() === user.id;
      if (!user.isAdmin && !isOwnSession) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      // Deleting the row ends the session: Better Auth resolves the token
      // against this collection on every request, so the next one is rejected.
      await session.deleteOne();

      await auditService.logEvent(
        {
          category: AuditCategory.SECURITY,
          action: AuditAction.LOGOUT,
          severity: AuditSeverity.MEDIUM,
          description: isOwnSession
            ? "User terminated their own session"
            : "Session terminated by administrator",
          resourceType: "user",
          resourceId: session.userId.toString(),
          details: {
            sessionId: id,
            deviceType: session.deviceType,
            browser: session.browser,
            ipAddress: session.ipAddress,
          },
          tags: ["security", "session_termination"],
        },
        auditService.extractContextFromRequest(request, user)
      );

      return createSuccessResponse(
        {
          sessionId: id,
          // Revocation deletes the row, so nothing ever writes revokedAt —
          // the moment of deletion IS the termination time.
          terminatedAt: new Date(),
          terminatedBy: user.email,
        },
        "Session terminated successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
