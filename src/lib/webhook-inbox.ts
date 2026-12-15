/**
 * PropertyPro - Webhook event inbox
 *
 * Payment gateways retry webhook deliveries until they receive a success
 * response. An event id is claimed BEFORE processing so concurrent duplicate
 * deliveries cannot both run, and the claim is released again when processing
 * fails so the gateway's next retry is processed instead of being discarded
 * as a duplicate — otherwise a transient failure would lose the event forever.
 */

import mongoose from "mongoose";

const PROCESSED_EVENTS_TTL_DAYS = 30;

const ensuredCollections = new Set<string>();

function requireDb() {
  const db = mongoose.connection.db;
  if (!db) {
    // Fail closed: without the inbox we cannot deduplicate. The error response
    // makes the gateway redeliver once the database is reachable again.
    throw new Error("Webhook inbox unavailable: database not connected");
  }
  return db;
}

/**
 * Create the inbox indexes once per process. Index creation failures are
 * logged but never take the webhook endpoint down: claims still work without
 * the unique index, only duplicate protection weakens until it exists.
 */
export async function ensureWebhookInboxIndexes(
  collectionName: string
): Promise<void> {
  if (ensuredCollections.has(collectionName)) return;
  try {
    const collection = requireDb().collection(collectionName);
    await collection.createIndex({ eventId: 1 }, { unique: true });
    await collection.createIndex(
      { processedAt: 1 },
      { expireAfterSeconds: PROCESSED_EVENTS_TTL_DAYS * 24 * 60 * 60 }
    );
    ensuredCollections.add(collectionName);
  } catch (error) {
    console.error(
      `Failed to ensure webhook inbox indexes for ${collectionName}:`,
      error
    );
  }
}

/** Claim an event id; false when another delivery already claimed it. */
export async function claimWebhookEvent(
  collectionName: string,
  eventId: string,
  eventType: string
): Promise<boolean> {
  try {
    await requireDb().collection(collectionName).insertOne({
      eventId,
      eventType,
      processedAt: new Date(),
    });
    return true;
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      return false;
    }
    throw error;
  }
}

/** Release a claim after a failed processing attempt so the retry can run. */
export async function releaseWebhookEvent(
  collectionName: string,
  eventId: string
): Promise<void> {
  try {
    await requireDb().collection(collectionName).deleteOne({ eventId });
  } catch (error) {
    // The claim now outlives the failure; the event needs manual replay.
    console.error(
      `Failed to release webhook event ${eventId} in ${collectionName}:`,
      error
    );
  }
}
