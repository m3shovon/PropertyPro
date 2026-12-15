"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "@/lib/auth-client";
import { safeCallbackUrl } from "@/lib/safe-callback-url";
import Image from "next/image";
import Link from "next/link";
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Loader2,
  Mail,
  Lock,
  AlertCircle,
  Copy,
} from "lucide-react";

interface Branding {
  logoLight: string;
  logoDark: string;
  favicon: string;
  primaryColor: string;
  secondaryColor: string;
  companyName: string;
}

const DEFAULT_BRANDING: Branding = {
  logoLight: "/images/logo-light.png",
  logoDark: "/images/logo-dark.png",
  favicon: "/favicon.ico",
  primaryColor: "#3B82F6",
  secondaryColor: "#64748B",
  companyName: "PropertyPro",
};

// One-click logins for the public showcase deployment. These are real, fully
// privileged accounts, so the passwords are never hardcoded here — they are
// supplied per-deployment and an unset password simply drops that row. On a
// customer deployment NEXT_PUBLIC_DEMO_MODE is unset, so the list is empty and
// the panel does not render at all.
const DEMO_ACCOUNTS =
  process.env.NEXT_PUBLIC_DEMO_MODE === "true"
    ? [
        {
          label: "Admin",
          email: "admin@propertypro.com",
          password: process.env.NEXT_PUBLIC_DEMO_ADMIN_PASSWORD,
        },
        {
          label: "Manager",
          email: "manager@propertypro.com",
          password: process.env.NEXT_PUBLIC_DEMO_MANAGER_PASSWORD,
        },
        {
          label: "Tenant",
          email: "tenant@propertypro.com",
          password: process.env.NEXT_PUBLIC_DEMO_TENANT_PASSWORD,
        },
      ].filter(
        (account): account is { label: string; email: string; password: string } =>
          Boolean(account.password)
      )
    : [];

const DEFAULT_SIGN_IN_ERROR = "Invalid email or password";

const RATE_LIMITED_ERROR =
  "Too many sign-in attempts. Please wait a few minutes and try again.";

/**
 * Whether a sign-in failure came from the account-status gate rather than from
 * a wrong password. Only these may be shown verbatim — everything else collapses
 * into the generic message so the form never confirms that an address is
 * registered.
 */
const ACCOUNT_STATUS_PREFIXES = [
  "Account is",
  "Account not found",
  "Your application",
  "Your tenancy",
];

function isAccountStatusMessage(message: string): boolean {
  return ACCOUNT_STATUS_PREFIXES.some((prefix) => message.startsWith(prefix));
}

interface SignInClientProps {
  initialBranding: Branding;
  /**
   * Set when the marketing header and footer are rendered around this form.
   * The card then stops claiming the full viewport and drops its own
   * background — otherwise it adds a screen's worth of height below a header
   * that is already on the page, and its grey sits in a visible band against
   * the marketing canvas.
   */
  withSiteChrome?: boolean;
}

