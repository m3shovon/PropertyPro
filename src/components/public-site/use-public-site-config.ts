"use client";

/**
 * PropertyPro - Public site config client hook
 *
 * The ONE place the admin module talks to /api/public-site. Every editor page
 * goes through here rather than fetching for itself, because the save path has
 * two rules that are easy to get wrong once they are copy-pasted six times:
 *
 *   1. A PUT body is a DEEP PARTIAL. An editor posts only the sections it owns;
 *      posting the whole config would make the contact editor re-save (and
 *      potentially clobber) FAQ copy someone else is editing in another tab.
 *   2. The response is the SERVER's resolved config, and it wins. The resolver
 *      trims strings, clamps the listing count and drops rows whose required
 *      field is blank, so echoing the local draft back into state would leave
 *      the editor showing a value the site is not rendering.
 *
 * usePublicSiteDraft() sits on top for the section editors: load, hold an
 * editable copy of a few top-level sections, track dirty against the last
 * saved snapshot, save just those sections, discard back to it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { PublicSiteConfig } from "@/lib/public-site/content";

/** Top-level groups: what a reset may target and what an editor may own. */
export type PublicSiteSection = keyof PublicSiteConfig;

/**
 * The sections that are objects. `enabled` and the two redirect paths are
 * scalars, so patchSection() — which shallow-merges into a section — cannot
 * apply to them, and the type says so rather than failing at runtime.
 */
export type PublicSiteObjectSection = {
  [K in PublicSiteSection]: PublicSiteConfig[K] extends object ? K : never;
}[PublicSiteSection];

/**
 * Arrays are deliberately NOT descended into: the API and the resolver both
 * replace an array wholesale, so a partial row would be read as the whole row
 * and silently blank out the fields it omitted.
 */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** The shape a PUT accepts — every level optional, arrays whole. */
export type PublicSiteConfigPatch = DeepPartial<PublicSiteConfig>;

export interface SaveOptions {
  /** Replaces the server's own success message in the toast. */
  successMessage?: string;
  /** Suppresses the success toast — for toggles that show their own state. */
  silent?: boolean;
}

export interface UsePublicSiteConfigResult {
  /** null until the first load lands, or if it failed. */
  config: PublicSiteConfig | null;
  /**
   * Escape hatch for optimistic UI (the overview's switches). Anything that
   * edits copy should use usePublicSiteDraft instead — writing straight to
   * `config` makes "unsaved changes" impossible to detect.
   */
  setConfig: React.Dispatch<React.SetStateAction<PublicSiteConfig | null>>;
  loading: boolean;
  saving: boolean;
  /** Load/save failure text, already toasted. Kept for inline display. */
  error: string | null;
  /** true on success; callers roll back optimistic state on false. */
  save: (
    patch: PublicSiteConfigPatch,
    options?: SaveOptions,
  ) => Promise<boolean>;
  /** Drops the stored value for one section (or all of them) back to defaults. */
  resetSection: (section?: PublicSiteSection) => Promise<boolean>;
  reload: () => Promise<void>;
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function usePublicSiteConfig(): UsePublicSiteConfigResult {
  const [config, setConfig] = useState<PublicSiteConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guards the setState-after-unmount warning when an admin navigates between
  // editors while a request is still in flight.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      setLoading(true);
      const response = await fetch("/api/public-site", {
        cache: "no-store",
        credentials: "include",
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Failed to load public site settings");
      }
      if (!mounted.current) return;
      setConfig((json?.data ?? json).config as PublicSiteConfig);
      setError(null);
    } catch (caught) {
      const text = messageFrom(caught, "Failed to load public site settings");
      if (mounted.current) setError(text);
      toast.error(text);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const save = useCallback(
    async (patch: PublicSiteConfigPatch, options?: SaveOptions) => {
      try {
        setSaving(true);
        const response = await fetch("/api/public-site", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(patch),
        });
        const json = await response.json();
        if (!response.ok) {
          throw new Error(json?.error || "Failed to save public site settings");
        }
        if (mounted.current) {
          setConfig((json?.data ?? json).config as PublicSiteConfig);
          setError(null);
        }
        if (!options?.silent) {
          toast.success(
            options?.successMessage || json?.message || "Changes saved",
          );
        }
        return true;
      } catch (caught) {
        const text = messageFrom(caught, "Failed to save public site settings");
        if (mounted.current) setError(text);
        toast.error(text);
        return false;
      } finally {
        if (mounted.current) setSaving(false);
      }
    },
    [],
  );

  const resetSection = useCallback(async (section?: PublicSiteSection) => {
    try {
      setSaving(true);
      const response = await fetch("/api/public-site", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "reset", section }),
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Failed to reset to defaults");
      }
      if (mounted.current) {
        setConfig((json?.data ?? json).config as PublicSiteConfig);
        setError(null);
      }
      toast.success(json?.message || "Reset to the shipped defaults");
      return true;
    } catch (caught) {
      const text = messageFrom(caught, "Failed to reset to defaults");
      if (mounted.current) setError(text);
      toast.error(text);
      return false;
    } finally {
      if (mounted.current) setSaving(false);
    }
  }, []);

  return {
    config,
    setConfig,
    loading,
    saving,
    error,
    save,
    resetSection,
    reload,
  };
}

// ---------------------------------------------------------------------------
// Section drafts
// ---------------------------------------------------------------------------

