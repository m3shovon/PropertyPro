import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLeaseNumber,
  leaseNumberYear,
  parseLeaseNumber,
} from "@/lib/leases/lease-number";

test("formats lease numbers with a stable prefix and padded sequence", () => {
  assert.equal(formatLeaseNumber(2026, 42), "LSE-2026-000042");
  assert.equal(formatLeaseNumber(2026, 1_000_000), "LSE-2026-1000000");
});

test("parses valid lease numbers and rejects invalid identifiers", () => {
  assert.deepEqual(parseLeaseNumber("lse-2026-000042"), {
    year: 2026,
    sequence: 42,
  });
  assert.equal(parseLeaseNumber("2026-42"), null);
  assert.equal(parseLeaseNumber("LSE-2026-000000"), null);
});

test("uses the UTC creation year for lease numbering", () => {
  assert.equal(leaseNumberYear("2025-12-31T23:59:59.999Z"), 2025);
  assert.equal(leaseNumberYear("2026-01-01T00:00:00.000Z"), 2026);
});
