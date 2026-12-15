import assert from "node:assert/strict";
import test from "node:test";
import {
  getGatewayCredentialFormatError,
  hasRequiredDatabaseCredentials,
  isGatewayReady,
  isPrimaryGatewaySelectionValid,
} from "@/lib/payments/gateway-readiness";

test("environment-backed gateways are ready without selecting database credentials", () => {
  assert.equal(
    isGatewayReady("stripe", {
      useDatabase: false,
      environmentConfigured: true,
    }),
    true
  );
});

test("database source does not silently fall back to environment credentials", () => {
  assert.equal(
    isGatewayReady("stripe", {
      useDatabase: true,
      environmentConfigured: true,
      databaseValues: { publishableKey: "pk_test_example" },
    }),
    false
  );
});

test("stored secret values satisfy required masked database fields", () => {
  assert.equal(
    hasRequiredDatabaseCredentials(
      "stripe",
      { publishableKey: "pk_test_example", secretKey: "" },
      { secretKey: true }
    ),
    true
  );
});

test("known gateway key formats reject unrelated values", () => {
  assert.match(
    getGatewayCredentialFormatError(
      "stripe",
      "publishableKey",
      "admin@example.com"
    ) || "",
    /pk_test_/
  );
  assert.equal(
    getGatewayCredentialFormatError(
      "stripe",
      "publishableKey",
      "pk_test_example"
    ),
    null
  );
  assert.equal(
    hasRequiredDatabaseCredentials(
      "stripe",
      { publishableKey: "admin@example.com", secretKey: "" },
      { secretKey: true }
    ),
    false
  );
});

test("primary gateway must be one of the ready gateways when any are ready", () => {
  assert.equal(isPrimaryGatewaySelectionValid("paypal", ["stripe"]), false);
  assert.equal(isPrimaryGatewaySelectionValid("stripe", ["stripe"]), true);
  assert.equal(isPrimaryGatewaySelectionValid("stripe", []), true);
});