export interface UsePublicSiteDraftResult<K extends PublicSiteSection> {
  /** The full resolved config, for cross-section context (e.g. page toggles). */
  config: PublicSiteConfig | null;
  /** Editable copy of the requested sections; null until loaded. */
  draft: Pick<PublicSiteConfig, K> | null;
  /** Replace one section, by value or by updater. */
  setSection: <S extends K>(
    section: S,
    value:
      | PublicSiteConfig[S]
      | ((current: PublicSiteConfig[S]) => PublicSiteConfig[S]),
  ) => void;
  /** Shallow-merge fields into one section — the common case in a form. */
  patchSection: <S extends K & PublicSiteObjectSection>(
    section: S,
    patch: Partial<PublicSiteConfig[S]>,
  ) => void;
  dirty: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  /** PUTs exactly the owned sections. No-ops (and returns true) when clean. */
  save: (options?: SaveOptions) => Promise<boolean>;
  /** Back to the last saved snapshot, without touching the server. */
  discard: () => void;
  resetSection: (section?: PublicSiteSection) => Promise<boolean>;
  reload: () => Promise<void>;
}

/**
 * Own a slice of the config in an editor page.
 *
 * @param sections top-level keys this editor is responsible for. Pass every
 *   key the page can change — the save posts precisely these, so a section
 *   left out of the list is a field that silently never persists.
 *
 * The list is turned into a string before it is used as a dependency: editors
 * write it inline (`usePublicSiteDraft(["brand", "nav", "footer"])`), which is
 * a fresh array identity on every render and would otherwise reset the draft —
 * and the admin's in-progress edits — on each keystroke.
 */
export function usePublicSiteDraft<K extends PublicSiteSection>(
  sections: readonly K[],
  /**
   * What to PUT for a draft. Defaults to the owned sections verbatim. Pass one
   * when TWO screens share a top-level section — the home editor and the FAQ
   * editor both own `home` — so each posts only the sub-sections it edits.
   * Without it, a screen holding a load-time copy of its sibling's copy replays
   * that stale copy over the sibling's newer save (arrays replace wholesale in
   * the API's merge), silently reverting it with no conflict error.
   */
  buildPatch?: (draft: Pick<PublicSiteConfig, K>) => PublicSiteConfigPatch,
): UsePublicSiteDraftResult<K> {
  const {
    config,
    loading,
    saving,
    error,
    save: saveConfig,
    resetSection,
    reload,
  } = usePublicSiteConfig();

  const sectionKey = sections.join("|");

  // The last saved value of the owned sections, and its snapshot. Both are
  // recomputed only when the server hands back a new config, which is what
  // makes "dirty" mean "differs from what is stored" rather than "differs from
  // whatever the previous render happened to hold".
  const saved = useMemo(() => {
    if (!config) return null;
    const keys = sectionKey.split("|") as K[];
    const picked = {} as Pick<PublicSiteConfig, K>;
    for (const key of keys) picked[key] = config[key];
    return picked;
  }, [config, sectionKey]);

  const savedSnapshot = useMemo(() => JSON.stringify(saved), [saved]);

  const [draft, setDraft] = useState<Pick<PublicSiteConfig, K> | null>(null);

  useEffect(() => {
    // Deep-cloned: the draft is edited in place by the field components (via
    // spreads that stop at the level being changed), and handing them the same
    // nested objects the resolved config holds would let a nested edit show up
    // in `saved` too, making the page look permanently clean.
    setDraft(
      saved ? (JSON.parse(savedSnapshot) as Pick<PublicSiteConfig, K>) : null,
    );
  }, [saved, savedSnapshot]);

  const dirty = useMemo(
    () => draft !== null && JSON.stringify(draft) !== savedSnapshot,
    [draft, savedSnapshot],
  );

  const setSection = useCallback<UsePublicSiteDraftResult<K>["setSection"]>(
    (section, value) => {
      setDraft((current) => {
        if (!current) return current;
        const next =
          typeof value === "function"
            ? (
                value as (
                  currentValue: PublicSiteConfig[typeof section],
                ) => PublicSiteConfig[typeof section]
              )(current[section])
            : value;
        return { ...current, [section]: next };
      });
    },
    [],
  );

  const patchSection = useCallback<UsePublicSiteDraftResult<K>["patchSection"]>(
    (section, patch) => {
      setDraft((current) =>
        current
          ? { ...current, [section]: { ...current[section], ...patch } }
          : current,
      );
    },
    [],
  );

  // Held in a ref for the same reason `sections` is joined into a string:
  // editors pass an inline arrow, a fresh identity on every render, and taking
  // it as a dependency would churn save()'s identity on each keystroke.
  const buildPatchRef = useRef(buildPatch);
  buildPatchRef.current = buildPatch;

  const save = useCallback(
    async (options?: SaveOptions) => {
      if (!draft) return false;
      const patch = buildPatchRef.current
        ? buildPatchRef.current(draft)
        : (draft as PublicSiteConfigPatch);
      return saveConfig(patch, options);
    },
    [draft, saveConfig],
  );

  const discard = useCallback(() => {
    setDraft(
      saved ? (JSON.parse(savedSnapshot) as Pick<PublicSiteConfig, K>) : null,
    );
  }, [saved, savedSnapshot]);

  return {
    config,
    draft,
    setSection,
    patchSection,
    dirty,
    loading,
    saving,
    error,
    save,
    discard,
    resetSection,
    reload,
  };
}
