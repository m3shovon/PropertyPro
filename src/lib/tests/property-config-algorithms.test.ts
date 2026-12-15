import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILT_IN_PROPERTY_TYPES,
  BUILT_IN_UNIT_TYPES,
  DEFAULT_AMENITIES,
  enabledTypeValues,
  formatVocabularyLabel,
  isEnabledType,
  resolvePropertyConfiguration,
  resolveTypeLabel,
  slugifyVocabularyValue,
} from "@/lib/properties/property-config";

test("unconfigured store resolves to every built-in enabled plus defaults", () => {
  const config = resolvePropertyConfiguration(undefined);

  assert.deepEqual(
    config.propertyTypes.map((t) => t.value),
    BUILT_IN_PROPERTY_TYPES.map((t) => t.value)
  );
  assert.ok(config.propertyTypes.every((t) => t.enabled && t.builtIn));
  assert.deepEqual(
    config.unitTypes.map((t) => t.value),
    BUILT_IN_UNIT_TYPES.map((t) => t.value)
  );
  assert.equal(config.amenities.length, DEFAULT_AMENITIES.length);
  assert.equal(config.unitDefaults.unitType, "apartment");
  assert.equal(config.unitDefaults.rentAmount, 1000);
  assert.equal(config.defaultCountry, "United States");
});

test("stored config keeps custom types, disabled built-ins, and re-appends missing built-ins", () => {
  const config = resolvePropertyConfiguration({
    propertyTypes: [
      { value: "apartment", label: "Apartment", enabled: false },
      // Lying builtIn flag must be recomputed from the built-in set
      { value: "warehouse", label: "Warehouse", builtIn: true, enabled: true },
    ],
  });

  const apartment = config.propertyTypes.find((t) => t.value === "apartment");
  assert.equal(apartment?.enabled, false);
  assert.equal(apartment?.builtIn, true);

  const warehouse = config.propertyTypes.find((t) => t.value === "warehouse");
  assert.equal(warehouse?.builtIn, false);
  assert.equal(warehouse?.enabled, true);

  // house/condo/... were not stored but must still exist
  for (const builtIn of BUILT_IN_PROPERTY_TYPES) {
    assert.ok(config.propertyTypes.some((t) => t.value === builtIn.value));
  }
});

test("a config with zero enabled types falls back to enabling built-ins", () => {
  const config = resolvePropertyConfiguration({
    unitTypes: BUILT_IN_UNIT_TYPES.map((t) => ({ ...t, enabled: false })),
  });

  assert.ok(config.unitTypes.some((t) => t.enabled));
  assert.ok(enabledTypeValues(config.unitTypes).length > 0);
});

test("duplicate and malformed type entries are dropped", () => {
  const config = resolvePropertyConfiguration({
    propertyTypes: [
      { value: "Loft Space!", label: "Loft Space", enabled: true },
      { value: "loft_space", label: "Duplicate", enabled: false },
      { value: "", label: "Empty" },
      null,
      "garbage",
    ],
  });

  const lofts = config.propertyTypes.filter((t) => t.value === "loft_space");
  assert.equal(lofts.length, 1);
  assert.equal(lofts[0].label, "Loft Space");
  assert.equal(lofts[0].enabled, true);
});

test("default unit type falls back to an enabled type when disabled", () => {
  const config = resolvePropertyConfiguration({
    unitTypes: [
      { value: "apartment", label: "Apartment", enabled: false },
      { value: "studio", label: "Studio", enabled: true },
    ],
    unitDefaults: { unitType: "apartment" },
  });

  assert.equal(config.unitDefaults.unitType, "studio");
});

test("unit defaults are clamped into schema ranges", () => {
  const config = resolvePropertyConfiguration({
    unitDefaults: {
      bedrooms: -5,
      bathrooms: 99,
      squareFootage: 10,
      rentAmount: 999999,
      securityDeposit: "not-a-number",
    },
  });

  assert.equal(config.unitDefaults.bedrooms, 0);
  assert.equal(config.unitDefaults.bathrooms, 20);
  assert.equal(config.unitDefaults.squareFootage, 50);
  assert.equal(config.unitDefaults.rentAmount, 100000);
  assert.equal(config.unitDefaults.securityDeposit, 1000);
});

test("amenities: missing uses defaults, explicit empty stays empty, bad categories become Other", () => {
  assert.equal(
    resolvePropertyConfiguration({}).amenities.length,
    DEFAULT_AMENITIES.length
  );
  assert.equal(
    resolvePropertyConfiguration({ amenities: [] }).amenities.length,
    0
  );

  const config = resolvePropertyConfiguration({
    amenities: [
      { name: "Rooftop Deck", category: "Skyline" },
      { name: "rooftop deck", category: "Outdoor" }, // case-insensitive dupe
      { name: "  ", category: "Other" },
    ],
  });
  assert.equal(config.amenities.length, 1);
  assert.equal(config.amenities[0].category, "Other");
});

test("slugify and label formatting round-trip sensibly", () => {
  assert.equal(slugifyVocabularyValue("Co-working Space!"), "co_working_space");
  assert.equal(slugifyVocabularyValue("  Tiny Home  "), "tiny_home");
  assert.equal(formatVocabularyLabel("co_working_space"), "Co Working Space");
  assert.ok(slugifyVocabularyValue("x".repeat(100)).length <= 30);
});

test("isEnabledType normalizes case and resolveTypeLabel never leaks raw keys", () => {
  const options = [
    { value: "apartment", label: "Apartment", builtIn: true, enabled: true },
    { value: "warehouse", label: "Big Warehouse", builtIn: false, enabled: true },
  ];

  assert.equal(isEnabledType(options, "Apartment"), true);
  assert.equal(isEnabledType(options, "warehouse"), true);
  assert.equal(isEnabledType(options, "castle"), false);

  const translate = (key: string, opts?: { defaultValue?: string }) =>
    opts?.defaultValue ?? key; // mimic t() missing-key fallback behavior

  // Custom type: configured label wins without consulting i18n
  assert.equal(
    resolveTypeLabel(options, "warehouse", translate, "properties.type."),
    "Big Warehouse"
  );
  // Built-in: goes through i18n with configured label as defaultValue
  assert.equal(
    resolveTypeLabel(options, "apartment", translate, "properties.type."),
    "Apartment"
  );
  // Unknown legacy value: formatted slug, never "properties.type.castle"
  assert.equal(
    resolveTypeLabel(options, "old_castle", translate, "properties.type."),
    "Old Castle"
  );
});
