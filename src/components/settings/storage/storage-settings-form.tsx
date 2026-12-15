"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Cloud,
  HardDrive,
  Loader2,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Globe,
  User as UserIcon,
  Check,
  PlugZap,
  Server,
  Droplet,
  Boxes,
  MapPin,
  Link2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { StorageSetupGuide } from "@/components/settings/storage/storage-setup-guide";
import { StorageSettingsSkeleton } from "@/components/settings/storage/storage-skeleton";
import { cn } from "@/lib/utils";
import {
  STORAGE_PROVIDERS,
  STORAGE_PROVIDER_LABELS,
  DEFAULT_STORAGE_PROVIDER,
  describeMissingCredentials,
  isSelectableProvider,
  type StorageProvider,
} from "@/lib/storage/types";

/** Credential fields, keyed the same way the API serialises them. */
interface CredentialForm {
  accountId: string;
  endpoint: string;
  region: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicUrl: string;
}

type ProviderForms = Record<StorageProvider, CredentialForm>;

interface StorageForm {
  provider: StorageProvider;
  maxFileSizeMB: number;
  providers: ProviderForms;
}

interface ActiveInfo {
  /** May be the legacy "local" on an install that has not switched yet. */
  provider: StorageProvider | "local";
  source: "database" | "environment";
  configured: boolean;
  missing: string[];
}

const EMPTY_CREDENTIALS: CredentialForm = {
  accountId: "",
  endpoint: "",
  region: "",
  bucketName: "",
  accessKeyId: "",
  secretAccessKey: "",
  publicUrl: "",
};

function emptyProviderForms(): ProviderForms {
  return Object.fromEntries(
    STORAGE_PROVIDERS.map((id) => [id, { ...EMPTY_CREDENTIALS }])
  ) as ProviderForms;
}

const DEFAULT_FORM: StorageForm = {
  provider: DEFAULT_STORAGE_PROVIDER,
  maxFileSizeMB: 10,
  providers: emptyProviderForms(),
};

/**
 * What each backend needs from the admin. Everything below is driven off this,
 * so the four providers cannot drift into four hand-maintained forms — and the
 * `required` flags mirror `describeMissingCredentials()` on the server.
 */
const PROVIDER_META: Record<
  StorageProvider,
  {
    icon: typeof Cloud;
    description: string;
    recommended?: boolean;
    fields: Array<{
      key: keyof CredentialForm;
      label: string;
      icon: typeof Cloud;
      placeholder: string;
      hint?: string;
      required?: boolean;
    }>;
  }
