import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { leaseExpirationService } from "@/lib/services/lease-expiration.service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    // Require the shared cron secret when configured. This endpoint mutates data
    // (expires leases and cascades side-effects), so it must not be publicly
    // triggerable. Mirrors the invoice-status cron. Set CRON_SECRET in the
    // environment and send `Authorization: Bearer <secret>`.
    const secret = process.env.CRON_SECRET;
    if (!secret && process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { success: false, error: "CRON_SECRET is not configured" },
        { status: 503 }
      );
    }
    if (secret) {
      const auth = req.headers.get("authorization");
      if (auth !== `Bearer ${secret}`) {
        return NextResponse.json(
          { success: false, error: "Unauthorized" },
          { status: 401 }
        );
      }
    }

    await connectToDatabase();

    const result = await leaseExpirationService.checkAndExpireLeases();

    return NextResponse.json({
      success: true,
      message: "Lease expiration check completed",
      data: result,
    });
  } catch (error: any) {
    console.error("Error in lease expiration cron:", error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
