import {
  getGatewayDef,
  type GatewayId,
} from "@/lib/payments/gateway-registry";

export interface GatewayCredentialSelection {
  useDatabase: boolean;
  databaseValues?: Record<string, unknown>;
  storedSecrets?: Record<string, boolean>;
  environmentConfigured: boolean;
}

const credentialFormats: Partial<
  Record<
    GatewayId,
    Record<string, { pattern: RegExp; message: string }>
  >
> = {
  stripe: {
    publishableKey: {
      pattern: /^pk_(?:test|live)_/,
      message: "Use a Stripe key beginning with pk_test_ or pk_live_.",
    },
    secretKey: {
      pattern: /^sk_(?:test|live)_/,
      message: "Use a Stripe key beginning with sk_test_ or sk_live_.",
    },
    webhookSecret: {
      pattern: /^whsec_/,
      message: "Stripe webhook secrets begin with whsec_.",
    },
  },
  razorpay: {
    keyId: {
      pattern: /^rzp_(?:test|live)_/,
      message: "Use a Razorpay key beginning with rzp_test_ or rzp_live_.",
    },
  },
  paystack: {
    publicKey: {
      pattern: /^pk_(?:test|live)_/,
      message: "Use a Paystack key beginning with pk_test_ or pk_live_.",
    },
    secretKey: {
      pattern: /^sk_(?:test|live)_/,
      message: "Use a Paystack key beginning with sk_test_ or sk_live_.",
    },
  },
};

export function getGatewayCredentialFormatError(
  providerId: GatewayId,
  fieldKey: string,
  value: unknown
): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const rule = credentialFormats[providerId]?.[fieldKey];
  return rule && !rule.pattern.test(value.trim()) ? rule.message : null;
}

/** True when every required DB credential is entered or already stored. */
export function hasRequiredDatabaseCredentials(
  providerId: GatewayId,
  values: Record<string, unknown> | undefined,
  storedSecrets: Record<string, boolean> = {}
): boolean {
  const definition = getGatewayDef(providerId);
  if (!definition || !values) return false;

  return definition.fields
    .filter((field) => field.required)
    .every((field) => {
      const value = values[field.key];
      if (
        typeof value === "string" &&
        value.trim() &&
        !getGatewayCredentialFormatError(providerId, field.key, value)
      ) {
        return true;
      }
      return field.type === "secret" && !!storedSecrets[field.key];
    });
}

/** Resolve readiness using only the credential source selected by the admin. */
export function isGatewayReady(
  providerId: GatewayId,
  selection: GatewayCredentialSelection
): boolean {
  return selection.useDatabase
    ? hasRequiredDatabaseCredentials(
        providerId,
        selection.databaseValues,
        selection.storedSecrets
      )
    : selection.environmentConfigured;
}

/** No primary is required until at least one gateway is ready. */
export function isPrimaryGatewaySelectionValid(
  primaryProvider: string,
  readyProviders: readonly string[]
): boolean {
  return readyProviders.length === 0 || readyProviders.includes(primaryProvider);
}
