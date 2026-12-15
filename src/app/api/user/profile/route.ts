/**
 * PropertyPro - User Profile API Routes
 * CRUD operations for user profile management
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { User } from "@/models";
import {
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import { userSchema } from "@/lib/validations";

// Keep self-service profile updates deliberately narrow. Account identifiers,
// roles, permissions, tenant workflow fields, and screening data all have
// dedicated privileged workflows and must never be mass-assigned here.
const profileUpdateSchema = userSchema
  .pick({
    firstName: true,
    lastName: true,
    phone: true,
    avatar: true,
    bio: true,
    location: true,
    city: true,
    website: true,
    address: true,
  })
  .partial()
  .strict();

// ============================================================================
// GET /api/user/profile - Get current user profile
// ============================================================================
export const GET = withPermissionAndDB("profile_management")(async (user: any) => {
  try {
    const userId = String(user?.id || "");
    const userEmail = String(user?.email || "").trim().toLowerCase();

    let currentUser = null;

    if (userId && isValidObjectId(userId)) {
      currentUser = await User.findById(userId).select("-password");
    }

    if (!currentUser && userEmail) {
      currentUser = await User.findOne({ email: userEmail }).select(
        "-password"
      );
    }

    if (!currentUser) {
      return createErrorResponse("User not found", 404);
    }

    return createSuccessResponse({
      user: currentUser,
      message: "Profile retrieved successfully",
    });
  } catch (error) {
    console.error("Get profile error:", error);
    return handleApiError(error);
  }
});

// ============================================================================
// PUT /api/user/profile - Update user profile
// ============================================================================
export const PUT = withPermissionAndDB("profile_management")(
  async (user: any, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Validate the request body
      const validation = profileUpdateSchema.safeParse(body);
      if (!validation.success) {
        const errors = validation.error.errors.map((e) => e.message).join(", ");
        return createErrorResponse(`Validation failed: ${errors}`, 400);
      }

      const updateData = { ...validation.data };
      const userId = String(user?.id || "");
      const userEmail = String(user?.email || "").trim().toLowerCase();

      let currentUser = null;

      if (userId && isValidObjectId(userId)) {
        currentUser = await User.findById(userId).select("email");
      }

      if (!currentUser && userEmail) {
        currentUser = await User.findOne({ email: userEmail }).select("email");
      }

      if (!currentUser) {
        return createErrorResponse("User not found", 404);
      }

      // Update user profile
      const updatedUser = await User.findByIdAndUpdate(currentUser._id, updateData, {
        new: true,
        runValidators: true,
      }).select("-password");

      if (!updatedUser) {
        return createErrorResponse("User not found", 404);
      }

      return createSuccessResponse({
        user: updatedUser,
        message: "Profile updated successfully",
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
