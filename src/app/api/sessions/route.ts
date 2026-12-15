/**
 * PropertyPro - Sessions API Route
 * List tracked login sessions and bulk-terminate them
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
  parsePaginationParams,
  isValidObjectId,
} from "@/lib/api-utils";
import User from "@/models/User";
import UserSession from "@/models/UserSession";
import { auditService } from "@/lib/audit-service";
import { AuditCategory, AuditAction, AuditSeverity } from "@/models/AuditLog";

// One boundary, not a 5min/30min pair: Better Auth rewrites a session row at
// most once per updateAge (24h, see better-auth.ts) and getSession never
// touches it in between, so `updatedAt` moves in day-sized steps. Minute-scale
// thresholds against that clock reported every real session as idle. "Active"
// here honestly means "seen within the last day".
const ACTIVE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

type PopulatedSessionUser = {
  _id: mongoose.Types.ObjectId;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
  avatar?: string;
};

// ============================================================================
// GET /api/sessions - Get active sessions
// ============================================================================

export const GET = withPermissionAndDB("user_view")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const paginationParams = parsePaginationParams(searchParams);
      const page = paginationParams.page ?? 1;
      const limit = paginationParams.limit ?? 12;
      const userId = searchParams.get("userId");
      const deviceType = searchParams.get("deviceType");
      const status = searchParams.get("status"); // active, idle, all

      // Better Auth deletes a session row when it is revoked rather than
      // flagging it, so "not revoked" is simply "still present"; only expiry
      // needs filtering.
      const now = Date.now();
      const query: Record<string, unknown> = {
        expiresAt: { $gt: new Date(now) },
      };

      if (userId) {
        if (!isValidObjectId(userId)) {
          return createErrorResponse("Invalid user ID", 400);
        }
        query.userId = new mongoose.Types.ObjectId(userId);
      }

      if (deviceType) {
        query.deviceType = deviceType;
      }

      if (status === "active") {
        query.updatedAt = { $gte: new Date(now - ACTIVE_THRESHOLD_MS) };
      } else if (status === "idle") {
        query.updatedAt = { $lt: new Date(now - ACTIVE_THRESHOLD_MS) };
      }

      // Property managers cannot see admin sessions
      if (user.isManager && !user.isAdmin) {
        const adminIds = await User.find({ role: UserRole.ADMIN })
          .select("_id")
          .lean();
        query.userId = userId
          ? query.userId
          : { $nin: adminIds.map((a) => a._id) };
        if (userId && adminIds.some((a) => a._id.toString() === userId)) {
          return createErrorResponse("Insufficient permissions", 403);
        }
      }

      const skip = (page - 1) * limit;

      const [sessions, totalCount, activeCount, idleCount] = await Promise.all(
        [
          UserSession.find(query)
            .sort({ updatedAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate("userId", "firstName lastName email role avatar")
            .lean(),
          UserSession.countDocuments(query),
          UserSession.countDocuments({
            ...query,
            updatedAt: { $gte: new Date(now - ACTIVE_THRESHOLD_MS) },
          }),
          UserSession.countDocuments({
            ...query,
            updatedAt: { $lt: new Date(now - ACTIVE_THRESHOLD_MS) },
          }),
        ]
      );

      // `sessionId` is the session row's id, not its token — the shim exposes
      // the id deliberately so the raw session token never travels in a
      // response. Compare against _id; comparing it to sessionToken silently
      // matched nothing and left every row unflagged.
      const currentSessionId = user.sessionId;

      const mapped = sessions.map((session) => {
        const sessionUser = session.userId as unknown as PopulatedSessionUser;
        return {
          id: session._id.toString(),
          userId: sessionUser?._id?.toString() ?? "",
          userName:
            [sessionUser?.firstName, sessionUser?.lastName]
              .filter(Boolean)
              .join(" ") || sessionUser?.email ||
            "Unknown user",
          userEmail: sessionUser?.email ?? "",
          userRole: sessionUser?.role ?? UserRole.TENANT,
          userAvatar: sessionUser?.avatar,
          deviceType: session.deviceType,
          browser: session.browser,
          os: session.os,
          ipAddress: session.ipAddress ?? "Unknown",
          lastActivity: session.updatedAt,
          createdAt: session.createdAt,
          isCurrentSession:
            !!currentSessionId && session._id.toString() === currentSessionId,
        };
      });

      return createSuccessResponse({
        sessions: mapped,
        pagination: {
          page,
          limit,
          total: totalCount,
          pages: Math.ceil(totalCount / limit),
        },
        summary: {
          totalSessions: totalCount,
          activeSessions: activeCount,
          idleSessions: idleCount,
        },
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/sessions - Bulk terminate sessions
// ============================================================================

export const DELETE = withPermissionAndDB("user_view")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      const { searchParams } = new URL(request.url);
      const sessionIds =
        searchParams.get("ids")?.split(",").filter(Boolean) || [];
      const userId = searchParams.get("userId"); // Terminate all sessions for a user

      if (sessionIds.length === 0 && !userId) {
        return createErrorResponse("Session IDs or user ID required", 400);
      }

      const revokeQuery: Record<string, unknown> = {};

      if (userId) {
        if (!isValidObjectId(userId)) {
          return createErrorResponse("Invalid user ID", 400);
        }
        revokeQuery.userId = new mongoose.Types.ObjectId(userId);
      } else {
        const invalidId = sessionIds.find((id) => !isValidObjectId(id));
        if (invalidId) {
          return createErrorResponse(`Invalid session ID: ${invalidId}`, 400);
        }
        revokeQuery._id = {
          $in: sessionIds.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      // Deleting the row is what actually ends the session: Better Auth looks
      // the token up on every request, so a missing row means the next request
      // is rejected. The old flag-and-keep approach left the JWT valid.
      const result = await UserSession.deleteMany(revokeQuery);

      const terminatedCount = result.deletedCount;

      await auditService.logEvent(
        {
          category: AuditCategory.SECURITY,
          action: AuditAction.LOGOUT,
          severity: AuditSeverity.MEDIUM,
          description: userId
            ? `Terminated all sessions (${terminatedCount}) for user ${userId}`
            : `Terminated ${terminatedCount} session(s)`,
          resourceType: userId ? "user" : undefined,
          resourceId: userId || undefined,
          details: { terminatedCount, sessionIds, userId },
          tags: ["security", "session_termination"],
        },
        auditService.extractContextFromRequest(request, user)
      );

      return createSuccessResponse(
        {
          terminatedCount,
          terminatedAt: new Date(),
          terminatedBy: user.email,
        },
        `Successfully terminated ${terminatedCount} session(s)`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
