/**
 * PropertyPro - Payment Gateway Settings API
 *
 * Admin-only endpoints to read and update the payment gateway credentials
 * stored in the database (SystemSettingsNew.paymentGateways). When a gateway is
 * enabled, its DB credentials take priority over environment variables for all
 * payment processing. Secret values are never returned to the client.
 *
 * The set of gateways and their fields is driven entirely by the registry in
 * src/lib/payments/gateway-registry.ts, so adding a gateway needs no changes here.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import SystemSettingsNew from "@/models/SystemSettingsNew";
import {
  PAYMENT_GATEWAYS,
  getGatewayDef,
  getRequiredFieldKeys,
  type GatewayId,
} from "@/lib/payments/gateway-registry";
import {
  getGatewayConfig,
  getEnvCredentials,
  clearPaymentConfigCache,
} from "@/lib/services/payment-config.service";
import {
  getGatewayCredentialFormatError,
  hasRequiredDatabaseCredentials,
  isGatewayReady,
  isPrimaryGatewaySelectionValid,
} from "@/lib/payments/gateway-readiness";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";

// Browser-safe view of one gateway: text values inline, secrets as booleans.
function serializeGateway(providerId: GatewayId, dbGateway: any) {
  const def = getGatewayDef(providerId)!;
  const out: Record<string, any> = { enabled: !!dbGateway?.enabled };
  const secretSet: Record<string, boolean> = {};
  for (const field of def.fields) {
    if (field.type === "secret") {
      secretSet[field.key] = !!dbGateway?.[field.key];
    } else {
      out[field.key] = dbGateway?.[field.key] || "";
    }
  }
  out.secretSet = secretSet;
  return out;
}

function envConfigured(providerId: GatewayId): boolean {
  const creds = getEnvCredentials(providerId);
  return hasRequiredDatabaseCredentials(providerId, creds);
}

/**
 * A gateway is ready when its selected credential source has every required
 * value. The existing `enabled` field selects database credentials; when it is
 * false the gateway intentionally falls back to environment credentials.
 */
function gatewayReadyForSettings(settings: any, providerId: GatewayId): boolean {
  const gateway = settings?.paymentGateways?.[providerId];
  return isGatewayReady(providerId, {
    useDatabase: !!gateway?.enabled,
    databaseValues: gateway,
    environmentConfigured: envConfigured(providerId),
  });
}

async function buildResponse(settings: any) {
  const gateways: Record<string, any> = {};
  const active: Record<string, any> = {};
  const env: Record<string, any> = {};

  for (const def of PAYMENT_GATEWAYS) {
    const dbGateway = settings?.paymentGateways?.[def.id];
    gateways[def.id] = serializeGateway(def.id, dbGateway);
    const resolved = await getGatewayConfig(def.id, true);
    active[def.id] = {
      source: resolved.source,
      configured: resolved.configured,
    };
    env[def.id] = { configured: envConfigured(def.id) };
  }

  return {
    defaultProvider: settings?.paymentGateways?.defaultProvider || "stripe",
    gateways,
    active,
    env,
  };
}

