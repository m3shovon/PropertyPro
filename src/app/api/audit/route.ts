/**
 * PropertyPro - Audit Logs API
 * API endpoints for accessing and managing audit logs
 */

import { NextRequest, NextResponse } from "next/server";
import { AuthenticatedAccessUser, withPermissionAndDB } from "@/lib/api-utils";
import {
  createErrorResponse,
  createSuccessResponse,
  parseRequestBody,
} from "@/lib/api-utils";
import AuditLog, {
  AuditCategory,
  AuditAction,
  AuditSeverity,
} from "@/models/AuditLog";
import { auditService } from "@/lib/audit-service";

// GET /api/audit - Get audit logs with filtering and pagination
export const GET = withPermissionAndDB("audit_logs")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);

      // Pagination
      const page = parseInt(searchParams.get("page") || "1");
      const limit = Math.min(parseInt(searchParams.get("limit") || "50"), 100);
      const skip = (page - 1) * limit;

      // Filters
      const category = searchParams.get("category") as AuditCategory;
      const action = searchParams.get("action") as AuditAction;
      const severity = searchParams.get("severity") as AuditSeverity;
      const userId = searchParams.get("userId");
      const resourceType = searchParams.get("resourceType");
      const resourceId = searchParams.get("resourceId");
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      const search = searchParams.get("search");
      const tags = searchParams.get("tags")?.split(",");

      // Build query
      const query: any = {};

      if (category) query.category = category;
      if (action) query.action = action;
      if (severity) query.severity = severity;
      if (userId) query.userId = userId;
      if (resourceType) query.resourceType = resourceType;
      if (resourceId) query.resourceId = resourceId;

      // Date range filter
      if (startDate || endDate) {
        query.timestamp = {};
        if (startDate) query.timestamp.$gte = new Date(startDate);
        if (endDate) query.timestamp.$lte = new Date(endDate);
      }

      // Tags filter
      if (tags && tags.length > 0) {
        query.tags = { $in: tags };
      }

      // Text search
      if (search) {
        query.$text = { $search: search };
      }

      // Role-based filtering
      if (user.isManager && !user.isAdmin) {
        // Property managers can only see logs related to their properties
        // This would require additional logic to determine which properties they manage
        // For now, we'll allow access to all logs for property managers
      }

      // Execute query
      const [logs, total] = await Promise.all([
        AuditLog.find(query)
          .sort({ timestamp: -1 })
          .skip(skip)
          .limit(limit)
          .populate("userId", "firstName lastName email")
          .populate("impersonatedBy", "firstName lastName email")
          .lean(),
        AuditLog.countDocuments(query),
      ]);

      return createSuccessResponse({
        logs,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
        filters: {
          category,
          action,
          severity,
          userId,
          resourceType,
          resourceId,
          startDate,
          endDate,
          search,
          tags,
        },
      });
    } catch (error) {
      console.error("Failed to fetch audit logs:", error);
      return createErrorResponse("Failed to fetch audit logs", 500);
    }
  }
);

// POST /api/audit - Create audit log entry (for system events)
export const POST = withPermissionAndDB("audit_logs")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const {
        category,
        action,
        severity = AuditSeverity.LOW,
        description,
        resourceType,
        resourceId,
        resourceName,
        details,
        tags,
      } = body;

      // Validate required fields
      if (!category || !action || !description) {
        return createErrorResponse(
          "Missing required fields: category, action, description",
          400
        );
      }

      // Extract context from request
      const context = auditService.extractContextFromRequest(request, user);

      // Log the event
      const auditLog = await auditService.logEvent(
        {
          category,
          action,
          severity,
          description,
          resourceType,
          resourceId,
          resourceName,
          details,
          tags,
        },
        context
      );

      return createSuccessResponse(
        {
          auditLog,
          message: "Audit log entry created successfully",
        },
        "Audit log entry created successfully"
      );
    } catch (error) {
      console.error("Failed to create audit log:", error);
      return createErrorResponse("Failed to create audit log", 500);
    }
  }
);

// Audit statistics live at /api/audit/stats (see ./stats/route.ts).
// Only HTTP-method exports are allowed in App Router route files.
