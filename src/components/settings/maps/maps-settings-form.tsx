"use client";

/**
 * PropertyPro - Map provider settings
 *
 * Deliberately one component mounted in two places — Settings → Maps, and the
 * public site module's settings screen. The choice governs both the public
 * listing maps and the dashboard's address search, so an admin looking for it
 * in either module finds it, and there is exactly one form and one endpoint
 * behind both so the two can never disagree.
 */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Globe2,
  Loader2,
  MapPin,
  Ban,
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
import { MapsSettingsSkeleton } from "@/components/settings/maps/maps-skeleton";
import { cn } from "@/lib/utils";

type Provider = "leaflet" | "google" | "disabled";

interface MapsForm {
  provider: Provider;
  googleApiKey: string;
}

interface ActiveInfo {
  provider: Provider;
  source: "database" | "environment" | "default";
  usable: boolean;
}

const PROVIDERS: {
  id: Provider;
  title: string;
  description: string;
  badge?: string;
  icon: typeof Globe2;
}[] = [
  {
    id: "leaflet",
    title: "OpenStreetMap",
    description:
      "Free and unlimited. No API key, no Google Cloud account, no credit card.",
    badge: "No setup",
    icon: Globe2,
  },
  {
    id: "google",
    title: "Google Maps",
    description:
      "Familiar tiles and a stronger address search. Needs an API key and a Google Cloud billing account.",
    badge: "Key required",
    icon: MapPin,
  },
  {
    id: "disabled",
    title: "No maps",
    description:
      "Hide every map. Listing pages keep their artwork and the address fields stay plain text.",
    icon: Ban,
  },
];

export function MapsSettingsForm() {
  const [form, setForm] = useState<MapsForm>({
    provider: "leaflet",
    googleApiKey: "",
  });
  const [active, setActive] = useState<ActiveInfo | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/settings/maps", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load settings");
      const data = json.data ?? json;
      setForm({
        provider: data.settings?.provider ?? "leaflet",
        googleApiKey: data.settings?.googleApiKey ?? "",
      });
      setActive(data.active ?? null);
    } catch (error: any) {
      toast.error(error?.message || "Failed to load map settings");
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
      const res = await fetch("/api/settings/maps", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to save settings");
      const data = json.data ?? json;
      toast.success(data?.message || "Map settings saved");
      await loadSettings();
    } catch (error: any) {
      toast.error(error?.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <MapsSettingsSkeleton />;
  }

  const googleSelectedWithoutKey =
    form.provider === "google" && !form.googleApiKey.trim();

  return (
    <div className="space-y-6">
      {/* What is actually live right now */}
      {active && (
        <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              {active.usable ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <Ban className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="font-medium">
                {PROVIDERS.find((p) => p.id === active.provider)?.title ??
                  active.provider}
              </span>
              <span className="text-muted-foreground">is live</span>
            </div>
            <Badge variant="secondary">
              {active.source === "database"
                ? "From settings"
                : active.source === "environment"
                  ? "From environment"
                  : "Default"}
            </Badge>
          </div>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Map provider</CardTitle>
          <CardDescription>
            Used by the public listing maps and by the address search in the
            property form.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {PROVIDERS.map((provider) => {
            const Icon = provider.icon;
            const selected = form.provider === provider.id;
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() =>
                  setForm((prev) => ({ ...prev, provider: provider.id }))
                }
                className={cn(
                  "flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors",
                  selected
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-accent/50",
                )}
              >
                <Icon
                  className={cn(
                    "mt-0.5 h-5 w-5 shrink-0",
                    selected ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{provider.title}</span>
                    {provider.badge && (
                      <Badge variant="secondary" className="text-[11px]">
                        {provider.badge}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {provider.description}
                  </p>
                </div>
                {selected && <Check className="mt-0.5 h-4 w-4 text-primary" />}
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Only relevant to the Google choice */}
      {form.provider === "google" && (
        <Card>
          <CardHeader>
            <CardTitle>Google Maps API key</CardTitle>
            <CardDescription>
              Enable <strong>Maps JavaScript API</strong> and{" "}
              <strong>Places API</strong> on the key, then restrict it by HTTP
              referrer to your own domains.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="google-api-key">API key</Label>
              <div className="relative">
                <Input
                  id="google-api-key"
                  type={showKey ? "text" : "password"}
                  value={form.googleApiKey}
                  placeholder="AIza…"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      googleApiKey: event.target.value,
                    }))
                  }
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {/* Not masked on load, unlike the R2 secret: this key is handed
                  to every visitor's browser anyway, and an admin who cannot
                  see it cannot tell whether the right one is saved. */}
              <p className="text-xs text-muted-foreground">
                This key is sent to visitors&apos; browsers — that is how the
                Maps JavaScript API works. Referrer restrictions, not secrecy,
                are what protect it.
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">Google Maps is a paid service.</p>
                <p>
                  A billing account is required even inside the free tier. Set a
                  daily quota cap in the Google Cloud console so unexpected
                  traffic cannot run up a bill.
                </p>
                <a
                  href="https://console.cloud.google.com/google/maps-apis/quotas"
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                >
                  Open quota settings <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-end gap-3">
        {googleSelectedWithoutKey && (
          <p className="text-sm text-muted-foreground">
            Add a key, or pick OpenStreetMap.
          </p>
        )}
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save changes
        </Button>
      </div>
    </div>
  );
}
