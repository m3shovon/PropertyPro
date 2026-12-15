import assert from "node:assert/strict";
import test from "node:test";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength,
} from "@/lib/password-policy";

test("the policy rejects at the boundary, not one character past it", () => {
  const tooShort = "a".repeat(PASSWORD_MIN_LENGTH - 1);
  const justRight = "a".repeat(PASSWORD_MIN_LENGTH);

  assert.notEqual(validatePasswordStrength(tooShort), null);
  assert.equal(validatePasswordStrength(justRight), null);

  const tooLong = "a".repeat(PASSWORD_MAX_LENGTH + 1);
  const longestAllowed = "a".repeat(PASSWORD_MAX_LENGTH);

  assert.notEqual(validatePasswordStrength(tooLong), null);
  assert.equal(validatePasswordStrength(longestAllowed), null);
});

test("the minimum is at least what the pre-v3.0 flows accepted", () => {
  // The old routes disagreed with each other — 6 in three of them, 8 in a
  // fourth — and the reset flow enforced nothing at all. Whatever this value
  // becomes, it must never regress below the strongest limit that already
  // existed, or an upgrade would quietly weaken the policy.
  assert.ok(
    PASSWORD_MIN_LENGTH >= 8,
    `minimum ${PASSWORD_MIN_LENGTH} is weaker than the 8 one route already required`
  );
});

test("the policy module stays free of server-only imports", async () => {
  // validations.ts and these tests both import it, and both run outside the
  // Next.js server bundle. Adding `server-only` here breaks three unrelated
  // test files with a module-resolution error that looks nothing like the
  // cause, which is exactly what happened once already.
  const source = await import("node:fs/promises").then((fs) =>
    fs.readFile("src/lib/password-policy.ts", "utf8")
  );
  // Match the import statement, not the substring — the file explains in a
  // comment why it avoids server-only, and that mention is not a violation.
  assert.ok(
    !/^\s*import\s+["']server-only["']/m.test(source),
    "password-policy.ts must not import server-only"
  );
});
