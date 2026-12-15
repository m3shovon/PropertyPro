/**
 * PropertyPro - Emergency Escalation API Route
 * Handle escalation of emergency maintenance requests
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { MaintenanceRequest, User } from "@/models";
import {
  appendMaintenanceNote,
  checkTransition,
  noteAuthorName,
} from "@/lib/maintenance/status-transitions";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  isValidObjectId,
  withPermissionAndDB,
  parseRequestBody,
} from "@/lib/api-utils";
import { hasAnyPermission } from "@/lib/role-utils";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { z } from "zod";

// ============================================================================
// POST /api/maintenance/emergency/escalate - Escalate emergency request
// ============================================================================

const escalationSchema = z.object({
  requestId: z.string().min(1, "Request ID is required"),
  escalationReason: z.string().optional(),
  escalateTo: z.string().optional(), // Specific user to escalate to
  urgencyLevel: z.enum(["high", "critical"]).default("high"),
  notes: z.string().optional(),
});

const EMERGENCY_STAFF_PERMISSIONS = [
  "maintenance_management",
  "maintenance_assign",
  "work_orders",
];

function canReceiveEmergencyAssignment(profile: {
  isCompanyStaff: boolean;
  permissions: string[];
}) {
  return (
    profile.isCompanyStaff &&
    hasAnyPermission(profile.permissions, EMERGENCY_STAFF_PERMISSIONS)
  );
}

export const POST = withPermissionAndDB("maintenance_management")(async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const { success, data: body, error } = await parseRequestBody(request);
    if (!success) {
      return createErrorResponse(error!, 400);
    }

    // Validate request body
    const validation = escalationSchema.safeParse(body);
    if (!validation.success) {
      return createErrorResponse(
        validation.error.errors.map((e) => e.message).join(", "),
        400
      );
    }

    const { requestId, escalationReason, escalateTo, urgencyLevel, notes } =
      validation.data;

    // Find the emergency request
    const emergencyRequest = await MaintenanceRequest.findById(requestId);
    if (!emergencyRequest) {
      return createErrorResponse("Emergency request not found", 404);
    }

    // Verify it's an emergency request
    if (emergencyRequest.priority !== "emergency") {
      return createErrorResponse("Request is not an emergency", 400);
    }

    let escalationTarget;
    if (escalateTo) {
      escalationTarget = await User.findById(escalateTo);
      if (!escalationTarget || !escalationTarget.isActive) {
        return createErrorResponse("Escalation target user not found", 404);
      }

      const targetAccessProfile = await resolveAccessProfile(escalationTarget.role);
      if (!canReceiveEmergencyAssignment(targetAccessProfile)) {
        return createErrorResponse(
          "Escalation target must be active maintenance staff",
          400
        );
      }
    } else {
      const staffCandidates = await User.find({ isActive: true })
        .select("_id role firstName lastName email createdAt")
        .sort({ createdAt: 1 });

      for (const candidate of staffCandidates) {
        const candidateAccessProfile = await resolveAccessProfile(candidate.role);
        if (!canReceiveEmergencyAssignment(candidateAccessProfile)) {
          continue;
        }

        if (!candidateAccessProfile.isAdmin) {
          escalationTarget = candidate;
          break;
        }

        escalationTarget ??= candidate;
      }
    }

    if (!escalationTarget) {
      return createErrorResponse("No available escalation target found", 404);
    }

    // Escalating re-assigns the request, so it is subject to the same rule as
    // any other assignment: a completed or cancelled request is closed.
    const transition = checkTransition("assign", emergencyRequest.status);
    if (!transition.allowed) {
      return createErrorResponse(transition.reason!, 409);
    }

    // Check current escalation level and increment
    const currentEscalationLevel = emergencyRequest.escalationLevel || 0;
    const newEscalationLevel = Math.min(currentEscalationLevel + 1, 3); // Max level 3

    if (currentEscalationLevel >= 3) {
      return createErrorResponse(
        "Request is already at the highest escalation level",
        409
      );
    }

    // Prepare escalation log entry
    const escalationLogEntry = {
      escalatedBy: new Types.ObjectId(user.id),
      escalatedTo: escalationTarget._id,
      reason: escalationReason || `Escalated to level ${newEscalationLevel}`,
      urgencyLevel,
      notes,
      timestamp: new Date(),
      level: newEscalationLevel,
    };

    emergencyRequest.assignedTo = escalationTarget._id;
    emergencyRequest.status = transition.nextStatus!;
    emergencyRequest.escalationLevel = newEscalationLevel;
    emergencyRequest.escalationLogs = [
      ...(emergencyRequest.escalationLogs ?? []),
      escalationLogEntry,
    ];

    // Add notes if provided. `notes` is a String on the schema, so the previous
    // `$push` made MongoDB reject the whole update ("the field 'notes' must be
    // an array") — every escalation that carried a reason or a note failed.
    if (notes || escalationReason) {
      const escalationNote = `ESCALATED to Level ${newEscalationLevel}${
        escalationReason ? `: ${escalationReason}` : ""
      }${notes ? ` — ${notes}` : ""}`;

      emergencyRequest.notes = appendMaintenanceNote(
        emergencyRequest.notes,
        escalationNote,
        { authorName: noteAuthorName(user), label: "Escalation" }
      );
    }

    await emergencyRequest.save();

    // Create escalation log entry (this could be a separate collection in a real app)
    const escalationLog = {
      requestId: emergencyRequest._id,
      escalatedBy: user.id,
      escalatedTo: escalationTarget._id,
      reason: escalationReason,
      urgencyLevel,
      notes,
      timestamp: new Date(),
    };

    // Populate the updated request for response.
    // `tenantId` refs User directly — there is no nested `userId` beneath it,
    // and asking for one made Mongoose throw strictPopulate, turning every
    // successful escalation into a 500 after the write had already landed.
    const populatedRequest = await MaintenanceRequest.findById(
      emergencyRequest._id
    )
      .populate("propertyId", "name address")
      .populate("tenantId", "firstName lastName email phone")
      .populate("assignedTo", "firstName lastName email");

    // TODO: Send escalation notifications
    // - Email to escalation target
    // - SMS if critical
    // - Push notification
    // - Update dashboard alerts

    return createSuccessResponse(
      {
        request: populatedRequest,
        escalation: escalationLog,
      },
      "Emergency request escalated successfully"
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// GET /api/maintenance/emergency/escalate - Get escalation history
// ============================================================================

export const GET = withPermissionAndDB("maintenance_management")(async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const { searchParams } = new URL(request.url);
    const requestId = searchParams.get("requestId");
    const limitParam = parseInt(searchParams.get("limit") || "12");
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 100)
      : 12;

    // The filter was `requestId`, which is not a field on this collection —
    // asking for one request's history returned every request's instead.
    const query: Record<string, unknown> = {};
    if (requestId) {
      if (!isValidObjectId(requestId)) {
        return createErrorResponse("Invalid request ID", 400);
      }
      query._id = requestId;
    }

    // Escalations are recorded on the request itself now, so this reads the
    // log instead of regex-scraping the free-text notes for a "ESCALATED: "
    // prefix that the escalate handler never actually wrote.
    const escalatedRequests = await MaintenanceRequest.find({
      priority: "emergency",
      escalationLogs: { $exists: true, $ne: [] },
      deletedAt: null,
      ...query,
    })
      .populate("propertyId", "name address")
      .populate("tenantId", "firstName lastName email")
      .populate("assignedTo", "firstName lastName email")
      .sort({ updatedAt: -1 })
      .limit(limit);

    const escalations = escalatedRequests.flatMap((request) => {
      const base = {
        requestId: request._id,
        request: {
          title: request.title,
          status: request.status,
          createdAt: request.createdAt,
          property: request.propertyId,
          tenant: request.tenantId,
          assignedTo: request.assignedTo,
        },
      };

      // One entry per escalation, not one per request — a request escalated
      // three times has three distinct events to show.
      return (request.escalationLogs ?? []).map((entry) => ({
        ...base,
        level: entry.level,
        urgencyLevel: entry.urgencyLevel,
        escalatedBy: entry.escalatedBy,
        escalatedTo: entry.escalatedTo,
        escalationReason: entry.reason || "Unknown",
        notes: entry.notes,
        timestamp: entry.timestamp ?? request.updatedAt,
      }));
    });

    escalations.sort(
      (a, b) =>
        new Date(b.timestamp as any).getTime() -
        new Date(a.timestamp as any).getTime()
    );

    return createSuccessResponse(
      escalations,
      "Escalation history retrieved successfully"
    );
  } catch (error) {
    return handleApiError(error);
  }
});
