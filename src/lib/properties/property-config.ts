/**
 * PropertyPro - Property configuration vocabulary (pure, shared client+server)
 *
 * The admin-configurable catalogs behind the properties module: which property
 * and unit types are offered, the amenity quick-pick list, and the defaults
 * used when creating new units. The raw configuration is stored on the
 * SystemSettingsNew singleton (`propertyConfiguration`); EVERY reader goes
 * through resolvePropertyConfiguration(), which guarantees a usable shape no
 * matter what is (or isn't) stored:
 *   - built-in types always exist (they can be disabled, never deleted)
 *   - at least one property type and one unit type stay enabled
 *   - the default unit type is always one of the enabled unit types
 *
 * Stored documents keep whatever type value they were saved with — disabling
 * a type only removes it from the "offer" lists; route-level enforcement
 * rejects NEW usages, never re-saves of existing values.
 */

export const AMENITY_CATEGORIES = [
  "Kitchen",
  "Bathroom",
  "Living",
  "Bedroom",
  "Outdoor",
  "Parking",
  "Security",
  "Utilities",
  "Recreation",
  "Laundry",
  "Climate",
  "Other",
] as const;

export type AmenityCategory = (typeof AMENITY_CATEGORIES)[number];

export interface ConfigurableTypeOption {
  /** Stable lowercase slug persisted on documents (e.g. "apartment"). */
  value: string;
  /** Display label; built-ins may be overridden by i18n at render time. */
  label: string;
  /** Built-ins ship with the app and cannot be deleted, only disabled. */
  builtIn: boolean;
  enabled: boolean;
}

export interface ConfigurableAmenity {
  name: string;
  category: AmenityCategory;
}

export interface PropertyUnitDefaults {
  unitType: string;
  bedrooms: number;
  bathrooms: number;
  squareFootage: number;
  rentAmount: number;
  securityDeposit: number;
}

export interface PropertyConfiguration {
  propertyTypes: ConfigurableTypeOption[];
  unitTypes: ConfigurableTypeOption[];
  amenities: ConfigurableAmenity[];
  unitDefaults: PropertyUnitDefaults;
  defaultCountry: string;
}

export const MAX_TYPE_VALUE_LENGTH = 30;
export const MAX_TYPE_LABEL_LENGTH = 50;
export const MAX_CUSTOM_TYPES = 50;
export const MAX_AMENITIES = 100;

// Mirrors the PropertyType enum — the source set for built-in property types.
export const BUILT_IN_PROPERTY_TYPES: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: "apartment", label: "Apartment" },
  { value: "house", label: "House" },
  { value: "condo", label: "Condo" },
  { value: "townhouse", label: "Townhouse" },
  { value: "commercial", label: "Commercial" },
  { value: "office", label: "Office" },
  { value: "retail", label: "Retail" },
];

// Mirrors the historical embedded-unit type union.
export const BUILT_IN_UNIT_TYPES: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: "apartment", label: "Apartment" },
  { value: "house", label: "House" },
  { value: "studio", label: "Studio" },
  { value: "penthouse", label: "Penthouse" },
  { value: "loft", label: "Loft" },
  { value: "room", label: "Room" },
];

// The former hardcoded ESSENTIAL_AMENITIES_AND_FEATURES list from
// PropertyForm, with the categories its keyword-matcher used to assign.
export const DEFAULT_AMENITIES: ReadonlyArray<ConfigurableAmenity> = [
  { name: "Parking", category: "Parking" },
  { name: "In-Unit Laundry", category: "Laundry" },
  { name: "Central AC", category: "Climate" },
  { name: "Central Heating", category: "Climate" },
  { name: "Internet", category: "Utilities" },
  { name: "Furnished", category: "Living" },
  { name: "Hardwood Floors", category: "Living" },
  { name: "Dishwasher", category: "Kitchen" },
  { name: "Balcony/Patio", category: "Outdoor" },
  { name: "Walk-in Closets", category: "Bedroom" },
  { name: "Pets Allowed", category: "Other" },
  { name: "Pool", category: "Outdoor" },
  { name: "Fitness Center", category: "Recreation" },
  { name: "Elevator", category: "Other" },
  { name: "Storage", category: "Other" },
  { name: "Fireplace", category: "Living" },
];

export const DEFAULT_UNIT_DEFAULTS: PropertyUnitDefaults = {
  unitType: "apartment",
  bedrooms: 1,
  bathrooms: 1,
  squareFootage: 500,
  rentAmount: 1000,
  securityDeposit: 1000,
};

export const DEFAULT_COUNTRY = "United States";

/** Lowercase slug for a custom type value, matching built-in value style. */
export function slugifyVocabularyValue(label: string): string {
  return String(label ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_TYPE_VALUE_LENGTH);
}

