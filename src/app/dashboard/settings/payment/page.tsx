"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  RotateCcw,
  ShieldCheck,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import {
  PaymentReadinessBadgeSkeleton,
  PaymentSettingsSkeleton,
} from "@/components/settings/payment-skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { cn } from "@/lib/utils";
import { clearPublicPaymentConfigCache } from "@/lib/stripe-client";
import {
  PAYMENT_GATEWAYS,
  type GatewayId,
} from "@/lib/payments/gateway-registry";
import {
  getGatewayCredentialFormatError,
  hasRequiredDatabaseCredentials,
  isGatewayReady,
  isPrimaryGatewaySelectionValid,
} from "@/lib/payments/gateway-readiness";

type GatewayFormState = {
  /** Existing storage flag: true selects saved DB credentials, false selects env. */
  enabled: boolean;
  [field: string]: string | boolean;
};

interface ActiveInfo {
  source: "database" | "environment";
  configured: boolean;
}

interface EnvironmentInfo {
  configured: boolean;
}

const buildEmptyForm = (): Record<string, GatewayFormState> => {
  const out: Record<string, GatewayFormState> = {};
  for (const def of PAYMENT_GATEWAYS) {
    const gateway: GatewayFormState = { enabled: false };
    for (const field of def.fields) {
      gateway[field.key] =
        field.type === "select" ? field.options?.[0]?.value ?? "" : "";
    }
    out[def.id] = gateway;
  }
  return out;
};

const createSnapshot = (
  defaultProvider: string,
  gateways: Record<string, GatewayFormState>
) => JSON.stringify({ defaultProvider, gateways });

