/**
 * PropertyPro - Stripe Webhook Handler
 * Handles Stripe webhook events for payment processing
 */

import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { constructWebhookEvent, handleWebhookEvent } from "@/lib/stripe";
import { getStripeWebhookSecret } from "@/lib/services/payment-config.service";
import connectDB from "@/lib/mongodb";
import {
  claimWebhookEvent,
  ensureWebhookInboxIndexes,
  releaseWebhookEvent,
} from "@/lib/webhook-inbox";

const PROCESSED_EVENTS_COLLECTION = "stripe_webhook_events";

export async function POST(request: NextRequest) {
  try {
    // Connect to database
    await connectDB();
    await ensureWebhookInboxIndexes(PROCESSED_EVENTS_COLLECTION);

    // Get the raw body
    const body = await request.text();

    // Get the Stripe signature from headers
    const headersList = await headers();
    const signature = headersList.get("stripe-signature");

    if (!signature) {
      console.error("Missing Stripe signature");
      return NextResponse.json(
        { error: "Missing Stripe signature" },
        { status: 400 }
      );
    }

    // Resolve the signing secret DB-first (admin settings) with env fallback.
    const webhookSecret = await getStripeWebhookSecret();
    if (!webhookSecret) {
      console.error("Missing Stripe webhook secret");
      return NextResponse.json(
        { error: "Webhook secret not configured" },
        { status: 500 }
      );
    }

    // Construct the Stripe event
    const event = await constructWebhookEvent(body, signature, webhookSecret);

    // Idempotency: skip if already processed
    const isFirstSeen = await claimWebhookEvent(
      PROCESSED_EVENTS_COLLECTION,
      event.id,
      event.type
    );
    if (!isFirstSeen) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    // Handle the event; give the claim back on failure so the gateway's
    // retry is processed instead of being discarded as a duplicate.
    try {
      await handleWebhookEvent(event);
    } catch (processingError) {
      await releaseWebhookEvent(PROCESSED_EVENTS_COLLECTION, event.id);
      throw processingError;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Webhook error:", error);

    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    );
  }
}