/** Human-readable fallback label for a slug ("co_working" -> "Co Working"). */
export function formatVocabularyLabel(value: string): string {
  return String(value ?? "")
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function clampNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

function sanitizeTypeList(
  raw: unknown,
  builtIns: ReadonlyArray<{ value: string; label: string }>
): ConfigurableTypeOption[] {
  const builtInByValue = new Map(builtIns.map((item) => [item.value, item]));
  const seen = new Set<string>();
  const list: ConfigurableTypeOption[] = [];

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const value = slugifyVocabularyValue((entry as any).value ?? "");
      if (!value || seen.has(value)) continue;
      const builtIn = builtInByValue.has(value);
      const storedLabel = String((entry as any).label ?? "").trim();
      const label = (
        storedLabel ||
        builtInByValue.get(value)?.label ||
        formatVocabularyLabel(value)
      ).slice(0, MAX_TYPE_LABEL_LENGTH);
      seen.add(value);
      list.push({
        value,
        label,
        // Never trust the stored flag — membership in the built-in set is
        // what makes a type undeletable.
        builtIn,
        enabled: (entry as any).enabled !== false,
      });
    }
  }

  // Built-ins can be disabled but must always exist (documents may hold them).
  for (const builtIn of builtIns) {
    if (seen.has(builtIn.value)) continue;
    seen.add(builtIn.value);
    list.push({ ...builtIn, builtIn: true, enabled: true });
  }

  // The module cannot function with zero offered types; a broken config
  // falls back to offering every built-in rather than bricking the forms.
  if (!list.some((item) => item.enabled)) {
    for (const item of list) {
      if (item.builtIn) item.enabled = true;
    }
    if (!list.some((item) => item.enabled) && list.length > 0) {
      list[0].enabled = true;
    }
  }

  return list;
}

function sanitizeAmenities(raw: unknown): ConfigurableAmenity[] {
  // Missing means "never configured" (use defaults); an explicit empty array
  // is an admin's deliberate choice to offer no quick-pick amenities.
  if (!Array.isArray(raw)) return [...DEFAULT_AMENITIES];

  const seen = new Set<string>();
  const list: ConfigurableAmenity[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const name = String((entry as any).name ?? "")
      .trim()
      .slice(0, 100);
    if (!name) continue;
    const dedupeKey = name.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const category = (AMENITY_CATEGORIES as readonly string[]).includes(
      (entry as any).category
    )
      ? ((entry as any).category as AmenityCategory)
      : "Other";
    list.push({ name, category });
    if (list.length >= MAX_AMENITIES) break;
  }
  return list;
}

/**
 * Resolve whatever is stored (possibly nothing) into a complete, guaranteed
 * usable configuration. Pure — safe on both server and client.
 */
export function resolvePropertyConfiguration(
  raw?: unknown
): PropertyConfiguration {
  const source = raw && typeof raw === "object" ? (raw as any) : {};

  const propertyTypes = sanitizeTypeList(
    source.propertyTypes,
    BUILT_IN_PROPERTY_TYPES
  );
  const unitTypes = sanitizeTypeList(source.unitTypes, BUILT_IN_UNIT_TYPES);

  const rawDefaults =
    source.unitDefaults && typeof source.unitDefaults === "object"
      ? source.unitDefaults
      : {};
  const enabledUnitTypes = unitTypes.filter((item) => item.enabled);
  const requestedDefaultType = slugifyVocabularyValue(
    rawDefaults.unitType ?? DEFAULT_UNIT_DEFAULTS.unitType
  );
  const unitDefaults: PropertyUnitDefaults = {
    // The default must stay pickable: a disabled/unknown default falls back
    // to the first enabled unit type.
    unitType: enabledUnitTypes.some(
      (item) => item.value === requestedDefaultType
    )
      ? requestedDefaultType
      : (enabledUnitTypes[0]?.value ?? DEFAULT_UNIT_DEFAULTS.unitType),
    bedrooms: clampNumber(
      rawDefaults.bedrooms,
      0,
      20,
      DEFAULT_UNIT_DEFAULTS.bedrooms
    ),
    bathrooms: clampNumber(
      rawDefaults.bathrooms,
      0,
      20,
      DEFAULT_UNIT_DEFAULTS.bathrooms
    ),
    squareFootage: clampNumber(
      rawDefaults.squareFootage,
      50,
      50000,
      DEFAULT_UNIT_DEFAULTS.squareFootage
    ),
    rentAmount: clampNumber(
      rawDefaults.rentAmount,
      0,
      100000,
      DEFAULT_UNIT_DEFAULTS.rentAmount
    ),
    securityDeposit: clampNumber(
      rawDefaults.securityDeposit,
      0,
      50000,
      DEFAULT_UNIT_DEFAULTS.securityDeposit
    ),
  };

  const defaultCountry =
    String(source.defaultCountry ?? "")
      .trim()
      .slice(0, 100) || DEFAULT_COUNTRY;

  return {
    propertyTypes,
    unitTypes,
    amenities: sanitizeAmenities(source.amenities),
    unitDefaults,
    defaultCountry,
  };
}

export function enabledTypeValues(
  options: ReadonlyArray<ConfigurableTypeOption>
): string[] {
  return options
    .filter((option) => option.enabled)
    .map((option) => option.value);
}

export function isEnabledType(
  options: ReadonlyArray<ConfigurableTypeOption>,
  value: unknown
): boolean {
  const normalized = String(value ?? "").toLowerCase();
  return options.some(
    (option) => option.enabled && option.value === normalized
  );
}

/**
 * Display label for a type value: custom types use their configured label,
 * built-ins go through i18n with the configured label as fallback, and
 * unknown (legacy) values degrade to a readable formatted slug — never a raw
 * translation key.
 */
export function resolveTypeLabel(
  options: ReadonlyArray<ConfigurableTypeOption> | undefined,
  value: string,
  translate: (key: string, options?: { defaultValue?: string }) => string,
  translationKeyPrefix: string
): string {
  const option = options?.find((item) => item.value === value);
  if (option && !option.builtIn) return option.label;
  const fallback = option?.label ?? formatVocabularyLabel(value);
  return translate(`${translationKeyPrefix}${value}`, {
    defaultValue: fallback,
  });
}