> = {
  cloudflare_r2: {
    icon: Cloud,
    description: "S3-compatible object storage with no egress fees.",
    recommended: true,
    fields: [
      {
        key: "accountId",
        label: "Account ID",
        icon: UserIcon,
        placeholder: "924f384d9fd38e98ac8a9c8ffa191232",
        hint: "Cloudflare Dashboard → R2 → Overview.",
        required: true,
      },
      {
        key: "bucketName",
        label: "Bucket Name",
        icon: HardDrive,
        placeholder: "my-bucket",
        required: true,
      },
      {
        key: "publicUrl",
        label: "Public URL / CDN",
        icon: Globe,
        placeholder: "https://pub-xxxxxxxx.r2.dev",
        hint: "Required. R2's own endpoint only answers signed requests, so files need a public bucket URL or custom domain to be viewable.",
        required: true,
      },
    ],
  },
  s3: {
    icon: Server,
    description: "Amazon S3, using a standard AWS region and access key.",
    fields: [
      {
        key: "region",
        label: "Region",
        icon: MapPin,
        placeholder: "us-east-1",
        hint: "The AWS region your bucket lives in.",
        required: true,
      },
      {
        key: "bucketName",
        label: "Bucket Name",
        icon: HardDrive,
        placeholder: "my-bucket",
        required: true,
      },
      {
        key: "publicUrl",
        label: "Public URL / CDN",
        icon: Globe,
        placeholder: "https://cdn.example.com",
        hint: "Optional. Leave blank to serve from the S3 bucket URL, or set your CloudFront domain.",
      },
    ],
  },
  digitalocean: {
    icon: Droplet,
    description: "DigitalOcean Spaces — pick the datacenter region.",
    fields: [
      {
        key: "region",
        label: "Region",
        icon: MapPin,
        placeholder: "nyc3",
        hint: "The Spaces datacenter slug: nyc3, fra1, sgp1, …",
        required: true,
      },
      {
        key: "bucketName",
        label: "Space Name",
        icon: HardDrive,
        placeholder: "my-space",
        required: true,
      },
      {
        key: "publicUrl",
        label: "Public URL / CDN",
        icon: Globe,
        placeholder: "https://my-space.nyc3.cdn.digitaloceanspaces.com",
        hint: "Optional. Set this to your Spaces CDN endpoint to serve files through the CDN.",
      },
    ],
  },
  minio: {
    icon: Boxes,
    description: "Self-hosted MinIO, or any other S3-compatible endpoint.",
    fields: [
      {
        key: "endpoint",
        label: "Endpoint URL",
        icon: Link2,
        placeholder: "https://minio.example.com",
        hint: "Full URL of your MinIO server, including scheme and port if non-standard.",
        required: true,
      },
      {
        key: "bucketName",
        label: "Bucket Name",
        icon: HardDrive,
        placeholder: "my-bucket",
        required: true,
      },
      {
        key: "region",
        label: "Region",
        icon: MapPin,
        placeholder: "us-east-1",
        hint: "Optional. MinIO ignores this unless it was configured with a region.",
      },
      {
        key: "publicUrl",
        label: "Public URL / CDN",
        icon: Globe,
        placeholder: "https://files.example.com",
        hint: "Optional. Leave blank and files are served from the endpoint above.",
      },
    ],
  },
  cloudinary: {
    icon: Cloud,
    description: "Cloudinary media hosting using Cloud Name, API Key, and API Secret.",
    fields: [
      {
        key: "bucketName",
        label: "Cloud Name",
        icon: HardDrive,
        placeholder: "dswc9uv8g",
        hint: "Cloudinary Console → Programmable Media → Dashboard → Cloud Name.",
        required: true,
      },
      {
        key: "publicUrl",
        label: "Custom Delivery URL",
        icon: Globe,
        placeholder: "https://res.cloudinary.com/your-cloud-name",
        hint: "Optional. Leave blank to serve from res.cloudinary.com/<cloud-name>.",
      },
    ],
  },
};

