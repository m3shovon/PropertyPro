/**
 * PropertyPro - Paystack Webhook Handler
 * Verifies and processes Paystack webhook events (charge.success). Signature is
 * verified against the secret key (HMAC-SHA512 of the raw body); events are
 * de-duped by event + reference so retries are processed at most once.
 */

import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import connectDB from "@/lib/mongodb";
import {
  getPaystackConfig,
  verifyWebhookSignature,
  handlePaystackWebhookEvent,
} from "@/lib/services/paystack.service";
import {
  claimWebhookEvent,
  ensureWebhookInboxIndexes,
  releaseWebhookEvent,
} from "@/lib/webhook-inbox";

const PROCESSED_EVENTS_COLLECTION = "paystack_webhook_events";

export async function POST(request: NextRequest) {
  try {
    await connectDB();
    await ensureWebhookInboxIndexes(PROCESSED_EVENTS_COLLECTION);

    const rawBody = await request.text();
    const headersList = await headers();
    const signature = headersList.get("x-paystack-signature") || "";

    const { secretKey } = await getPaystackConfig();
    if (!secretKey) {
      console.error("Missing Paystack secret key");
      return NextResponse.json(
        { error: "Secret key not configured" },
        { status: 500 }
      );
    }

    const verified = verifyWebhookSignature(rawBody, signature, secretKey);
    if (!verified) {
      console.error("Invalid Paystack webhook signature");
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    const event = JSON.parse(rawBody) as {
      event: string;
      data: { id?: string | number; reference?: string };
    };

    // Paystack has no stable event id — key on event + reference (+ data id).
    const eventId = `${event.event}:${event.data?.reference || ""}:${
      event.data?.id ?? ""
    }`;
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
      await handlePaystackWebhookEvent(event as never);
    } catch (processingError) {
      await releaseWebhookEvent(PROCESSED_EVENTS_COLLECTION, eventId);
      throw processingError;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Paystack webhook error:", error);
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    );
  }
}
