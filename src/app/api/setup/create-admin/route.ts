/**
 * PropertyPro - Create Admin Setup API
 * One-time setup endpoint to create initial super admin user
 */

import { NextRequest } from "next/server";
import mongoose from "mongoose";
import type { Db } from "mongodb";
import { User } from "@/models";
import { UserRole } from "@/types";
import { createSuccessResponse, createErrorResponse } from "@/lib/api-utils";
import { anyAdminExists } from "@/lib/admin-safety";
import connectDB from "@/lib/mongodb";
import { stampSchemaVersionForNewDatabase } from "@/lib/schema-version";
import {
  setUserPassword,
  validatePasswordStrength,
} from "@/lib/auth-credentials";

export async function POST(request: NextRequest) {
  try {
    await connectDB();

    // This bootstrap endpoint is unauthenticated, so it is gated by a shared
    // secret that must be configured out-of-band (SETUP_SECRET). When the secret
    // is not configured, the endpoint is disabled entirely.
    const configuredSecret = process.env.SETUP_SECRET;
    if (!configuredSecret) {
      return createErrorResponse("Setup endpoint is disabled", 403);
    }
    const providedSecret = request.headers.get("x-setup-secret") ?? "";
    if (providedSecret !== configuredSecret) {
      return createErrorResponse("Invalid setup secret", 401);
    }

    // Refuse once any administrator already exists. This is alias-aware, so it
    // cannot be bypassed by seeding admins under an aliased/custom role name.
    if (await anyAdminExists()) {
      return createErrorResponse("Super admin already exists", 400);
    }

    const body = await request.json();

    // Validate required fields
    if (!body.email || !body.password || !body.firstName || !body.lastName) {
      return createErrorResponse("Missing required fields", 400);
    }

    // Check the password BEFORE saving the user. setUserPassword enforces the
    // same policy, but by then the admin document exists: the throw would
    // leave a credential-less admin behind, anyAdminExists() would turn true,
    // and this one-shot endpoint would refuse every retry — first-run setup
    // permanently bricked by one weak password.
    const weakness = validatePasswordStrength(body.password);
    if (weakness) {
      return createErrorResponse(weakness, 400);
    }

    // Check if user with email already exists
    const existingUser = await User.findOne({ email: body.email });
    if (existingUser) {
      return createErrorResponse("User with this email already exists", 400);
    }

    // Create admin user
    const adminUser = new User({
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email,
      role: UserRole.ADMIN,
      phone: body.phone || undefined,
      isActive: true,
      emailVerified: new Date(),
    });

    const savedUser = await adminUser.save();

    // The credential lives on the Better Auth account record, not the user.
    // No sessions exist yet for a brand-new account, so nothing to revoke.
    // If the credential write fails anyway (infrastructure, not policy — the
    // policy ran above), take the user document back out: a saved admin with
    // no credential would close this endpoint while leaving nobody able to
    // sign in.
    try {
      await setUserPassword(savedUser._id, body.password, {
        revokeSessions: false,
      });
    } catch (error) {
      await User.findByIdAndDelete(savedUser._id);
      throw error;
    }

    // This database was set up by the current release, so record that. The
    // schema gate already lets a genuine fresh install through on the evidence,
    // and the stamp is what stops it re-establishing that on every request.
    // Never fatal, and never able to mask a real migration — the helper refuses
    // to stamp a database with outstanding work.
    try {
      const database = mongoose.connection.db;
      if (database) {
        await stampSchemaVersionForNewDatabase(database as unknown as Db);
      }
    } catch (error) {
      console.error("Failed to stamp schema version after setup:", error);
    }

    // Remove password from response
    const userResponse = savedUser.toObject();
    delete userResponse.password;

    return createSuccessResponse(
      { data: userResponse },
      "Super admin created successfully"
    );
  } catch (error) {
    console.error("Error creating super admin:", error);
    return createErrorResponse("Failed to create super admin", 500);
  }
}
