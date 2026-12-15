"use client";

import { useState } from "react";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";

interface StripeCheckoutButtonProps {
  /** Endpoint that creates the Stripe Checkout Session (invoice- or payment-scoped). */
  createUrl: string;
  /** Body for the create call, e.g. `{ amount }`. */
  createBody?: Record<string, unknown>;
  disabled?: boolean;
  className?: string;
  /** Button label while idle. */
  label: string;
  /** Label shown while the checkout session is being created. */
  loadingLabel?: string;
  /**
   * Pre-flight check run before the create call. Return `true` to proceed,
   * or an error string to abort with that message (surfaced via onError).
   */
  validate?: () => true | string;
  onError: (message: string) => void;
}

/**
 * Starts hosted Stripe Checkout: POSTs to `createUrl`, then redirects the
 * browser to the returned session URL. The caller returns to the current page
 * (the server encodes the return path) where the session is reconciled.
 * Shared by the tenant Pay Rent dialog and the staff payment-recording dialog
 * so both hit the same fetch/redirect/error handling.
 */
export function StripeCheckoutButton({
  createUrl,
  createBody,
  disabled,
  className,
  label,
  loadingLabel = "Loading…",
  validate,
  onError,
}: StripeCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);

  const startCheckout = async () => {
    if (validate) {
      const result = validate();
      if (result !== true) {
        onError(result);
        return;
      }
    }

    setLoading(true);
    try {
      const res = await fetch(createUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createBody ?? {}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.data?.url) {
        throw new Error(data?.error || "Failed to start card checkout.");
      }
      window.location.href = data.data.url as string;
    } catch (error) {
      setLoading(false);
      onError(
        error instanceof Error ? error.message : "Failed to start card checkout."
      );
    }
  };

  return (
    <Button
      type="button"
      onClick={startCheckout}
      disabled={disabled || loading}
      className={className ?? "w-full"}
      variant="default"
    >
      <CreditCard className="mr-2 h-4 w-4" />
      {loading ? loadingLabel : label}
    </Button>
  );
}

export default StripeCheckoutButton;
