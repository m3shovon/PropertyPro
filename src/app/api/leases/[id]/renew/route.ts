import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import Lease from "@/models/Lease";
import { LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  isValidObjectId,
  parseRequestBody,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { leaseRenewalSchema, validateSchema } from "@/lib/validations";
import { withOptionalTransaction } from "@/lib/optional-transaction";

function apiError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

export const POST = withPermissionAndDB(["lease_renewal", "lease_management"])(
  async (
    _user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;
      if (!isValidObjectId(id)) {
        return NextResponse.json(
          { success: false, error: "Invalid lease ID" },
          { status: 400 }
        );
      }
      const parsed = await parseRequestBody(request);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 }
        );
      }
      const validation = validateSchema(leaseRenewalSchema as any, parsed.data);
      if (!validation.success) {
        return NextResponse.json(
          { success: false, error: validation.errors.join(", ") },
          { status: 400 }
        );
      }
      const renewalData = validation.data as {
        newStartDate?: Date;
        newEndDate: Date;
        newTerms?: Record<string, any>;
        notes?: string;
      };

      let fallbackUsed = false;
      const result = await withOptionalTransaction(
        async (session) => {
          const oldLease = await Lease.findOne({
            _id: id,
            deletedAt: null,
          }).session(session ?? null);
          if (!oldLease) throw apiError("Lease not found", 404);
          if (
            oldLease.status !== LeaseStatus.ACTIVE &&
            oldLease.status !== LeaseStatus.EXPIRED
          ) {
            throw apiError("Only active or expired leases can be renewed", 409);
          }
          if (oldLease.renewedLeaseId) {
            throw apiError("This lease has already been renewed", 409);
          }

          const defaultStartDate = new Date(oldLease.endDate);
          defaultStartDate.setDate(defaultStartDate.getDate() + 1);
          const startDate = renewalData.newStartDate ?? defaultStartDate;
          const endDate = renewalData.newEndDate;
          if (startDate <= oldLease.endDate) {
            throw apiError(
              "Renewal must start after the existing lease ends",
              400
            );
          }
          if (endDate <= startDate) {
            throw apiError("New end date must be after the start date", 400);
          }

          const childId = new Types.ObjectId();
          const claimed = await Lease.updateOne(
            {
              _id: oldLease._id,
              status: { $in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRED] },
              renewedLeaseId: null,
            },
            { $set: { renewedLeaseId: childId } },
            { session }
          );
          if (claimed.matchedCount !== 1) {
            throw apiError(
              "Lease renewal changed concurrently; refresh and retry",
              409
            );
          }

          const existingTerms =
            typeof (oldLease.terms as any)?.toObject === "function"
              ? (oldLease.terms as any).toObject()
              : oldLease.terms;
          const newLease = new Lease({
            _id: childId,
            propertyId: oldLease.propertyId,
            unitId: oldLease.unitId,
            tenantId: oldLease.tenantId,
            startDate,
            endDate,
            status: LeaseStatus.DRAFT,
            terms: {
              ...existingTerms,
              ...(renewalData.newTerms ?? {}),
              paymentConfig: {
                ...(existingTerms?.paymentConfig ?? {}),
                ...(renewalData.newTerms?.paymentConfig ?? {}),
                lateFeeConfig: {
                  ...(existingTerms?.paymentConfig?.lateFeeConfig ?? {}),
                  ...(renewalData.newTerms?.paymentConfig?.lateFeeConfig ?? {}),
                },
              },
            },
            parentLeaseId: oldLease._id,
            paymentStatus: "pending",
            documents: [],
            renewalOptions: { available: true },
            notes:
              renewalData.notes || `Renewed from lease ${oldLease._id}`,
          });
          try {
            await newLease.save({ session });
          } catch (error) {
            if (!session) {
              await Lease.updateOne(
                { _id: oldLease._id, renewedLeaseId: childId },
                { $unset: { renewedLeaseId: 1 } }
              );
            }
            throw error;
          }
          oldLease.renewedLeaseId = childId;
          return { oldLease, newLease };
        },
        { onFallback: () => (fallbackUsed = true) }
      );

      return NextResponse.json({
        success: true,
        message: "Lease renewed successfully",
        data: { ...result, fallbackUsed },
      });
    } catch (error: any) {
      return NextResponse.json(
        { success: false, error: error.message || "Failed to renew lease" },
        { status: error.statusCode || (error.code === 11000 ? 409 : 500) }
      );
    }
  }
);
