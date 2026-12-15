/**
 * PropertyPro - PayPal Webhook Handler
 * Verifies and processes PayPal webhook events (capture completed / denied).
 * Signature is verified against the configured webhook ID; events are de-duped
 * so retries are processed at most once.
 */

import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import connectDB from "@/lib/mongodb";
import {
  getPayPalConfig,
  verifyWebhookSignature,
  handlePayPalWebhookEvent,
} from "@/lib/services/paypal.service";
import {
  claimWebhookEvent,
  ensureWebhookInboxIndexes,
  releaseWebhookEvent,
} from "@/lib/webhook-inbox";

const PROCESSED_EVENTS_COLLECTION = "paypal_webhook_events";

export async function POST(request: NextRequest) {
  try {
    await connectDB();
    await ensureWebhookInboxIndexes(PROCESSED_EVENTS_COLLECTION);

    const rawBody = await request.text();
    const headersList = await headers();

    const sigHeaders: Record<string, string | null> = {
      "paypal-auth-algo": headersList.get("paypal-auth-algo"),
      "paypal-cert-url": headersList.get("paypal-cert-url"),
      "paypal-transmission-id": headersList.get("paypal-transmission-id"),
      "paypal-transmission-sig": headersList.get("paypal-transmission-sig"),
      "paypal-transmission-time": headersList.get("paypal-transmission-time"),
    };

    const { webhookId } = await getPayPalConfig();
    if (!webhookId) {
      console.error("Missing PayPal webhook ID");
      return NextResponse.json(
        { error: "Webhook ID not configured" },
        { status: 500 }
      );
    }

    const verified = await verifyWebhookSignature(
      sigHeaders,
      rawBody,
      webhookId
    );
    if (!verified) {
      console.error("Invalid PayPal webhook signature");
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    const event = JSON.parse(rawBody) as {
      id: string;
      event_type: string;
      resource: unknown;
    };

    const isFirstSeen = await claimWebhookEvent(
      PROCESSED_EVENTS_COLLECTION,
      event.id,
      event.event_type
    );
    if (!isFirstSeen) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    // Give the claim back on failure so the gateway's retry is processed
    // instead of being discarded as a duplicate.
    try {
      await handlePayPalWebhookEvent(event as never);
    } catch (processingError) {
      await releaseWebhookEvent(PROCESSED_EVENTS_COLLECTION, event.id);
      throw processingError;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("PayPal webhook error:", error);
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    );
  }
}
