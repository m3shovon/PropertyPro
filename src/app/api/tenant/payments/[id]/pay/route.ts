import { createErrorResponse, withPermissionAndDB } from "@/lib/api-utils";

/**
 * The former handler was a random mock processor that marked payments paid
 * without contacting a gateway. Keep an explicit tombstone for older clients.
 */
export const POST = withPermissionAndDB("payment_portal")(async () =>
  createErrorResponse(
    "This simulated payment endpoint has been retired. Use an invoice payment gateway or the authorized payment-recording workflow.",
    410
  )
);