export function SignInClient({
  initialBranding,
  withSiteChrome = false,
}: SignInClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [logoError, setLogoError] = useState(false);
  const branding = { ...DEFAULT_BRANDING, ...initialBranding };

  // Read synchronously from the router rather than from window.location in an
  // effect: the effect left a first-render window where a fast submit (password
  // manager + Enter) still used the "/dashboard" placeholder. The query value
  // is attacker-mintable, so only a same-origin path survives — anything else
  // falls back to the dashboard rather than turning sign-in into an open
  // redirect.
  const callbackUrl = safeCallbackUrl(searchParams.get("callbackUrl"));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError("");

    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirect: false,
        callbackUrl,
      });

      if (result?.error) {
        // The sign-in gate in better-auth.ts throws a message written for the
        // person reading it ("Account is deactivated"), so show it as-is. A
        // 429 from the rate limiter gets its own wording — telling someone
        // with the right password "Invalid email or password" sends them to
        // reset it for nothing. Only a bad email/password pair falls through
        // to the generic wording, which is deliberate: it must not reveal
        // whether the account exists.
        setError(
          result.status === 429
            ? RATE_LIMITED_ERROR
            : isAccountStatusMessage(result.error)
              ? result.error
              : DEFAULT_SIGN_IN_ERROR,
        );
        setIsLoading(false);
      } else if (result?.ok) {
        router.replace(result.url || callbackUrl);
        router.refresh();
      }
    } catch (error) {
      console.error("Sign in error:", error);
      setError("An error occurred during sign in");
      setIsLoading(false);
    }
  };

  const handleDemoCredentials = (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
  };

  // Branding is fully DB-backed; nothing ships as a static file. When no custom
  // logo is uploaded the stored value is just a placeholder path
  // (e.g. "/images/logo-light.png") that 404s, so treat those as "no logo" and
  // fall back to the dynamic company-name wordmark instead of fetching a file
  // that doesn't exist. Mirrors the sidebar's isMissingLogoAsset guard.
  const companyName = (branding.companyName ?? "").trim() || "PropertyPro";
  const isMissingLogoAsset = (url?: string) =>
    !url || url.startsWith("/images/logo");
  const lightLogo = !isMissingLogoAsset(branding.logoLight)
    ? branding.logoLight
    : branding.logoDark;
  const darkLogo = !isMissingLogoAsset(branding.logoDark)
    ? branding.logoDark
    : branding.logoLight;
  const showLogo = !isMissingLogoAsset(lightLogo) && !logoError;

  return (
    <div
      className={
        withSiteChrome
          ? "flex flex-1 items-center justify-center py-12 px-4 sm:px-6 lg:px-8"
          : "min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 py-12 px-4 sm:px-6 lg:px-8"
      }
    >
      <div className="max-w-lg w-full space-y-8">
        {/* Header */}
        <div className="text-center">
          <div className="flex justify-center items-center">
            {showLogo ? (
              <>
                <Image
                  src={lightLogo}
                  alt={companyName}
                  width={200}
                  height={64}
                  style={{ width: "auto" }}
                  className="h-16 w-auto max-w-50 object-contain dark:hidden"
                  onError={() => setLogoError(true)}
                />
                <Image
                  src={darkLogo}
                  alt={companyName}
                  width={200}
                  height={64}
                  style={{ width: "auto" }}
                  className="h-16 w-auto max-w-50 object-contain hidden dark:block"
                  onError={() => setLogoError(true)}
                />
              </>
            ) : (
              <span className="text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
                {companyName}
              </span>
            )}
          </div>
          <h2 className="mt-6 text-3xl font-extrabold text-gray-900 dark:text-gray-100">
            Sign in to your account
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            Manage your properties with ease
          </p>
        </div>

        {/* Sign In Form */}
        <Card>
          <CardHeader>
            <CardTitle>Welcome back</CardTitle>
            <CardDescription>
              Enter your credentials to access your account
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label htmlFor="email">Email address</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your email"
                    className="pl-10"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  <a
                    href="/auth/forgot-password"
                    className="text-sm font-medium text-primary hover:underline"
                  >
                    Forgot password?
                  </a>
                </div>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="pl-10"
                    required
                  />
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Signing in...
                  </>
                ) : (
                  "Sign in"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Sign up prompt */}
        <p className="text-center text-sm text-gray-600 dark:text-gray-400">
          New tenant?{" "}
          <Link
            href="/auth/signup"
            className="font-medium text-primary hover:underline"
          >
            Apply for an account
          </Link>
        </p>

        {/* Demo Credentials — showcase deployments only, see DEMO_ACCOUNTS */}
        {DEMO_ACCOUNTS.length > 0 && (
          <Card className="bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800">
            <CardContent>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">
                Demo account login credentials
              </h3>
              <div className="space-y-2">
                {DEMO_ACCOUNTS.map((account) => (
                  <div
                    key={account.email}
                    className="flex items-center justify-between bg-white dark:bg-gray-800 rounded-lg px-3 py-1 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none border border-transparent hover:border-blue-300 dark:hover:border-blue-600 transition-colors gap-2"
                  >
                    <div className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0 overflow-hidden">
                      <span className="text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 w-16 sm:w-20 shrink-0">
                        {account.label}
                      </span>
                      <span className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 truncate">
                        {account.email}
                      </span>
                      <span className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 hidden sm:inline shrink-0">
                        {account.password}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        handleDemoCredentials(account.email, account.password)
                      }
                      className="h-8 w-8 p-0 hover:bg-blue-100 dark:hover:bg-blue-900/30 shrink-0"
                    >
                      <Copy className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
