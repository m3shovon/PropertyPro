/**
 * PropertyPro - Public map configuration
 *
 * Tells the browser which provider to render and, for Google, which key to
 * load the script with.
 *
 * Deliberately unauthenticated. The Google Maps JavaScript API authenticates
 * from the browser, so its key is public by design — this endpoint exposes
 * nothing that a `NEXT_PUBLIC_` variable would not have baked into the JS
 * bundle anyway. The key is protected by HTTP-referrer restrictions on the
 * Google Cloud console, never by secrecy. No other setting is returned.
 */

export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getMapsConfig } from "@/lib/services/maps-config.service";

export async function GET() {
  const config = await getMapsConfig();

  return NextResponse.json(
    {
      provider: config.provider,
      googleApiKey: config.googleApiKey,
      usable: config.usable,
    },
    {
      headers: {
        // Short cache: every public page asks for this, and the value changes
        // only when an admin saves the settings screen.
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      },
    },
  );
}