// ============================================================================
// GET /api/settings/payment - read gateway settings + active source
// ============================================================================
export const GET = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }
      return createSuccessResponse(await buildResponse(settings));
    } catch (error) {
      console.error("GET /api/settings/payment error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/settings/payment - update gateway credentials
// ============================================================================
export const PUT = withPermissionAndDB("system_settings")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();
      const incoming = body?.gateways ?? {};

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      // Secret-masked snapshot for the audit trail (never raw credentials)
      const snapshotGateways = (current: any): Record<string, unknown> => {
        const snapshot: Record<string, unknown> = {
          defaultProvider:
            current.paymentGateways?.defaultProvider || "stripe",
        };
        for (const def of PAYMENT_GATEWAYS) {
          snapshot[def.id] = serializeGateway(
            def.id,
            current.paymentGateways?.[def.id]
          );
        }
        return snapshot;
      };
      const auditBefore = snapshotGateways(settings);

      for (const def of PAYMENT_GATEWAYS) {
        const patch = incoming[def.id];
        if (!patch) continue; // gateway not present in this submission

        const existing = (settings.paymentGateways?.[def.id] ?? {}) as Record<
          string,
          string | boolean | undefined
        >;
        const wantsEnabled = !!patch.enabled;

        // Resolve the final value of every field (secrets keep stored value
        // when left blank, mirroring the SMTP password behaviour).
        const resolved: Record<string, string> = {};
        for (const field of def.fields) {
          const submitted = patch[field.key];
          const existingFieldValue = existing[field.key];
          const storedValue =
            typeof existingFieldValue === "string" ? existingFieldValue : "";
          if (field.type === "secret") {
            resolved[field.key] =
              typeof submitted === "string" && submitted.length > 0
                ? submitted
                : storedValue;
          } else {
            resolved[field.key] =
              typeof submitted === "string"
                ? submitted.trim()
                : storedValue;
          }
        }

        // Guard rails when enabling a gateway.
        if (wantsEnabled) {
          if (!def.implemented) {
            return createErrorResponse(
              `${def.name} is not available yet and cannot be enabled.`,
              400
            );
          }
          const missing = getRequiredFieldKeys(def.id).filter(
            (k) => !resolved[k]
          );
          if (missing.length > 0) {
            const labels = missing.map(
              (k) => def.fields.find((f) => f.key === k)?.label || k
            );
            return createErrorResponse(
              `Cannot enable ${def.name}: missing ${labels.join(", ")}`,
              400
            );
          }

          const invalid = def.fields
            .map((field) => ({
              label: field.label,
              error: getGatewayCredentialFormatError(
                def.id,
                field.key,
                resolved[field.key]
              ),
            }))
            .filter((field) => field.error);
          if (invalid.length > 0) {
            return createErrorResponse(
              `Cannot use ${def.name} database credentials: ${invalid
                .map((field) => `${field.label} — ${field.error}`)
                .join(" ")}`,
              400
            );
          }
        }

        // Persist using dot paths so missing nested objects are created.
        settings.set(`paymentGateways.${def.id}.enabled`, wantsEnabled);
        for (const field of def.fields) {
          settings.set(
            `paymentGateways.${def.id}.${field.key}`,
            resolved[field.key]
          );
        }
      }

      // Primary provider must be a known, implemented gateway. When at least
      // one gateway is ready, prevent saving a primary provider whose selected
      // credential source is incomplete.
      if (typeof body.defaultProvider === "string") {
        const target = getGatewayDef(body.defaultProvider);
        if (!target || !target.implemented) {
          return createErrorResponse("Invalid default gateway", 400);
        }

        const readyGateways = PAYMENT_GATEWAYS.filter(
          (gateway) =>
            gateway.implemented && gatewayReadyForSettings(settings, gateway.id)
        );
        if (
          !isPrimaryGatewaySelectionValid(
            target.id,
            readyGateways.map((gateway) => gateway.id)
          )
        ) {
          return createErrorResponse(
            `${target.name} is not ready using its selected credential source. Choose a configured primary gateway.`,
            400
          );
        }
        settings.set("paymentGateways.defaultProvider", body.defaultProvider);
      }

      settings.updatedBy = user.id as any;
      await settings.save();

      // New credentials take effect on the next charge.
      clearPaymentConfigCache();

      await auditSystemSettingsChange({
        section: "payment",
        user: { id: user.id, email: user.email },
        request,
        before: auditBefore,
        after: snapshotGateways(settings),
      });

      return createSuccessResponse({
        ...(await buildResponse(settings)),
        message: "Payment settings saved successfully",
      });
    } catch (error) {
      console.error("PUT /api/settings/payment error:", error);
      return handleApiError(error);
    }
  }
);
