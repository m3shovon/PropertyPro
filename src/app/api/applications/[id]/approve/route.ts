/**
 * PropertyPro - Application Approve API Route
 * Approve an application
 */

export const dynamic = "force-dynamic";

import { NextRequest, after } from "next/server";
import { Application, User } from "@/models";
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
import {
  createDraftLeaseFromApplication,
  notifyApplicantOfDecision,
} from "@/lib/services/rental-application.service";

// ============================================================================
// POST /api/applications/[id]/approve - Approve an application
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
      let draftLease: any = null;
      let leaseWarning: string | null = null;

      await withOptionalTransaction(async (session) => {
        application = await Application.findById(id).session(session ?? null);
        if (!application) throw Object.assign(new Error("Application not found"), { statusCode: 404 });

        const validStatuses = [
          ApplicationStatus.SUBMITTED,
          ApplicationStatus.UNDER_REVIEW,
        ];
        if (!validStatuses.includes(application.status)) {
          throw Object.assign(
            new Error("Application cannot be approved in its current status"),
            { statusCode: 400 }
          );
        }

        const applicant = await User.findById(application.applicantId).session(
          session ?? null
        );
        if (!applicant) {
          throw Object.assign(new Error("Applicant not found"), { statusCode: 404 });
        }
        if (["application_submitted", "under_review"].includes(applicant.tenantStatus || "")) {
          applicant.$session(session ?? null);
          await applicant.approveApplication(user.id, "Application approved", notes);
        }

        application.$session(session ?? null);
        await application.approve(user.id, notes);

        // An application that came through the public checkout carries the unit
        // and the terms the applicant asked for, so the lease it implies can be
        // drafted here rather than re-keyed by hand. Never fatal: the approval
        // is the reviewer's decision and has already been made, so a unit taken
        // in the meantime comes back as a warning beside a successful approval.
        const outcome = await createDraftLeaseFromApplication(
          application,
          session
        );
        draftLease = outcome.lease;
        leaseWarning = outcome.warning;
      });

      // The applicant has been waiting on this since they submitted. Sent after
      // the response is flushed — the decision is already committed and holding
      // the reviewer behind an SMTP handshake buys nothing.
      //
      // `notes` is deliberately not forwarded: reviewNotes is an internal field
      // and the dashboard fills it with "Application approved by <staff name>",
      // which reads as nonsense quoted back to the applicant.
      const decided = application;
      const drafted = Boolean(draftLease);
      after(() =>
        notifyApplicantOfDecision(decided, "approved", { leaseDrafted: drafted })
      );

      await application.populate([
        { path: "propertyId", select: "name address" },
        { path: "applicantId", select: "firstName lastName email" },
      ]);

      return createSuccessResponse(
        { application, lease: draftLease, leaseWarning },
        leaseWarning
          ? `Application approved — ${leaseWarning}`
          : draftLease
            ? "Application approved and a draft lease was created"
            : "Application approved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