export default function PaymentSettingsPage() {
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin } = useAuthorization();

  const [form, setForm] = useState<Record<string, GatewayFormState>>(
    buildEmptyForm()
  );
  const [secretSet, setSecretSet] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [active, setActive] = useState<Record<string, ActiveInfo>>({});
  const [env, setEnv] = useState<Record<string, EnvironmentInfo>>({});
  const [defaultProvider, setDefaultProvider] = useState("stripe");
  const [savedSnapshot, setSavedSnapshot] = useState("");

  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  useEffect(() => {
    if (status === "authenticated" && !isAdmin) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, isAdmin, router]);

  const setGatewayField = (
    id: string,
    key: string,
    value: string | boolean
  ) =>
    setForm((previous) => ({
      ...previous,
      [id]: { ...previous[id], [key]: value },
    }));

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      const response = await fetch("/api/settings/payment", {
        cache: "no-store",
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Failed to load payment settings");
      }
      const data = json.data ?? json;

      const nextForm = buildEmptyForm();
      const nextSecretSet: Record<string, Record<string, boolean>> = {};
      for (const def of PAYMENT_GATEWAYS) {
        const gateway = data.gateways?.[def.id] ?? {};
        nextForm[def.id].enabled = !!gateway.enabled;
        for (const field of def.fields) {
          if (field.type !== "secret" && gateway[field.key]) {
            nextForm[def.id][field.key] = gateway[field.key];
          }
        }
        nextSecretSet[def.id] = gateway.secretSet || {};
      }

      const nextDefaultProvider = data.defaultProvider || "stripe";
      setForm(nextForm);
      setSecretSet(nextSecretSet);
      setActive(data.active || {});
      setEnv(data.env || {});
      setDefaultProvider(nextDefaultProvider);
      setSavedSnapshot(createSnapshot(nextDefaultProvider, nextForm));
      setShowSecret({});
    } catch (error: any) {
      toast.error(error?.message || "Failed to load payment settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated" && isAdmin) loadSettings();
  }, [status, isAdmin, loadSettings]);

  const gatewayReadiness = useMemo(() => {
    const readiness: Record<string, boolean> = {};
    for (const def of PAYMENT_GATEWAYS) {
      if (!def.implemented) {
        readiness[def.id] = false;
        continue;
      }

      readiness[def.id] = isGatewayReady(def.id, {
        useDatabase: !!form[def.id]?.enabled,
        databaseValues: form[def.id],
        storedSecrets: secretSet[def.id],
        environmentConfigured: !!env[def.id]?.configured,
      });
    }
    return readiness;
  }, [env, form, secretSet]);

  const readyGateways = useMemo(
    () =>
      PAYMENT_GATEWAYS.filter(
        (gateway) => gateway.implemented && gatewayReadiness[gateway.id]
      ),
    [gatewayReadiness]
  );
  const defaultGateway = PAYMENT_GATEWAYS.find(
    (gateway) => gateway.id === defaultProvider
  );
  const defaultIsReady = !!gatewayReadiness[defaultProvider];
  const suggestedDefault = readyGateways[0];
  const invalidDatabaseGateways = PAYMENT_GATEWAYS.filter(
    (gateway) =>
      gateway.implemented &&
      !!form[gateway.id]?.enabled &&
      !hasRequiredDatabaseCredentials(
        gateway.id,
        form[gateway.id],
        secretSet[gateway.id]
      )
  );
  const primarySelectionIsValid = isPrimaryGatewaySelectionValid(
    defaultProvider,
    readyGateways.map((gateway) => gateway.id)
  );
  const currentSnapshot = useMemo(
    () => createSnapshot(defaultProvider, form),
    [defaultProvider, form]
  );
  const isDirty = !!savedSnapshot && currentSnapshot !== savedSnapshot;

  const handleSave = async () => {
    if (invalidDatabaseGateways.length > 0) {
      toast.error(
        `Complete the ${invalidDatabaseGateways[0].name} database credentials before saving.`
      );
      return;
    }
    if (!primarySelectionIsValid) {
      toast.error("Choose a ready primary gateway before saving.");
      return;
    }

    try {
      setSaving(true);
      const response = await fetch("/api/settings/payment", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultProvider, gateways: form }),
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Failed to save settings");
      }
      const data = json.data ?? json;
      toast.success(data?.message || "Payment settings saved");
      clearPublicPaymentConfigCache();
      await loadSettings();
    } catch (error: any) {
      toast.error(error?.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: GatewayId) => {
    try {
      setTesting(id);
      const response = await fetch("/api/settings/payment/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: id, ...form[id] }),
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Connection test failed");
      }
      const data = json.data ?? json;
      toast.success(data?.message || "Connection successful");
    } catch (error: any) {
      toast.error(error?.message || "Connection test failed");
    } finally {
      setTesting(null);
    }
  };

  // The heading needs no data, so it stays painted while the gateways load —
  // only the readiness count and the body below it swap in once they arrive.
  const header = (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Payment Gateways
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Choose where credentials come from, verify each connection, and set
          the primary gateway used for online collection.
        </p>
      </div>
      {loading ? (
        <PaymentReadinessBadgeSkeleton />
      ) : (
        <Badge variant="secondary" className="w-fit gap-1.5 px-3 py-1.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          {readyGateways.length} of {PAYMENT_GATEWAYS.length} ready
        </Badge>
      )}
    </div>
  );

  // Session resolution, the admin redirect and the settings fetch all show the
  // same shape-matched skeleton, so a slow load never blanks the page or jumps
  // as one gate clears into the next.
  if (
    status === "loading" ||
    (status === "authenticated" && !isAdmin) ||
    loading
  ) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-6 sm:pb-28">
        {header}
        <PaymentSettingsSkeleton />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-6 sm:pb-28">
      {header}

      {readyGateways.length === 0 ? (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Online payments are not ready yet</AlertTitle>
          <AlertDescription>
            Add complete database credentials for a gateway, or configure
            its environment variables in your deployment.
          </AlertDescription>
        </Alert>
      ) : defaultIsReady ? (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Online payments are ready</AlertTitle>
          <AlertDescription>
            {defaultGateway?.name || "Your primary gateway"} is primary and
            uses {form[defaultProvider]?.enabled ? "database" : "environment"}{" "}
            credentials. {readyGateways.length} gateway
            {readyGateways.length === 1 ? " is" : "s are"} available.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Choose a ready primary gateway</AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {defaultGateway?.name || "The saved gateway"} is not configured
              for its selected credential source.
            </span>
            {suggestedDefault && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setDefaultProvider(suggestedDefault.id)}
                className="shrink-0 bg-background"
              >
                Use {suggestedDefault.name}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="gap-1">
          <CardTitle className="text-base">Primary gateway</CardTitle>
          <CardDescription>
            Select a ready gateway as the preferred online payment option.
            Other ready gateways remain available to customers.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Select
            value={defaultProvider}
            onValueChange={setDefaultProvider}
          >
            <SelectTrigger className="w-full sm:w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAYMENT_GATEWAYS.filter((gateway) => gateway.implemented).map(
                (gateway) => {
                  const ready = !!gatewayReadiness[gateway.id];
                  return (
                    <SelectItem
                      key={gateway.id}
                      value={gateway.id}
                      disabled={!ready}
                    >
                      {gateway.name}
                      {!ready ? " — setup required" : ""}
                    </SelectItem>
                  );
                }
              )}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground sm:max-w-72 sm:text-right">
            A gateway becomes ready when all required credentials exist in
            the selected source.
          </p>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Gateway connections</h2>
          <p className="text-sm text-muted-foreground">
            Environment credentials stay in your deployment. Database
            credentials are stored in PropertyPro and override environment
            values only when selected.
          </p>
        </div>

        {PAYMENT_GATEWAYS.map((def) => {
          const gatewayForm = form[def.id];
          const usesDatabase = !!gatewayForm?.enabled;
          const environmentReady = !!env[def.id]?.configured;
          const databaseReady = hasRequiredDatabaseCredentials(
            def.id,
            gatewayForm,
            secretSet[def.id]
          );
          const gatewayReady = !!gatewayReadiness[def.id];
          const isPrimary = defaultProvider === def.id;
          const savedSource = active[def.id]?.source;
          const sourceChanged =
            !!savedSource &&
            savedSource !== (usesDatabase ? "database" : "environment");

          return (
            <Card
              key={def.id}
              className={cn(
                "overflow-hidden",
                !def.implemented && "opacity-80",
                isPrimary && gatewayReady && "border-primary/40"
              )}
            >
              <CardHeader className="gap-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                      {def.name}
                      {!def.implemented && (
                        <Badge variant="secondary">Coming soon</Badge>
                      )}
                      {isPrimary && gatewayReady && (
                        <Badge className="gap-1">Primary</Badge>
                      )}
                    </CardTitle>
                    <CardDescription>{def.description}</CardDescription>
                  </div>
                  {def.implemented && (
                    <div
                      className={cn(
                        "flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                        gatewayReady
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                      )}
                    >
                      {gatewayReady ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      )}
                      {gatewayReady ? "Ready" : "Setup required"}
                    </div>
                  )}
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                <div className="space-y-2">
                  <div>
                    <Label className="text-sm font-medium">
                      Credential source
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Choose the source PropertyPro should use for {def.name}.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label={`${def.name} credential source`}
                    className="grid gap-2 sm:grid-cols-2"
                  >
                    <button
                      type="button"
                      aria-pressed={!usesDatabase}
                      disabled={!def.implemented}
                      onClick={() =>
                        setGatewayField(def.id, "enabled", false)
                      }
                      className={cn(
                        "flex min-h-20 items-center gap-3 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed",
                        !usesDatabase
                          ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                          : "hover:bg-muted/50"
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <Cloud className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">
                          Environment
                        </span>
                        <span
                          className={cn(
                            "block text-xs",
                            environmentReady
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-muted-foreground"
                          )}
                        >
                          {environmentReady
                            ? "Required variables detected"
                            : "Required variables not detected"}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={usesDatabase}
                      disabled={!def.implemented}
                      onClick={() =>
                        setGatewayField(def.id, "enabled", true)
                      }
                      className={cn(
                        "flex min-h-20 items-center gap-3 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed",
                        usesDatabase
                          ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                          : "hover:bg-muted/50"
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <Database className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">
                          Database
                        </span>
                        <span
                          className={cn(
                            "block text-xs",
                            databaseReady
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-muted-foreground"
                          )}
                        >
                          {databaseReady
                            ? "Required credentials saved"
                            : "Credentials need attention"}
                        </span>
                      </span>
                    </button>
                  </div>
                  {sourceChanged && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      Source change is not active until you save settings.
                    </p>
                  )}
                </div>

                <Separator />

                {usesDatabase ? (
                  <div className="space-y-5">
                    <div>
                      <h3 className="text-sm font-medium">
                        Database credentials
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Secret values stay masked. Leave a saved secret blank
                        to keep its current value.
                      </p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {def.fields.map((field) => {
                        const isSecret = field.type === "secret";
                        const isSelect = field.type === "select";
                        const fieldId = `${def.id}-${field.key}`;
                        const stored = secretSet[def.id]?.[field.key];
                        const formatError =
                          getGatewayCredentialFormatError(
                            def.id,
                            field.key,
                            gatewayForm?.[field.key]
                          );
                        return (
                          <div key={field.key} className="space-y-2">
                            <Label htmlFor={fieldId}>
                              {field.label}
                              {field.required && (
                                <span className="ml-1 text-destructive">
                                  *
                                </span>
                              )}
                            </Label>
                            {isSelect ? (
                              <Select
                                value={
                                  (gatewayForm?.[field.key] as string) ||
                                  field.options?.[0]?.value ||
                                  ""
                                }
                                onValueChange={(value) =>
                                  setGatewayField(
                                    def.id,
                                    field.key,
                                    value
                                  )
                                }
                              >
                                <SelectTrigger id={fieldId}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {field.options?.map((option) => (
                                    <SelectItem
                                      key={option.value}
                                      value={option.value}
                                    >
                                      {option.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : (
                              <div className="relative">
                                <Input
                                  id={fieldId}
                                  type={
                                    isSecret && !showSecret[fieldId]
                                      ? "password"
                                      : "text"
                                  }
                                  autoComplete="off"
                                  placeholder={
                                    isSecret && stored
                                      ? "•••••••• (unchanged)"
                                      : field.placeholder
                                  }
                                  value={
                                    (gatewayForm?.[field.key] as string) ||
                                    ""
                                  }
                                  aria-invalid={!!formatError}
                                  onChange={(event) =>
                                    setGatewayField(
                                      def.id,
                                      field.key,
                                      event.target.value
                                    )
                                  }
                                  className={isSecret ? "pr-10" : undefined}
                                />
                                {isSecret && (
                                  <button
                                    type="button"
                                    aria-label={`${
                                      showSecret[fieldId] ? "Hide" : "Show"
                                    } ${def.name} ${field.label}`}
                                    onClick={() =>
                                      setShowSecret((current) => ({
                                        ...current,
                                        [fieldId]: !current[fieldId],
                                      }))
                                    }
                                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                  >
                                    {showSecret[fieldId] ? (
                                      <EyeOff className="h-4 w-4" />
                                    ) : (
                                      <Eye className="h-4 w-4" />
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                            {field.helpText && (
                              <p className="text-xs text-muted-foreground">
                                {field.helpText}
                              </p>
                            )}
                            {formatError && (
                              <p className="text-xs text-destructive">
                                {formatError}
                              </p>
                            )}
                            {isSecret && stored && (
                              <p className="text-xs text-muted-foreground">
                                A saved value is already available.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div
                    className={cn(
                      "flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between",
                      environmentReady
                        ? "border-emerald-500/30 bg-emerald-500/5"
                        : "border-amber-500/30 bg-amber-500/5"
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <Cloud
                        className={cn(
                          "mt-0.5 h-4 w-4 shrink-0",
                          environmentReady
                            ? "text-emerald-600"
                            : "text-amber-600"
                        )}
                      />
                      <div>
                        <p className="text-sm font-medium">
                          {environmentReady
                            ? "Environment credentials are active"
                            : "Environment setup is incomplete"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {environmentReady
                            ? `PropertyPro detected the required ${def.name} variables. Their values are never shown here.`
                            : `Add the required ${def.name} variables to your deployment, or switch to database credentials.`}
                        </p>
                      </div>
                    </div>
                    {!environmentReady && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0 bg-background"
                        onClick={() =>
                          setGatewayField(def.id, "enabled", true)
                        }
                      >
                        Use database
                      </Button>
                    )}
                  </div>
                )}

                {def.implemented && (
                  <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-muted-foreground">
                      Tests the currently selected credential source without
                      saving changes.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleTest(def.id)}
                      disabled={!gatewayReady || testing === def.id}
                    >
                      {testing === def.id ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Testing…
                        </>
                      ) : (
                        <>
                          <Plug className="h-4 w-4" />
                          Test active connection
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {isDirty && (
        <div className="sticky bottom-4 z-20 rounded-2xl bg-background/95 p-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/85">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">
                You have unsaved changes
              </p>
              <p className="text-xs text-muted-foreground">
                {invalidDatabaseGateways.length > 0
                  ? `Complete the ${invalidDatabaseGateways[0].name} database credentials before saving.`
                  : !primarySelectionIsValid
                  ? "Choose a ready primary gateway before saving."
                  : "Source and credential changes take effect after saving."}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={loadSettings}
                disabled={saving}
              >
                <RotateCcw className="h-4 w-4" />
                Discard
              </Button>
              <Button
                type="button"
                onClick={handleSave}
                disabled={
                  saving ||
                  invalidDatabaseGateways.length > 0 ||
                  !primarySelectionIsValid
                }
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  "Save settings"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
