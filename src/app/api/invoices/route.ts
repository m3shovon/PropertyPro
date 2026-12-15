/**
 * PropertyPro - Invoice API Routes
 * RESTful API endpoints for invoice management
 */

import { NextRequest } from "next/server";
import { Invoice, Lease, Payment, User, Property } from "@/models";
import { InvoiceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  buildEffectiveOverdueInvoiceFilter,
  computeEffectiveInvoiceStatus,
  getInvoiceUnitNumber,
} from "@/lib/invoice/invoice-shared";
import { Types } from "mongoose";
import {
  formatInvoiceUpdateValidationError,
  invoiceCreateSchema,
} from "@/lib/invoice/invoice-update-validation";

// ============================================================================
// GET /api/invoices - List invoices with filtering
// ============================================================================
export const GET = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { searchParams } = new URL(request.url);
    const requestedTenantId = searchParams.get("tenantId");
    const propertyId = searchParams.get("propertyId");
    const leaseId = searchParams.get("leaseId");
    const status = searchParams.get("status");
    const page = parseInt(searchParams.get("page") || "1");
    // Same ceiling as parsePaginationParams — callers needing more than one
    // page must paginate (see fetchAllPages).
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100);
    const sortBy = searchParams.get("sortBy") || "dueDate";
    const sortOrder = searchParams.get("sortOrder") || "desc";
    const search = (searchParams.get("search") || "").trim();
    const now = new Date();

    // Build filter query
    const filter: any = {};

    if (user.isTenant) {
      if (requestedTenantId && requestedTenantId !== user.id) {
        return createErrorResponse("You can only view your own invoices", 403);
      }
      filter.tenantId = new Types.ObjectId(user.id);
    } else if (requestedTenantId) {
      filter.tenantId = new Types.ObjectId(requestedTenantId);
    }

    if (propertyId) filter.propertyId = new Types.ObjectId(propertyId);
    if (leaseId) filter.leaseId = new Types.ObjectId(leaseId);
    if (status && status !== "all") {
      if (status === InvoiceStatus.OVERDUE) {
        Object.assign(filter, buildEffectiveOverdueInvoiceFilter(now));
      } else {
        filter.status = status;
      }
    } else if (!status) {
      // Exclude fully paid invoices by default so only actionable items appear.
      // Ledger-style consumers pass status=all to get the full history.
      filter.balanceRemaining = { $gt: 0 };
    }

    // Due-date window (used by the overdue page's severity buckets)
    const dueBefore = searchParams.get("dueBefore");
    const dueAfter = searchParams.get("dueAfter");
    if (dueBefore || dueAfter) {
      const dueRange: any =
        filter.dueDate && typeof filter.dueDate === "object"
          ? { ...filter.dueDate }
          : {};
      if (dueAfter) dueRange.$gte = new Date(dueAfter);
      if (dueBefore) dueRange.$lt = new Date(dueBefore);
      filter.dueDate = dueRange;
    }

    // Calculate pagination
    const skip = (page - 1) * limit;

    // Aggregation path: needed when searching across joined fields, or when
    // sorting by a joined field (tenant name).
    let invoices: any[] = [];
    let total = 0;
    const joinedSortFields = ["tenantId.lastName", "tenantId.firstName"];
    const needsAggregation =
      Boolean(search) || joinedSortFields.includes(sortBy);

    if (needsAggregation) {
      const matchStage: any = { ...filter };
      matchStage.$or = [{ deletedAt: null }, { deletedAt: { $exists: false } }];

      const pipeline: any[] = [
        { $match: matchStage },
        {
          $lookup: {
            from: "users",
            localField: "tenantId",
            foreignField: "_id",
            as: "tenantId",
          },
        },
        { $unwind: { path: "$tenantId", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "propertyId",
          },
        },
        {
          $unwind: { path: "$propertyId", preserveNullAndEmptyArrays: true },
        },
      ];

      if (search) {
        pipeline.push({
          $match: {
            $or: [
              { invoiceNumber: { $regex: search, $options: "i" } },
              { "tenantId.firstName": { $regex: search, $options: "i" } },
              { "tenantId.lastName": { $regex: search, $options: "i" } },
              { "tenantId.email": { $regex: search, $options: "i" } },
              { "propertyId.name": { $regex: search, $options: "i" } },
              { "metadata.unitNumber": { $regex: search, $options: "i" } },
              {
                $expr: {
                  $anyElementTrue: {
                    $map: {
                      input: { $ifNull: ["$propertyId.units", []] },
                      as: "unit",
                      in: {
                        $and: [
                          { $eq: ["$$unit._id", "$unitId"] },
                          {
                            $regexMatch: {
                              input: { $ifNull: ["$$unit.unitNumber", ""] },
                              regex: search,
                              options: "i",
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              },
              { notes: { $regex: search, $options: "i" } },
            ],
          },
        });
      }

      pipeline.push(
        { $sort: { [sortBy]: sortOrder === "desc" ? -1 : 1 } },
        {
          $facet: {
            data: [{ $skip: skip }, { $limit: limit }],
            metadata: [{ $count: "total" }],
          },
        },
        { $unwind: { path: "$metadata", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            invoices: "$data",
            total: { $ifNull: ["$metadata.total", 0] },
          },
        },
      );

      const aggResult = await Invoice.aggregate(pipeline);
      invoices = aggResult[0]?.invoices || [];
      total = aggResult[0]?.total || 0;
    } else {
      const [docs, count] = await Promise.all([
        Invoice.find(filter)
          .populate({
            path: "leaseId",
            select: "startDate endDate propertyId",
            populate: {
              path: "propertyId",
              select: "name address",
            },
          })
          .sort({ [sortBy]: sortOrder === "desc" ? -1 : 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Invoice.countDocuments(filter),
      ]);

      const tenantIds = Array.from(
        new Set(
          docs
            .map((doc: any) => doc.tenantId?.toString())
            .filter(Boolean) as string[],
        ),
      );
      const propertyIds = Array.from(
        new Set(
          docs
            .map((doc: any) => doc.propertyId?.toString())
            .filter(Boolean) as string[],
        ),
      );

      const [tenantRows, propertyRows] = await Promise.all([
        tenantIds.length
          ? User.collection
              .find({
                _id: { $in: tenantIds.map((id) => new Types.ObjectId(id)) },
              })
              .project({
                _id: 1,
                firstName: 1,
                lastName: 1,
                email: 1,
                avatar: 1,
                deletedAt: 1,
              })
              .toArray()
          : Promise.resolve([]),
        propertyIds.length
          ? Property.collection
              .find({
                _id: { $in: propertyIds.map((id) => new Types.ObjectId(id)) },
              })
              .project({
                _id: 1,
                name: 1,
                address: 1,
                "units._id": 1,
                "units.unitNumber": 1,
                deletedAt: 1,
              })
              .toArray()
          : Promise.resolve([]),
      ]);

      const tenantMap = new Map(
        tenantRows.map((tenant: any) => [tenant._id.toString(), tenant]),
      );
      const propertyMap = new Map(
        propertyRows.map((property: any) => [
          property._id.toString(),
          property,
        ]),
      );

      invoices = docs.map((doc: any) => {
        const tenantId = doc.tenantId?.toString();
        const propertyId = doc.propertyId?.toString();

        return {
          ...doc,
          tenantId: tenantId ? tenantMap.get(tenantId) || null : null,
          propertyId: propertyId ? propertyMap.get(propertyId) || null : null,
        };
      });
      total = count;
    }

    // Overlay an effective status on each row so stale "issued" rows that are
    // actually past due render as "overdue" until the daily cron persists it.
    const invoicesWithStatus = invoices.map((inv) => {
      const unitNumber = getInvoiceUnitNumber(inv);
      const property = inv.propertyId;
      let propertySummary = property;
      if (property && typeof property === "object" && !Array.isArray(property)) {
        const { units: _units, ...withoutUnits } = property;
        propertySummary = withoutUnits;
      }

      return {
        ...inv,
        propertyId: propertySummary,
        ...(unitNumber ? { unitNumber } : {}),
        status: computeEffectiveInvoiceStatus(inv, now),
      };
    });

    return createSuccessResponse(
      {
        invoices: invoicesWithStatus,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
      "Invoices retrieved successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// POST /api/invoices - Create new invoice
// Supports both lease-based and standalone invoices
// ============================================================================
export const POST = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const body = await request.json();
    const parsed = invoiceCreateSchema.safeParse(body);
    if (!parsed.success) {
      return createErrorResponse(
        formatInvoiceUpdateValidationError(parsed.error),
        400,
      );
    }
    const {
      leaseId,
      tenantId,
      propertyId,
      category,
      dueDate,
      lineItems,
      notes,
      taxAmount,
      discountAmount,
      issueDate,
      metadata,
    } = parsed.data;

    let resolvedTenantId: any;
    let resolvedPropertyId: any;
    let resolvedLeaseId: any;
    let resolvedUnitId: any;
    let gracePeriodDays = 5;

    if (leaseId) {
      // Lease-based invoice: resolve tenant/property from lease
      const lease = await Lease.findById(leaseId).populate(
        "tenantId propertyId",
      );
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }
      if (!lease.tenantId || !lease.propertyId) {
        return createErrorResponse(
          "Lease is missing its tenant or property relationship",
          409,
        );
      }

      resolvedTenantId = lease.tenantId._id;
      resolvedPropertyId = lease.propertyId._id;
      resolvedLeaseId = lease._id;
      resolvedUnitId = lease.unitId;
      gracePeriodDays =
        lease.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays || 5;

      if (tenantId && tenantId !== resolvedTenantId.toString()) {
        return createErrorResponse(
          "Selected tenant does not match the lease tenant",
          400,
        );
      }

      if (propertyId && propertyId !== resolvedPropertyId.toString()) {
        return createErrorResponse(
          "Selected property does not match the lease property",
          400,
        );
      }
    } else {
      // Standalone invoice: tenant and property are required
      if (!tenantId) {
        return createErrorResponse("Tenant is required", 400);
      }
      if (!propertyId) {
        return createErrorResponse("Property is required", 400);
      }

      resolvedTenantId = new Types.ObjectId(tenantId);
      resolvedPropertyId = new Types.ObjectId(propertyId);

      const matchingLease = await Lease.findOne({
        tenantId: resolvedTenantId,
        propertyId: resolvedPropertyId,
        status: { $in: ["active", "pending"] },
        $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
      }).select("_id unitId terms");

      if (!matchingLease) {
        return createErrorResponse(
          "Tenant must have an active or pending lease for the selected property",
          400,
        );
      }

      resolvedLeaseId = matchingLease._id;
      resolvedUnitId = matchingLease.unitId;
      gracePeriodDays =
        matchingLease.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays || 5;
    }

    // Create and update share one line-item contract: amount is always derived
    // from quantity × unitPrice. Amount-only legacy clients normalize to 1 ×
    // amount, so a conflicting preview value can never alter the books.
    const normalizedLineItems = lineItems.map((item) => {
      const quantity = Number(item.quantity ?? 1);
      const unitPrice = Number(item.unitPrice ?? item.amount);
      return {
        ...item,
        quantity,
        unitPrice,
        amount: Math.round(quantity * unitPrice * 100) / 100,
      };
    });
    // Calculate totals
    const subtotal = normalizedLineItems.reduce(
      (sum: number, item: any) => sum + item.amount,
      0,
    );
    const tax = taxAmount || 0;
    const discount = discountAmount || 0;
    const totalAmount = Math.max(0, subtotal + tax - discount);

    // Generate invoice number
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, "0");
    const random = Math.random().toString(36).substring(2, 8).toUpperCase();
    const invoiceNumber = `INV-${year}${month}-${random}`;

    // Create invoice
    const invoice = new Invoice({
      invoiceNumber,
      tenantId: resolvedTenantId,
      propertyId: resolvedPropertyId,
      leaseId: resolvedLeaseId || undefined,
      unitId: resolvedUnitId || undefined,
      category,
      issueDate: new Date(issueDate),
      dueDate: new Date(dueDate),
      status: InvoiceStatus.SCHEDULED,
      subtotal,
      taxAmount: tax,
      discountAmount: discount,
      totalAmount,
      balanceRemaining: totalAmount,
      lineItems: normalizedLineItems,
      gracePeriodEnd: new Date(
        new Date(dueDate).getTime() + gracePeriodDays * 24 * 60 * 60 * 1000,
      ),
      notes,
      metadata: {
        ...metadata,
        createdByUserId: user.id,
      },
    });

    await invoice.save();

    // Populate the response
    const populatedInvoice = await Invoice.findById(invoice._id)
      .populate("tenantId", "firstName lastName email")
      .populate(
        "propertyId",
        "name address units._id units.unitNumber",
      )
      .populate({
        path: "leaseId",
        select: "startDate endDate propertyId unitId",
        populate: {
          path: "propertyId",
          select: "name address units._id units.unitNumber",
        },
      });

    const populatedPayload = populatedInvoice?.toObject() as
      | Record<string, unknown>
      | undefined;
    const populatedUnitNumber = getInvoiceUnitNumber(populatedPayload);
    if (
      populatedPayload?.propertyId &&
      typeof populatedPayload.propertyId === "object" &&
      !Array.isArray(populatedPayload.propertyId)
    ) {
      const { units: _units, ...propertySummary } =
        populatedPayload.propertyId as Record<string, unknown>;
      populatedPayload.propertyId = propertySummary;
    }
    if (populatedUnitNumber && populatedPayload) {
      populatedPayload.unitNumber = populatedUnitNumber;
    }

    return createSuccessResponse(
      populatedPayload,
      "Invoice created successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// PATCH /api/invoices - Bulk update invoices
// ============================================================================
export const PATCH = withPermissionAndDB("financial_management")(async (
  _user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const body = await request.json();
    const { invoiceIds, updates } = body;

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
      return createErrorResponse("Invoice IDs are required", 400);
    }

    if (!updates || typeof updates !== "object") {
      return createErrorResponse("Updates object is required", 400);
    }

    // Whitelist: financial fields and status are managed by their own flows
    // (payment allocation, the pre-save hook, /api/invoices/bulk operations).
    // Accepting arbitrary $set here would let a client bypass all of them.
    const sanitized: Record<string, unknown> = {};

    if (typeof updates.notes === "string") {
      sanitized.notes = updates.notes;
    }

    if (updates.dueDate !== undefined) {
      const dueDate = new Date(updates.dueDate);
      if (Number.isNaN(dueDate.getTime())) {
        return createErrorResponse("Invalid due date", 400);
      }
      sanitized.dueDate = dueDate;
      sanitized.gracePeriodEnd = new Date(
        dueDate.getTime() + 5 * 24 * 60 * 60 * 1000,
      );
    }

    if (Object.keys(sanitized).length === 0) {
      return createErrorResponse(
        "No updatable fields provided (allowed: notes, dueDate)",
        400,
      );
    }

    // Validate invoice IDs
    const objectIds = invoiceIds.map((id: string) => {
      if (!Types.ObjectId.isValid(id)) {
        throw new Error(`Invalid invoice ID: ${id}`);
      }
      return new Types.ObjectId(id);
    });

    // Perform bulk update
    const result = await Invoice.updateMany(
      { _id: { $in: objectIds } },
      { $set: sanitized },
    );

    return createSuccessResponse(
      {
        matchedCount: result.matchedCount,
        modifiedCount: result.modifiedCount,
      },
      `Updated ${result.modifiedCount} invoices`,
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// DELETE /api/invoices - Bulk soft delete invoices
// ============================================================================
export const DELETE = withPermissionAndDB("financial_management")(async (
  _user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { searchParams } = new URL(request.url);
    const invoiceIds = searchParams.get("ids")?.split(",") || [];

    if (invoiceIds.length === 0) {
      return createErrorResponse("Invoice IDs are required", 400);
    }

    // Validate invoice IDs
    const objectIds = invoiceIds.map((id: string) => {
      if (!Types.ObjectId.isValid(id)) {
        throw new Error(`Invalid invoice ID: ${id}`);
      }
      return new Types.ObjectId(id);
    });

    // Check if any invoices have payments
    const invoicesWithPayments = await Invoice.find({
      _id: { $in: objectIds },
      amountPaid: { $gt: 0 },
    });

    if (invoicesWithPayments.length > 0) {
      return createErrorResponse(
        "Cannot delete invoices that have received payments",
        400,
      );
    }

    // Perform soft delete
    const result = await Invoice.updateMany(
      { _id: { $in: objectIds } },
      { $set: { deletedAt: new Date(), status: InvoiceStatus.CANCELLED } },
    );

    return createSuccessResponse(
      {
        deletedCount: result.modifiedCount,
      },
      `Deleted ${result.modifiedCount} invoices`,
    );
  } catch (error) {
    return handleApiError(error);
  }
});
