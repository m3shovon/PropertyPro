"use client";

import { useState, type ComponentType, type ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Loader2,
  Lock,
  Mail,
  BadgeCheck,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

interface SecuritySettingsProps {
  user:
    | { email?: string; emailVerified?: string | Date | null }
    | null;
  onAlert: (type: "success" | "error" | "info", message: string) => void;
}

/** A single flat settings section: soft icon badge + title/description, then content. */
function SecuritySection({
  id,
  icon: Icon,
  iconClassName,
  title,
  description,
  children,
}: {
  id?: string;
  icon: ComponentType<{ className?: string }>;
  iconClassName?: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="flex flex-col gap-5 sm:flex-row sm:gap-6">
      <div className="flex items-start gap-3 sm:w-64 sm:shrink-0">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
            iconClassName,
          )}
        >
          <Icon className="h-4.5 w-4.5" />
        </span>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold leading-none">{title}</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

export function SecuritySettings({ user, onAlert }: SecuritySettingsProps) {
  const { t } = useLocalizationContext();

  // ---- Password change state ----
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwLoading, setPwLoading] = useState(false);

  // ---- Email change state ----
  const [emailPassword, setEmailPassword] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);

  // ---- Email verification state ----
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const isEmailVerified = Boolean(user?.emailVerified);

  const handleSendVerification = async () => {
    setVerifyLoading(true);
    try {
      const res = await fetch("/api/user/send-verification-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(
          data?.error ||
            data?.message ||
            t("settings.security.verifyEmail.failed")
        );
      }
      setVerificationSent(true);
      onAlert(
        "success",
        data?.message || t("settings.security.verifyEmail.sent")
      );
    } catch (err) {
      onAlert(
        "error",
        err instanceof Error
          ? err.message
          : t("settings.security.verifyEmail.failed")
      );
    } finally {
      setVerifyLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (newPassword.length < 6) {
      onAlert("error", t("settings.security.toast.passwordTooShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      onAlert("error", t("settings.security.toast.passwordMismatch"));
      return;
    }

    setPwLoading(true);
    try {
      const res = await fetch("/api/user/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(
          data?.error ||
            data?.message ||
            t("settings.security.toast.passwordFailed")
        );
      }
      onAlert("success", t("settings.security.toast.passwordSuccess"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      onAlert(
        "error",
        err instanceof Error
          ? err.message
          : t("settings.security.toast.passwordFailed")
      );
    } finally {
      setPwLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newEmail.trim()) {
      onAlert("error", t("settings.security.toast.emailRequired"));
      return;
    }

    setEmailLoading(true);
    try {
      const res = await fetch("/api/user/change-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: emailPassword, newEmail }),
      });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(
          data?.error ||
            data?.message ||
            t("settings.security.toast.emailFailed")
        );
      }
      onAlert(
        "success",
        data?.message ||
          t("settings.security.toast.emailSent", { values: { email: newEmail } })
      );
      setEmailPassword("");
      setNewEmail("");
    } catch (err) {
      onAlert(
        "error",
        err instanceof Error
          ? err.message
          : t("settings.security.toast.emailFailed")
      );
    } finally {
      setEmailLoading(false);
    }
  };

  return (
    <Card>
      <CardContent className="divide-y divide-border p-6">
      {/* Email Verification */}
      <div className="pb-8">
        <SecuritySection
          id="verification"
          icon={isEmailVerified ? BadgeCheck : ShieldAlert}
          iconClassName={
            isEmailVerified
              ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
              : "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400"
          }
          title={t("settings.security.verifyEmail.title")}
          description={t("settings.security.verifyEmail.currentEmail", {
            values: { email: user?.email || "—" },
          })}
        >
          <div className="rounded-xl bg-muted/30 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-sm text-muted-foreground">
                  {t("settings.security.verifyEmail.status")}
                </span>
                {isEmailVerified ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                    <BadgeCheck className="h-3.5 w-3.5" />
                    {t("settings.security.verifyEmail.verified")}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {t("settings.security.verifyEmail.notVerified")}
                  </span>
                )}
              </div>
              {!isEmailVerified && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleSendVerification}
                  disabled={verifyLoading}
                >
                  {verifyLoading && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {verifyLoading
                    ? t("settings.security.verifyEmail.sending")
                    : verificationSent
                      ? t("settings.security.verifyEmail.resend")
                      : t("settings.security.verifyEmail.send")}
                </Button>
              )}
            </div>
            {!isEmailVerified && (
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                {t("settings.security.verifyEmail.description")}
              </p>
            )}
          </div>
        </SecuritySection>
      </div>

      {/* Change Password */}
      <div className="py-8">
        <SecuritySection
          id="password"
          icon={Lock}
          title={t("settings.security.password.title")}
          description={t("settings.security.password.description")}
        >
          <form onSubmit={handlePasswordSubmit} className="max-w-md space-y-4">
            <div className="space-y-2">
              <Label htmlFor="currentPassword">
                {t("settings.security.password.currentPassword")}
              </Label>
              <Input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="newPassword">
                {t("settings.security.password.newPassword")}
              </Label>
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">
                {t("settings.security.password.confirmPassword")}
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={pwLoading}>
              {pwLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {pwLoading
                ? t("settings.security.password.submitting")
                : t("settings.security.password.submit")}
            </Button>
          </form>
        </SecuritySection>
      </div>

      {/* Change Email */}
      <div className="pt-8">
        <SecuritySection
          id="email"
          icon={Mail}
          title={t("settings.security.email.title")}
          description={
            <>
              {t("settings.security.email.currentEmail", {
                values: { email: user?.email || "—" },
              })}
              <br />
              {t("settings.security.email.description")}
            </>
          }
        >
          <form onSubmit={handleEmailSubmit} className="max-w-md space-y-4">
            <div className="space-y-2">
              <Label htmlFor="newEmail">
                {t("settings.security.email.newEmail")}
              </Label>
              <Input
                id="newEmail"
                type="email"
                autoComplete="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="emailPassword">
                {t("settings.security.email.currentPassword")}
              </Label>
              <Input
                id="emailPassword"
                type="password"
                autoComplete="current-password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={emailLoading}>
              {emailLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {emailLoading
                ? t("settings.security.email.submitting")
                : t("settings.security.email.submit")}
            </Button>
          </form>
        </SecuritySection>
      </div>
      </CardContent>
    </Card>
  );
}
