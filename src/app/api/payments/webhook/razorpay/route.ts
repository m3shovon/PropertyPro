/**
 * PropertyPro - Razorpay Webhook Handler
 * Verifies and processes Razorpay webhook events (payment.captured / failed).
 * Signature is verified against the configured webhook secret (HMAC-SHA256 of the
 * raw body); events are de-duped by the x-razorpay-event-id header so retries are
 * processed at most once.
 */

import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { createHash } from "crypto";
import connectDB from "@/lib/mongodb";
import {
  getRazorpayConfig,
  verifyWebhookSignature,
  handleRazorpayWebhookEvent,
} from "@/lib/services/razorpay.service";
import {
  claimWebhookEvent,
  ensureWebhookInboxIndexes,
  releaseWebhookEvent,
} from "@/lib/webhook-inbox";

const PROCESSED_EVENTS_COLLECTION = "razorpay_webhook_events";

export async function POST(request: NextRequest) {
  try {
    await connectDB();
    await ensureWebhookInboxIndexes(PROCESSED_EVENTS_COLLECTION);

    const rawBody = await request.text();
    const headersList = await headers();
    const signature = headersList.get("x-razorpay-signature") || "";
    // Redeliveries carry the same body, so a body hash keeps deduplication
    // deterministic even when the event-id header is missing.
    const eventId =
      headersList.get("x-razorpay-event-id") ||
      `rzp_${createHash("sha256").update(rawBody).digest("hex")}`;

    const { webhookSecret } = await getRazorpayConfig();
    if (!webhookSecret) {
      console.error("Missing Razorpay webhook secret");
      return NextResponse.json(
        { error: "Webhook secret not configured" },
        { status: 500 }
      );
    }

    const verified = verifyWebhookSignature(rawBody, signature, webhookSecret);
    if (!verified) {
      console.error("Invalid Razorpay webhook signature");
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    const event = JSON.parse(rawBody) as { event: string; payload: unknown };

    const isFirstSeen = await claimWebhookEvent(
      PROCESSED_EVENTS_COLLECTION,
      eventId,
      event.event
    );
    if (!isFirstSeen) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    // Give the claim back on failure so the gateway's retry is processed
    // instead of being discarded as a duplicate.
    try {
      await handleRazorpayWebhookEvent(event as never);
    } catch (processingError) {
      await releaseWebhookEvent(PROCESSED_EVENTS_COLLECTION, eventId);
      throw processingError;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Razorpay webhook error:", error);
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    );
  }
}