export function StorageSettingsForm() {
  const [form, setForm] = useState<StorageForm>(DEFAULT_FORM);
  const [hasSecret, setHasSecret] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState<ActiveInfo | null>(null);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const selected = form.provider;
  const credentials = form.providers[selected];
  const meta = PROVIDER_META[selected];
  const SelectedIcon = meta.icon;

  // The fields sit in one grid: the two credentials that name the bucket, then
  // the access key pair on its own row, then whatever is left — the public URL,
  // MinIO's optional region. Splitting on `required` instead of hand-placing
  // each provider keeps all four backends on the same three rows, and keeps the
  // key pair together rather than wrapping around a stray provider field.
  const leadingFields = meta.fields.filter(
    (field) => field.required && field.key !== "publicUrl"
  );
  const trailingFields = meta.fields.filter(
    (field) => !leadingFields.includes(field)
  );

  const setCredential = <K extends keyof CredentialForm>(
    key: K,
    value: CredentialForm[K]
  ) =>
    setForm((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [prev.provider]: { ...prev.providers[prev.provider], [key]: value },
      },
    }));

  /** One provider-declared field, rendered the same either side of the keys. */
  const renderField = (field: (typeof meta.fields)[number]) => {
    const FieldIcon = field.icon;
    return (
      <div key={field.key} className="space-y-2">
        <Label htmlFor={field.key} className="flex items-center gap-1.5">
          <FieldIcon className="h-3.5 w-3.5" /> {field.label}
          {!field.required && (
            <span className="text-xs font-normal text-muted-foreground">
              (optional)
            </span>
          )}
        </Label>
        <Input
          id={field.key}
          placeholder={field.placeholder}
          value={credentials[field.key]}
          onChange={(e) => setCredential(field.key, e.target.value)}
        />
        {field.hint && (
          <p className="text-xs text-muted-foreground">{field.hint}</p>
        )}
      </div>
    );
  };

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/settings/storage", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load settings");
      const data = json.data ?? json;
      const s = data.settings;

      const providers = emptyProviderForms();
      const secrets: Record<string, boolean> = {};
      for (const name of STORAGE_PROVIDERS) {
        const saved = s.providers?.[name] || {};
        providers[name] = {
          accountId: saved.accountId || "",
          endpoint: saved.endpoint || "",
          region: saved.region || "",
          bucketName: saved.bucketName || "",
          accessKeyId: saved.accessKeyId || "",
          // Never populated from the server — a blank field means "unchanged".
          secretAccessKey: "",
          publicUrl: saved.publicUrl || "",
        };
        secrets[name] = !!saved.hasSecret;
      }

      setForm({
        // A legacy "local" install lands on the recommended provider, so the
        // form always shows a backend that can actually be saved.
        provider: isSelectableProvider(s.provider)
          ? s.provider
          : DEFAULT_STORAGE_PROVIDER,
        maxFileSizeMB: s.maxFileSizeMB ?? 10,
        providers,
      });
      setHasSecret(secrets);
      setActive(data.active || null);
      setEnvConfigured(!!data.env?.configured);
    } catch (error: any) {
      toast.error(error?.message || "Failed to load storage settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    try {
      setSaving(true);
      const res = await fetch("/api/settings/storage", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to save settings");
      const data = json.data ?? json;
      toast.success(data?.message || "Storage settings saved");
      await loadSettings();
    } catch (error: any) {
      toast.error(error?.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    try {
      setTesting(true);
      const res = await fetch("/api/settings/storage/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: selected, ...credentials }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Connection test failed");
      const data = json.data ?? json;
      toast.success(data?.message || "Connection successful");
    } catch (error: any) {
      toast.error(error?.message || "Connection test failed");
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return <StorageSettingsSkeleton />;
  }

  // Testable once the form itself holds enough, or when the environment does —
  // the test endpoint fills every blank field from STORAGE_* / the saved
  // secret, so an env-configured install must not be left with a dead button.
  //
  // The completeness rule comes from the server's own requirement list rather
  // than being restated here, so the button can never enable a save the API
  // will reject (or disable one it would accept).
  const formIsComplete =
    describeMissingCredentials({
      provider: selected,
      ...credentials,
      // A saved secret counts even though the form never receives it.
      secretAccessKey:
        credentials.secretAccessKey || (hasSecret[selected] ? "saved" : ""),
    }).length === 0;
  const canTest = formIsComplete || envConfigured;

  const ActiveIcon =
    active && active.provider !== "local"
      ? PROVIDER_META[active.provider].icon
      : HardDrive;

  return (
    <div className="space-y-6">
      {/* Active source banner */}
      {active && (
        <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ActiveIcon
                className={cn(
                  "h-4 w-4",
                  active.configured ? "text-primary" : "text-muted-foreground"
                )}
              />
              <span className="text-sm font-medium">Active storage:</span>
              <Badge variant={active.configured ? "default" : "secondary"}>
                {STORAGE_PROVIDER_LABELS[active.provider]}
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-sm">
              {active.configured ? (
                <span className="flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" /> Connected
                </span>
              ) : (
                <span className="flex items-center gap-1 text-amber-600">
                  <AlertTriangle className="h-4 w-4" /> Not configured
                </span>
              )}
            </div>
          </div>

          {active.provider === "local" ? (
            <p className="mt-2 text-xs text-amber-600">
              This install still points at the retired local-disk backend. Files
              already on disk stay readable, but new uploads are refused until
              you pick a provider below and save.
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">
              Credentials source:{" "}
              <span className="font-medium">
                {active.source === "database"
                  ? "Database (this page)"
                  : "Environment (.env)"}
              </span>
              . Credentials saved here take priority; otherwise the app falls
              back to the STORAGE_* environment variables
              {envConfigured ? " (currently detected)." : " (not detected)."}
              {!active.configured && active.missing.length > 0 && (
                <> Missing: {active.missing.join(", ")}.</>
              )}
            </p>
          )}
        </div>
      )}

      {/* Provider selection */}
      <Card>
        <CardHeader>
          <CardTitle>Storage Provider</CardTitle>
          <CardDescription>
            Choose where newly uploaded files are stored. Existing files keep
            working regardless of the active provider, and each provider&apos;s
            credentials are saved separately so you can switch back.
          </CardDescription>
        </CardHeader>
        <CardContent className="@container/providers">
          {/* Container query, not a viewport breakpoint: the sidebar collapses
              and the page is capped at max-w-5xl, so how many cards fit depends
              on this card's own width, not the window's. Four across needs
              ~920px here — below that a quarter-width card clips "Cloudflare
              R2" away from its badge, and two rows of two read better. */}
          <div className="grid gap-3 @min-[560px]/providers:grid-cols-2 @min-[920px]/providers:grid-cols-4">
            {STORAGE_PROVIDERS.map((id) => {
              const providerMeta = PROVIDER_META[id];
              const ProviderIcon = providerMeta.icon;
              const activeCard = form.provider === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, provider: id }))}
                  className={cn(
                    "relative flex flex-col items-start gap-2 rounded-lg border p-4 text-left transition-colors",
                    activeCard
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "hover:border-primary/40 hover:bg-muted/40"
                  )}
                >
                  {activeCard && (
                    <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                  <span
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-md",
                      activeCard
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    <ProviderIcon className="h-5 w-5" />
                  </span>
                  {/* One line at every width: the name gives up space before
                      the badge does, since a clipped provider name still reads
                      and a wrapped badge breaks the row of four. */}
                  <span className="flex w-full items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">
                      {STORAGE_PROVIDER_LABELS[id]}
                    </span>
                    {providerMeta.recommended && (
                      <Badge
                        variant="secondary"
                        className="px-1.5 py-0 text-[10px] leading-5"
                      >
                        Recommended
                      </Badge>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {providerMeta.description}
                  </span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Selected provider configuration */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SelectedIcon className="h-5 w-5" />{" "}
            {STORAGE_PROVIDER_LABELS[selected]} Configuration
          </CardTitle>
          <CardDescription>
            Credentials for your bucket. Required while{" "}
            {STORAGE_PROVIDER_LABELS[selected]} is the active provider; leaving
            them blank falls back to the STORAGE_* environment variables.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {leadingFields.map(renderField)}

            <div className="space-y-2">
              <Label htmlFor="accessKeyId" className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" /> Access Key ID
              </Label>
              <Input
                id="accessKeyId"
                autoComplete="off"
                className="font-mono"
                placeholder="da8223d7f464d2a4ec595d70e16339e4"
                value={credentials.accessKeyId}
                onChange={(e) => setCredential("accessKeyId", e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="secretAccessKey"
                className="flex items-center gap-1.5"
              >
                <KeyRound className="h-3.5 w-3.5" /> Secret Access Key
              </Label>
              <div className="relative">
                <Input
                  id="secretAccessKey"
                  type={showSecret ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder={
                    hasSecret[selected]
                      ? "•••••••• (unchanged)"
                      : "Your secret key"
                  }
                  value={credentials.secretAccessKey}
                  onChange={(e) =>
                    setCredential("secretAccessKey", e.target.value)
                  }
                  className="pr-10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  tabIndex={-1}
                >
                  {showSecret ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {hasSecret[selected] && (
                <p className="text-xs text-muted-foreground">
                  Leave blank to keep the saved secret.
                </p>
              )}
            </div>

            {trailingFields.map(renderField)}
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={handleTest}
              disabled={testing || !canTest}
            >
              {testing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Testing…
                </>
              ) : (
                <>
                  <PlugZap className="mr-2 h-4 w-4" /> Test Connection
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Directly under the fields its steps talk about. Keyed by provider so
          switching backend re-asks which sections should start open, while
          retyping a credential leaves them exactly as the admin left them. */}
      <StorageSetupGuide
        key={selected}
        provider={selected}
        configured={canTest}
        legacyLocal={active?.provider === "local"}
      />

      {/* Upload limits */}
      <Card>
        <CardHeader>
          <CardTitle>Upload Limits</CardTitle>
          <CardDescription>
            Applies to every file uploaded through the Media library.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="maxFileSizeMB">Maximum file size (MB)</Label>
              <Input
                id="maxFileSizeMB"
                type="number"
                min={1}
                max={1024}
                value={form.maxFileSizeMB}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    maxFileSizeMB: Number(e.target.value),
                  }))
                }
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Save */}
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <SelectedIcon className="h-3.5 w-3.5" /> New uploads will go to your{" "}
          {STORAGE_PROVIDER_LABELS[selected]} bucket.
        </p>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…
            </>
          ) : (
            "Save Settings"
          )}
        </Button>
      </div>
    </div>
  );
}
