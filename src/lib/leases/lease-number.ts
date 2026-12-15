import mongoose from "mongoose";

export const LEASE_NUMBER_PREFIX = "LSE";
export const LEASE_NUMBER_SEQUENCE_WIDTH = 6;
export const LEASE_NUMBER_PATTERN = /^LSE-(\d{4})-(\d{6,})$/;

interface LeaseNumberCounterDocument {
  _id: string;
  sequence: number;
  createdAt?: Date;
  updatedAt: Date;
}

function counters() {
  return mongoose.connection.collection<LeaseNumberCounterDocument>(
    "lease_number_counters"
  );
}

export function leaseNumberYear(value: Date | string | number = new Date()): number {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date().getUTCFullYear()
    : date.getUTCFullYear();
}

export function formatLeaseNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new Error("Lease number year must be a four-digit year");
  }
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error("Lease number sequence must be a positive integer");
  }

  return `${LEASE_NUMBER_PREFIX}-${year}-${String(sequence).padStart(
    LEASE_NUMBER_SEQUENCE_WIDTH,
    "0"
  )}`;
}

export function parseLeaseNumber(
  value: unknown
): { year: number; sequence: number } | null {
  if (typeof value !== "string") return null;
  const match = LEASE_NUMBER_PATTERN.exec(value.trim().toUpperCase());
  if (!match) return null;

  const year = Number(match[1]);
  const sequence = Number(match[2]);
  if (!Number.isInteger(sequence) || sequence < 1) return null;
  return { year, sequence };
}

export async function getLeaseNumberCounter(year: number): Promise<number> {
  const counter = await counters().findOne({ _id: `lease:${year}` });
  return counter?.sequence ?? 0;
}

export async function ensureLeaseNumberCounterAtLeast(
  year: number,
  sequence: number
): Promise<void> {
  if (sequence < 1) return;
  const now = new Date();
  await counters().updateOne(
    { _id: `lease:${year}` },
    {
      $max: { sequence },
      $set: { updatedAt: now },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true }
  );
}

export async function reserveLeaseNumberRange(
  year: number,
  count = 1
): Promise<{ start: number; end: number }> {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("Lease number reservation count must be positive");
  }

  const now = new Date();
  const counter = await counters().findOneAndUpdate(
    { _id: `lease:${year}` },
    {
      $inc: { sequence: count },
      $set: { updatedAt: now },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true, returnDocument: "after" }
  );

  if (!counter || typeof counter.sequence !== "number") {
    throw new Error("Failed to reserve a lease number");
  }

  return {
    start: counter.sequence - count + 1,
    end: counter.sequence,
  };
}

export async function generateLeaseNumber(
  createdAt: Date | string | number = new Date()
): Promise<string> {
  const year = leaseNumberYear(createdAt);
  const reservation = await reserveLeaseNumberRange(year);
  return formatLeaseNumber(year, reservation.start);
}
