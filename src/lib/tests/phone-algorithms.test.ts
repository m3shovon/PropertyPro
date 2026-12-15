import assert from "node:assert/strict";
import test from "node:test";
import {
  PHONE_MAX_DIGITS,
  PHONE_MIN_DIGITS,
  isValidPhoneNumber,
  normalizePhoneNumber,
} from "@/lib/phone";

test("a number from any country is accepted, however it is punctuated", () => {
  const accepted = [
    "+1 (541) 947-3656", // US, international
    "5551234567", // US, national
    "555.123.4567",
    "+8801857526232", // Bangladesh
    "01857526232", // Bangladesh, national
    "+47 123 45 678", // Norway — 10 digits with the country code
    "+298 123456", // Faroe Islands — 9, under the old ten-digit floor
    "0044 7700 900123", // UK, dialled with the 00 prefix
    "+91-98765-43210", // India
  ];

  for (const phone of accepted) {
    assert.equal(isValidPhoneNumber(phone), true, `rejected ${phone}`);
  }
});

test("what is not a phone number is still refused", () => {
  const refused = [
    "",
    "   ",
    "12345", // one digit short of the shortest number in service
    "call me",
    "12e4",
    "555-CALL-NOW",
    "+".padEnd(PHONE_MAX_DIGITS + 2, "9"), // one digit past E.164
  ];

  for (const phone of refused) {
    assert.equal(isValidPhoneNumber(phone), false, `accepted ${phone}`);
  }
});

test("the length rule is the E.164 range, boundaries included", () => {
  assert.equal(isValidPhoneNumber("9".repeat(PHONE_MIN_DIGITS)), true);
  assert.equal(isValidPhoneNumber("9".repeat(PHONE_MIN_DIGITS - 1)), false);
  assert.equal(isValidPhoneNumber("+" + "9".repeat(PHONE_MAX_DIGITS)), true);
  assert.equal(isValidPhoneNumber("+" + "9".repeat(PHONE_MAX_DIGITS + 1)), false);
});

test("normalizing keeps the country code and drops the rest", () => {
  assert.equal(normalizePhoneNumber("+1 (541) 947-3656"), "+15419473656");
  assert.equal(normalizePhoneNumber("(555) 123-4567"), "5551234567");
  assert.equal(normalizePhoneNumber("  +47 123 45 678 "), "+4712345678");
  assert.equal(normalizePhoneNumber(""), "");
});

test("anything that normalizes is something that validated", () => {
  // The stored shape has to stay acceptable to the validator, or a saved
  // profile fails its own form the next time it is opened.
  for (const phone of ["+1 (541) 947-3656", "01857526232", "+298 123456"]) {
    assert.equal(isValidPhoneNumber(normalizePhoneNumber(phone)), true);
  }
});
