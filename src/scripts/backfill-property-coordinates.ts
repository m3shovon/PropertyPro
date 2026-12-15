/**
 * Backfill map coordinates onto properties created before geocoding existed.
 *
 * New and edited properties get their coordinates from the Places autocomplete
 * in the property form. Everything already in the database predates that, so
 * its address has to be resolved server-side through the Geocoding API once.
 *
 * Dry run (default) — reports what would be geocoded, calls nothing:
 *   npm run db:backfill-coordinates
 *
 * Apply:
 *   GEOCODE_APPLY=1 GEOCODE_CONFIRM=BACKFILL_COORDINATES \
 *     npm run db:backfill-coordinates
 *
 * Requires a server-side key with the *Geocoding API* enabled. This is a
 * different key from NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: that one is
 * referrer-restricted for browser use and will be rejected here. Set it as
 * GOOGLE_GEOCODING_API_KEY and restrict it by IP instead.
 *
 * Re-running is safe: properties that already have coordinates are skipped, so
 * an interrupted run resumes where it stopped.
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";
import Property from "@/models/Property";

const APPLY = process.env.GEOCODE_APPLY === "1";
const APPLY_CONFIRMED =
  process.env.GEOCODE_CONFIRM === "BACKFILL_COORDINATES";
const API_KEY = process.env.GOOGLE_GEOCODING_API_KEY?.trim();

/**
 * Google's free tier allows 50 requests/second. Well under it: a backfill is
 * never urgent, and a 429 mid-run is more annoying than a slow run.
 */
const REQUEST_DELAY_MS = 120;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface GeocodeResult {
  lat: number;
  lng: number;
  placeId?: string;
  formattedAddress?: string;
}

function addressToQuery(address: Record<string, any> | undefined): string {
  if (!address) return "";
  return [
    address.street,
    address.city,
    address.state,
    address.zipCode,
    address.country,
  ]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

async function geocode(query: string): Promise<GeocodeResult | null> {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", query);
  url.searchParams.set("key", API_KEY!);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Geocoding HTTP ${response.status}`);
  }

  const body = (await response.json()) as {
    status: string;
    error_message?: string;
    results?: Array<{
      geometry?: { location?: { lat: number; lng: number } };
      place_id?: string;
      formatted_address?: string;
    }>;
  };

  // ZERO_RESULTS is a legitimate outcome for a typo'd address — report it and
  // move on. Every other non-OK status (bad key, quota, denied) is a run-level
  // problem: failing fast beats burning quota on a misconfigured key.
  if (body.status === "ZERO_RESULTS") return null;
  if (body.status !== "OK") {
    throw new Error(
      `Geocoding failed: ${body.status}${
        body.error_message ? ` — ${body.error_message}` : ""
      }`,
    );
  }

  const top = body.results?.[0];
  const location = top?.geometry?.location;
  if (!location) return null;

  return {
    lat: location.lat,
    lng: location.lng,
    placeId: top?.place_id,
    formattedAddress: top?.formatted_address,
  };
}

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  if (APPLY && !APPLY_CONFIRMED) {
    throw new Error(
      "GEOCODE_APPLY=1 also requires GEOCODE_CONFIRM=BACKFILL_COORDINATES",
    );
  }
  if (APPLY && !API_KEY) {
    throw new Error(
      "GOOGLE_GEOCODING_API_KEY is required to apply. It must be a server-side key with the Geocoding API enabled.",
    );
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    bufferCommands: false,
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 30000,
  });

  try {
    // Soft-deleted properties are excluded by the schema's find middleware —
    // no reason to spend geocoding quota on something nobody can view.
    const properties = await Property.find({
      "address.coordinates": { $exists: false },
    })
      .select("name address")
      .lean();

    console.log(
      `${properties.length} propert${
        properties.length === 1 ? "y" : "ies"
      } without coordinates.`,
    );
    if (!APPLY) {
      console.log("\nDRY RUN — nothing will be written and no API calls made.");
    }

    let resolved = 0;
    let unresolved = 0;
    let skipped = 0;

    for (const property of properties) {
      const query = addressToQuery(property.address as Record<string, any>);
      const label = `${property.name} — ${query || "(no address)"}`;

      if (!query) {
        console.log(`  SKIP    ${label}`);
        skipped += 1;
        continue;
      }

      if (!APPLY) {
        console.log(`  WOULD   ${label}`);
        continue;
      }

      try {
        const result = await geocode(query);
        if (!result) {
          console.log(`  NOMATCH ${label}`);
          unresolved += 1;
        } else {
          // updateOne rather than save(): the property document carries
          // embedded units, and a full save would run the unit/status hooks
          // and bump the optimistic-concurrency version for what is a
          // metadata-only change.
          await Property.updateOne(
            { _id: property._id },
            {
              $set: {
                "address.coordinates": { lat: result.lat, lng: result.lng },
                "address.placeId": result.placeId,
                "address.formattedAddress": result.formattedAddress,
                "address.geocodedAt": new Date(),
              },
            },
          );
          console.log(`  OK      ${label} → ${result.lat}, ${result.lng}`);
          resolved += 1;
        }
      } catch (error) {
        // A per-property failure that is not ZERO_RESULTS means the key or
        // quota is wrong — stop rather than looping through the whole
        // portfolio producing the same error.
        console.error(`  ERROR   ${label}`);
        throw error;
      }

      await sleep(REQUEST_DELAY_MS);
    }

    if (APPLY) {
      console.log(
        `\nDone. ${resolved} geocoded, ${unresolved} with no match, ${skipped} skipped (no address).`,
      );
      if (unresolved > 0) {
        console.log(
          "Properties with no match keep their address and simply show no map. Fix the address in the property form to resolve one.",
        );
      }
    } else {
      console.log(
        `\nRe-run with GEOCODE_APPLY=1 GEOCODE_CONFIRM=BACKFILL_COORDINATES to write.`,
      );
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
