/**
 * PropertyPro - Application Reject API Route
 * Reject an application
 */

export const dynamic = "force-dynamic";

import { NextRequest, after } from "next/server";
import { Application, Lease, User } from "@/models";
import { UserRole, ApplicationStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import { getLeaseDerivedStatusViolation } from "@/lib/tenants/status-guard";
import { notifyApplicantOfDecision } from "@/lib/services/rental-application.service";

// ============================================================================
// POST /api/applications/[id]/reject - Reject an application
// ============================================================================

export const POST = withPermissionAndDB([
  "application_processing",
  "screening_management",
])(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid application ID", 400);
      }

      const { success, data: body } = await parseRequestBody(request);
      const notes = success ? body?.notes : undefined;

      let application: any;
      await withOptionalTransaction(async (session) => {
        application = await Application.findById(id).session(session ?? null);
        if (!application) throw Object.assign(new Error("Application not found"), { statusCode: 404 });

        const validStatuses = [
          ApplicationStatus.SUBMITTED,
          ApplicationStatus.UNDER_REVIEW,
        ];
        if (!validStatuses.includes(application.status)) {
          throw Object.assign(
            new Error("Application cannot be rejected in its current status"),
            { statusCode: 400 }
          );
        }

        const applicant = await User.findById(application.applicantId).session(
          session ?? null
        );
        if (!applicant) {
          throw Object.assign(new Error("Applicant not found"), { statusCode: 404 });
        }
        // Only guard the residency change when it will actually happen: an
        // existing tenant (status "active") applying elsewhere keeps their
        // residency untouched by a rejection, so their active lease must not
        // block rejecting the application itself.
        if (["application_submitted", "under_review", "approved"].includes(applicant.tenantStatus || "")) {
          const hasActiveLease = Boolean(
            await Lease.exists({
              tenantId: applicant._id,
              status: "active",
              deletedAt: null,
            }).session(session ?? null)
          );
          const violation = getLeaseDerivedStatusViolation(
            "terminated",
            hasActiveLease
          );
          if (violation) {
            throw Object.assign(new Error(violation), { statusCode: 409 });
          }
          applicant.$session(session ?? null);
          await applicant.rejectApplication(user.id, "Application rejected", notes);
        }

        application.$session(session ?? null);
        await application.reject(user.id, notes);
      });

      // Same reasoning as the approve route: sent after the response flushes,
      // and without `notes`, which is internal reviewer wording.
      const decided = application;
      after(() => notifyApplicantOfDecision(decided, "declined"));

      await application.populate([
        { path: "propertyId", select: "name address" },
        { path: "applicantId", select: "firstName lastName email" },
      ]);

      return createSuccessResponse(
        { application },
        "Application rejected successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
