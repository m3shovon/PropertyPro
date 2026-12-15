/**
 * PropertyPro - Public marketing site API
 *
 * The write path behind /dashboard/public-site: the page switches, the
 * redirect targets, and every string the home / properties / property-detail /
 * contact pages render. Stored on the SystemSettingsNew singleton
 * (`publicSite`) and consumed everywhere through getPublicSiteConfig() /
 * resolvePublicSiteConfig().
 *
 * It lives at /api/public-site rather than under /api/settings because the
 * module owns its own settings screen; nothing about the marketing site is
 * reachable from the general settings area.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import SystemSettingsNew, {
  ISystemSettingsNew,
} from "@/models/SystemSettingsNew";
import {
  publicSiteConfigSchema,
  PUBLIC_SITE_CONFIG_SECTIONS,
  validateSchema,
} from "@/lib/validations";
import { resolvePublicSiteConfig } from "@/lib/public-site/content";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";

/**
 * Any-of, which is the wrapper's default. `system_settings` is the fallback
 * grant so that a custom admin role built before this module existed keeps
 * working — it cannot possibly carry public_site_management yet, and locking
 * those roles out of a screen they can see in the sidebar would be a worse
 * failure than being slightly generous here.
 */
const PUBLIC_SITE_PERMISSIONS = ["public_site_management", "system_settings"];

type PublicSiteSection = (typeof PUBLIC_SITE_CONFIG_SECTIONS)[number];

/**
 * The stored value as a plain object. `settings.publicSite` is a tree of
 * mongoose subdocuments; spreading those into the merge below would carry
 * their internals along with the content and write them back out.
 */
function storedPublicSite(
  settings: ISystemSettingsNew
): Record<string, unknown> {
  const raw = settings.publicSite;
  if (!raw) return {};
  return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
}

/**
 * Merge an incoming deep partial over what is already stored. Objects merge
 * key by key, so the contact editor posting only its own slice cannot wipe the
 * FAQ; arrays and primitives replace wholesale, which is the rule
 * resolvePublicSiteConfig() applies too — an admin who deleted the third FAQ
 * row must not have the previous save hand it back.
 *
 * Safe to build with plain assignment because zod has already stripped every
 * key the schema does not name, `__proto__` included.
 */
function mergeStoredConfig(base: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return patch;
  }

  const source =
    base && typeof base === "object" && !Array.isArray(base)
      ? (base as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = { ...source };

  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    // An absent key means "not edited here", never "clear this".
    if (value === undefined) continue;
    merged[key] = mergeStoredConfig(merged[key], value);
  }

  return merged;
}

// ============================================================================
// GET /api/public-site - fully resolved config for the editors
// ============================================================================
export const GET = withPermissionAndDB(PUBLIC_SITE_PERMISSIONS)(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      // Read the row directly. Equivalent to getPublicSiteConfig(true) now that
      // the service holds nothing across requests, but it reuses the settings
      // document already fetched above rather than issuing a second findOne.
      return createSuccessResponse({
        config: resolvePublicSiteConfig(settings.publicSite),
      });
    } catch (error) {
      console.error("GET /api/public-site error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/public-site - save a deep partial of the config
// ============================================================================
export const PUT = withPermissionAndDB(PUBLIC_SITE_PERMISSIONS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();

      const validation = validateSchema(publicSiteConfigSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const auditBefore = resolvePublicSiteConfig(settings.publicSite);

      // Merge over the CURRENT stored value first: the incoming body is one
      // editor's slice, and resolving it on its own would reset every section
      // it did not mention back to the shipped defaults.
      const merged = mergeStoredConfig(
        storedPublicSite(settings),
        validation.data
      );

      // Store the RESOLVED tree rather than the raw merge. The row then always
      // holds a complete, already-clamped config: what the admin sees in the
      // editor is what is on disk, and a later release changing a default
      // cannot silently rewrite copy they have signed off on.
      const normalized = resolvePublicSiteConfig(merged);

      settings.publicSite = normalized;
      settings.markModified("publicSite");
      settings.updatedBy = user.id as any;
      await settings.save();

      await auditSystemSettingsChange({
        section: "public-site",
        user: { id: user.id, email: user.email },
        request,
        before: auditBefore as unknown as Record<string, unknown>,
        after: normalized as unknown as Record<string, unknown>,
      });

      // Header, footer and page copy all render inside the root layout's
      // tree, so a save has to drop the whole route cache — revalidating a
      // single path would leave the old wordmark on every other page.
      revalidatePath("/", "layout");

      // Re-read rather than echoing `normalized`: the response is then what
      // actually round-tripped through mongoose, so a field the schema quietly
      // dropped shows up in the editor instead of only on the live site.
      const resolved = await getPublicSiteConfig(true);

      return createSuccessResponse(
        { config: resolved },
        "Public site settings saved successfully"
      );
    } catch (error) {
      console.error("PUT /api/public-site error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// POST /api/public-site - { action: "reset", section?: keyof PublicSiteConfig }
// ============================================================================
export const POST = withPermissionAndDB(PUBLIC_SITE_PERMISSIONS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = (await request.json()) as {
        action?: unknown;
        section?: unknown;
      };

      if (body?.action !== "reset") {
        return createErrorResponse(
          'Unsupported action. Expected { action: "reset" }',
          400
        );
      }

      const section = body?.section;
      if (
        section !== undefined &&
        !(PUBLIC_SITE_CONFIG_SECTIONS as string[]).includes(section as string)
      ) {
        const known = PUBLIC_SITE_CONFIG_SECTIONS.join(", ");
        return createErrorResponse(
          `Unknown section. Expected one of: ${known}`,
          400
        );
      }

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const auditBefore = resolvePublicSiteConfig(settings.publicSite);

      // Reset by REMOVING what is stored rather than by writing the defaults
      // back. The section is then genuinely unconfigured again, so it tracks
      // whatever ships in DEFAULT_PUBLIC_SITE_CONFIG instead of pinning
      // today's copy into the row a second time.
      if (section) {
        const stored = storedPublicSite(settings);
        delete stored[section as PublicSiteSection];
        settings.publicSite = stored as ISystemSettingsNew["publicSite"];
      } else {
        // set() with undefined is what produces a real $unset; assigning it
        // leaves an empty object behind.
        settings.set("publicSite", undefined);
      }

      settings.markModified("publicSite");
      settings.updatedBy = user.id as any;
      await settings.save();

      const resolved = await getPublicSiteConfig(true);

      await auditSystemSettingsChange({
        section: "public-site",
        user: { id: user.id, email: user.email },
        request,
        before: auditBefore as unknown as Record<string, unknown>,
        after: resolved as unknown as Record<string, unknown>,
      });

      revalidatePath("/", "layout");

      return createSuccessResponse(
        { config: resolved },
        section
          ? `Reset "${section}" to the shipped defaults`
          : "Reset the public site to the shipped defaults"
      );
    } catch (error) {
      console.error("POST /api/public-site error:", error);
      return handleApiError(error);
    }
  }
);
