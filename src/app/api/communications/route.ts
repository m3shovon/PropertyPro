/**
 * PropertyPro - Communication History API
 *
 * Staff-facing read of the communication log: what the system emailed a tenant,
 * when, whether it landed, and — for a manual send — who sent it.
 *
 * The log is written by the notification dispatcher and by the manual invoice
 * email route. This endpoint only reads it; nothing here can create or alter a
 * record, because its value is that it reflects what actually happened.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  createPaginationInfo,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import CommunicationLog from "@/models/CommunicationLog";

const KINDS = [
  "rent_reminder",
  "overdue_notice",
  "lease_expiry",
  "invoice_delivery",
  "manual_invoice_email",
] as const;

export const GET = withPermissionAndDB("tenant_view")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    // Communication history is an operational record covering other people's
    // correspondence, so it stays staff-only even if a custom role hands a
    // tenant the read permission.
    if (user.isTenant) {
      return createErrorResponse("Forbidden", 403);
    }

    const { searchParams } = new URL(request.url);
    const tenantId = searchParams.get("tenantId");
    const invoiceId = searchParams.get("invoiceId");
    const leaseId = searchParams.get("leaseId");
    const kind = searchParams.get("kind");

    const filter: Record<string, unknown> = {};

    for (const [key, value] of [
      ["recipientUserId", tenantId],
      ["invoiceId", invoiceId],
      ["leaseId", leaseId],
    ] as const) {
      if (!value) continue;
      if (!Types.ObjectId.isValid(value)) {
        return createErrorResponse(`Invalid ${key}`, 400);
      }
      filter[key] = new Types.ObjectId(value);
    }

    // An unscoped read would return every message the install has ever sent,
    // which is a report, not a history panel. Require something to scope it.
    if (Object.keys(filter).length === 0) {
      return createErrorResponse(
        "Provide one of tenantId, invoiceId or leaseId",
        400,
      );
    }

    if (kind && (KINDS as readonly string[]).includes(kind)) {
      filter.kind = kind;
    }

    const page = Math.max(
      Number.parseInt(searchParams.get("page") || "1", 10) || 1,
      1,
    );
    const limit = Math.min(
      Number.parseInt(searchParams.get("limit") || "20", 10) || 20,
      100,
    );

    const [rows, total] = await Promise.all([
      CommunicationLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CommunicationLog.countDocuments(filter),
    ]);

    const communications = (rows as any[]).map((row) => ({
      id: String(row._id),
      kind: row.kind,
      channel: row.channel,
      status: row.status,
      attempts: row.attempts ?? 0,
      recipientEmail: row.recipientEmail,
      recipientRole: row.recipientRole ?? null,
      subject: row.subject ?? null,
      invoiceId: row.invoiceId ? String(row.invoiceId) : null,
      invoiceNumber: row.metadata?.invoiceNumber ?? null,
      leaseId: row.leaseId ? String(row.leaseId) : null,
      // An automated notice has no human author; a manual one does, and that
      // is the first thing anyone asks when a tenant queries an email.
      automatic: row.metadata?.automatic !== false,
      sentByEmail: row.metadata?.sentByEmail ?? null,
      slotIndex: row.slotIndex ?? null,
      sentAt: row.sentAt ?? null,
      error: row.error ?? null,
      createdAt: row.createdAt,
    }));

    return createSuccessResponse(
      { communications },
      undefined,
      createPaginationInfo(page, limit, total),
    );
  } catch (error) {
    console.error("GET /api/communications error:", error);
    return handleApiError(error);
  }
});
