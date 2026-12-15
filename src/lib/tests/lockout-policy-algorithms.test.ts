import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCK_DURATION_MS,
  MAX_LOGIN_ATTEMPTS,
  clearedLockoutState,
  engagedLockState,
  isLockActive,
} from "@/lib/lockout-policy";

test("the threshold leaves room for real mistakes before locking", () => {
  // The counting itself is an atomic $inc in the sign-in hook; the policy
  // here is the threshold it is compared against.
  assert.ok(MAX_LOGIN_ATTEMPTS >= 3);
});

test("an engaged lock is timed, not permanent", () => {
  const now = 1_000_000;
  const engaged = engagedLockState(now);

  assert.equal(engaged.isLocked, true);
  assert.ok(engaged.lockedUntil instanceof Date);
  assert.equal(engaged.lockedUntil.getTime(), now + LOCK_DURATION_MS);
});

test("the lock expires after the configured window", () => {
  const now = 1_000_000;
  const { lockedUntil } = engagedLockState(now);

  assert.equal(isLockActive(true, lockedUntil, now), true);
  assert.equal(isLockActive(true, lockedUntil, now + LOCK_DURATION_MS - 1), true);
  assert.equal(isLockActive(true, lockedUntil, now + LOCK_DURATION_MS + 1), false);
});

test("an administrator's block has no expiry and never lifts on its own", () => {
  // A manual block is stored as isLocked with no lockedUntil. Treating that as
  // "expired" would silently undo an administrator's decision.
  assert.equal(isLockActive(true, null, Date.now()), true);
  assert.equal(isLockActive(true, undefined, Number.MAX_SAFE_INTEGER), true);
});

test("an unlocked account is never reported as locked", () => {
  assert.equal(isLockActive(false, null), false);
  assert.equal(isLockActive(undefined, new Date(Date.now() + 60_000)), false);
});

test("a successful sign-in clears the counter and the lock together", () => {
  // Clearing the flag but leaving the counter would lock the account again on
  // the very next failure.
  const cleared = clearedLockoutState();
  assert.equal(cleared.failedLoginAttempts, 0);
  assert.equal(cleared.isLocked, false);
  assert.equal(cleared.lockedUntil, null);
});
