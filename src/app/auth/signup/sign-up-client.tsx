"use client";

import { useState } from "react";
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
  AlertCircle,
  CheckCircle2,
  User as UserIcon,
  Briefcase,
  Phone,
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

interface SignUpClientProps {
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

interface FormState {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  dateOfBirth: string;
  employer: string;
  position: string;
  income: string;
  employmentStartDate: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
  emergencyEmail: string;
}

const INITIAL_FORM: FormState = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  password: "",
  confirmPassword: "",
  dateOfBirth: "",
  employer: "",
  position: "",
  income: "",
  employmentStartDate: "",
  emergencyName: "",
  emergencyRelationship: "",
  emergencyPhone: "",
  emergencyEmail: "",
};

// Years between an ISO date string and now (fractional). Returns null if unparseable.
const ageFromDob = (value: string): number | null => {
  const date = new Date(value);
  if (isNaN(date.getTime())) return null;
  return (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
};

export function SignUpClient({
  initialBranding,
  withSiteChrome = false,
}: SignUpClientProps) {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const branding = { ...DEFAULT_BRANDING, ...initialBranding };

  const update =
    (field: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement>): void =>
      setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const validate = (): string | null => {
    if (
      !form.firstName.trim() ||
      !form.lastName.trim() ||
      !form.email.trim() ||
      !form.password
    ) {
      return "Please fill in all required account fields.";
    }
    if (form.password.length < 6) {
      return "Password must be at least 6 characters long.";
    }
    if (form.password !== form.confirmPassword) {
      return "Passwords do not match.";
    }
    if (!form.dateOfBirth) {
      return "Please provide your date of birth.";
    }
    const age = ageFromDob(form.dateOfBirth);
    if (age === null) {
      return "Please enter a valid date of birth.";
    }
    if (age < 18 || age > 120) {
      return "Applicant must be between 18 and 120 years old.";
    }
    if (
      !form.employer.trim() ||
      !form.position.trim() ||
      !form.income ||
      !form.employmentStartDate
    ) {
      return "Please complete all employment fields.";
    }
    if (Number(form.income) < 0 || Number.isNaN(Number(form.income))) {
      return "Please enter a valid income amount.";
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password,
          dateOfBirth: form.dateOfBirth,
          employmentInfo: {
            employer: form.employer.trim(),
            position: form.position.trim(),
            income: Number(form.income),
            startDate: form.employmentStartDate,
          },
          emergencyContact: form.emergencyName.trim()
            ? {
                name: form.emergencyName.trim(),
                relationship: form.emergencyRelationship.trim() || undefined,
                phone: form.emergencyPhone.trim() || undefined,
                email: form.emergencyEmail.trim() || undefined,
              }
            : undefined,
        }),
      });

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(
          payload?.error ||
            payload?.message ||
            "Something went wrong. Please try again.",
        );
        setIsLoading(false);
        return;
      }

      setSubmitted(true);
    } catch (err) {
      console.error("Sign up error:", err);
      setError("An error occurred while submitting your application.");
      setIsLoading(false);
    }
  };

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

  // Shared by the form and the submitted-confirmation screen so the two agree
  // about which of them owns the page background. See withSiteChrome above.
  const pageClass = withSiteChrome
    ? "flex flex-1 items-center justify-center py-12 px-4 sm:px-6 lg:px-8"
    : "min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 py-12 px-4 sm:px-6 lg:px-8";

  const Header = (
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
    </div>
  );

  if (submitted) {
    return (
      <div className={pageClass}>
        <div className="max-w-lg w-full space-y-8">
          {Header}
          <Card>
            <CardHeader className="text-center">
              <div className="flex justify-center mb-2">
                <CheckCircle2 className="h-12 w-12 text-green-500" />
              </div>
              <CardTitle>Application submitted</CardTitle>
              <CardDescription>
                Thanks, {form.firstName.trim() || "there"}! Your tenant
                application has been received and is now pending review.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400 text-center">
                You&apos;ll be able to sign in once an administrator approves
                your application. We&apos;ll use the email you provided to reach
                you.
              </p>
              <Button asChild className="w-full">
                <Link href="/auth/signin">Back to sign in</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <div className="max-w-lg w-full space-y-8">
        {Header}
        <div className="text-center">
          <h2 className="text-3xl font-extrabold text-gray-900 dark:text-gray-100">
            Apply as a tenant
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            Submit your rental application. Once approved you&apos;ll be able to
            sign in.
          </p>
        </div>

        <Card>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-6">
              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {/* Account details */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                  <UserIcon className="h-4 w-4 text-gray-400" />
                  Account details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">First name *</Label>
                    <Input
                      id="firstName"
                      value={form.firstName}
                      onChange={update("firstName")}
                      placeholder="Jane"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last name *</Label>
                    <Input
                      id="lastName"
                      value={form.lastName}
                      onChange={update("lastName")}
                      placeholder="Doe"
                      required
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email address *</Label>
                  <Input
                    id="email"
                    type="email"
                    value={form.email}
                    onChange={update("email")}
                    placeholder="jane@example.com"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone">Phone number</Label>
                  <Input
                    id="phone"
                    type="tel"
                    value={form.phone}
                    onChange={update("phone")}
                    placeholder="(555) 123-4567"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="password">Password *</Label>
                    <Input
                      id="password"
                      type="password"
                      value={form.password}
                      onChange={update("password")}
                      placeholder="At least 6 characters"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="confirmPassword">Confirm password *</Label>
                    <Input
                      id="confirmPassword"
                      type="password"
                      value={form.confirmPassword}
                      onChange={update("confirmPassword")}
                      placeholder="Re-enter password"
                      required
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dateOfBirth">Date of birth *</Label>
                  <Input
                    id="dateOfBirth"
                    type="date"
                    value={form.dateOfBirth}
                    onChange={update("dateOfBirth")}
                    required
                  />
                </div>
              </div>

              {/* Employment */}
              <div className="space-y-4 border-t border-gray-200 dark:border-gray-700 pt-6">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                  <Briefcase className="h-4 w-4 text-gray-400" />
                  Employment
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="employer">Employer *</Label>
                    <Input
                      id="employer"
                      value={form.employer}
                      onChange={update("employer")}
                      placeholder="Acme Inc."
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="position">Position *</Label>
                    <Input
                      id="position"
                      value={form.position}
                      onChange={update("position")}
                      placeholder="Software Engineer"
                      required
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="income">Annual income *</Label>
                    <Input
                      id="income"
                      type="number"
                      min="0"
                      value={form.income}
                      onChange={update("income")}
                      placeholder="60000"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="employmentStartDate">Start date *</Label>
                    <Input
                      id="employmentStartDate"
                      type="date"
                      value={form.employmentStartDate}
                      onChange={update("employmentStartDate")}
                      required
                    />
                  </div>
                </div>
              </div>

              {/* Emergency contact */}
              <div className="space-y-4 border-t border-gray-200 dark:border-gray-700 pt-6">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                  <Phone className="h-4 w-4 text-gray-400" />
                  Emergency contact
                  <span className="font-normal text-gray-400">(optional)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="emergencyName">Name</Label>
                    <Input
                      id="emergencyName"
                      value={form.emergencyName}
                      onChange={update("emergencyName")}
                      placeholder="John Doe"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="emergencyRelationship">Relationship</Label>
                    <Input
                      id="emergencyRelationship"
                      value={form.emergencyRelationship}
                      onChange={update("emergencyRelationship")}
                      placeholder="Sibling"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="emergencyPhone">Phone</Label>
                    <Input
                      id="emergencyPhone"
                      type="tel"
                      value={form.emergencyPhone}
                      onChange={update("emergencyPhone")}
                      placeholder="(555) 987-6543"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="emergencyEmail">Email</Label>
                    <Input
                      id="emergencyEmail"
                      type="email"
                      value={form.emergencyEmail}
                      onChange={update("emergencyEmail")}
                      placeholder="john@example.com"
                    />
                  </div>
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Submitting application...
                  </>
                ) : (
                  "Submit application"
                )}
              </Button>

              <p className="text-center text-sm text-gray-600 dark:text-gray-400">
                Already have an account?{" "}
                <Link
                  href="/auth/signin"
                  className="font-medium text-primary hover:underline"
                >
                  Sign in
                </Link>
              </p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
