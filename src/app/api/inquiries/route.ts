/**
 * PropertyPro - Contact Inquiries API
 * Staff-side listing for messages submitted through the public contact form.
 */

import { NextRequest } from "next/server";
import { ContactInquiry } from "@/models";
import { InquiryStatus, InquiryTopic } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parsePaginationParams,
  createPaginationInfo,
  withAccessAndDB,
} from "@/lib/api-utils";
import { paginationSchema, validateSchema } from "@/lib/validations";
import { INQUIRY_ACCESS } from "@/lib/services/contact-inquiry.service";

export const dynamic = "force-dynamic";

// ============================================================================
// GET /api/inquiries - List inquiries with pagination, filters and stats
// ============================================================================

export const GET = withAccessAndDB(INQUIRY_ACCESS)(async (
  _user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { searchParams } = new URL(request.url);
    const paginationParams = parsePaginationParams(searchParams);

    const validation = validateSchema(paginationSchema, paginationParams);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

    const status = searchParams.get("status");
    const topic = searchParams.get("topic");
    const from = searchParams.get("from");
    const to = searchParams.get("to");

    const query: Record<string, unknown> = {};

    if (status && status !== "all") {
      if (!Object.values(InquiryStatus).includes(status as InquiryStatus)) {
        return createErrorResponse("Invalid status filter", 400);
      }
      query.status = status;
    }

    if (topic && topic !== "all") {
      if (!Object.values(InquiryTopic).includes(topic as InquiryTopic)) {
        return createErrorResponse("Invalid topic filter", 400);
      }
      query.topic = topic;
    }

    if (from || to) {
      const createdAt: Record<string, Date> = {};
      if (from) createdAt.$gte = new Date(from);
      if (to) {
        // The picker hands back a day, not an instant — include all of it.
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        createdAt.$lte = end;
      }
      query.createdAt = createdAt;
    }

    if (paginationParams.search) {
      const term = paginationParams.search;
      query.$or = [
        { firstName: { $regex: term, $options: "i" } },
        { lastName: { $regex: term, $options: "i" } },
        { email: { $regex: term, $options: "i" } },
        { message: { $regex: term, $options: "i" } },
        { referenceNumber: { $regex: term, $options: "i" } },
      ];
    }

    const { page = 1, limit = 12, sortBy, sortOrder } = paginationParams;
    const skip = (page - 1) * limit;

    const sort: Record<string, 1 | -1> = {};
    if (sortBy) {
      sort[sortBy] = sortOrder === "asc" ? 1 : -1;
    } else {
      sort.createdAt = -1;
    }

    // Stats describe the whole mailbox, not the filtered page — they are the
    // "what still needs me" summary above the table.
    const [inquiries, total, statusCounts] = await Promise.all([
      ContactInquiry.find(query)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .populate("assignedTo", "firstName lastName email avatar")
        .populate("replies.userId", "firstName lastName email avatar")
        .lean(),
      ContactInquiry.countDocuments(query),
      ContactInquiry.aggregate([
        { $match: { deletedAt: null } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const byStatus = statusCounts.reduce(
      (acc: Record<string, number>, row: { _id: string; count: number }) => {
        acc[row._id] = row.count;
        return acc;
      },
      {},
    );

    const stats = {
      total: Object.values(byStatus).reduce(
        (sum: number, count) => sum + (count as number),
        0,
      ),
      new: byStatus[InquiryStatus.NEW] ?? 0,
      inProgress: byStatus[InquiryStatus.IN_PROGRESS] ?? 0,
      replied: byStatus[InquiryStatus.REPLIED] ?? 0,
      closed: byStatus[InquiryStatus.CLOSED] ?? 0,
      spam: byStatus[InquiryStatus.SPAM] ?? 0,
    };

    const data = inquiries.map((inquiry: any) => ({
      ...inquiry,
      id: inquiry._id.toString(),
      assignedUser: inquiry.assignedTo || null,
    }));

    return createSuccessResponse(
      { inquiries: data, stats },
      "Inquiries fetched successfully",
      createPaginationInfo(page, limit, total),
    );
  } catch (error) {
    return handleApiError(error);
  }
});
