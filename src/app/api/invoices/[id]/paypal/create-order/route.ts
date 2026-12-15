/**
 * PropertyPro - Invoice PayPal Create Order API
 * Creates a PayPal order for an invoice and returns the approval URL. Mirrors
 * the Stripe Checkout flow: the buyer is redirected to PayPal to approve, then
 * sent back to the invoice page where the order is captured.
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { auth } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import { Invoice, ensurePaymentIndexes } from "@/models";
import { PaymentStatus, PaymentMethod, PaymentType } from "@/types";
import { createOrder } from "@/lib/services/paypal.service";
import { getPaymentCurrency } from "@/lib/services/payment-config.service";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { resolveTenantIdentityContext, isOwnedTenantId } from "@/lib/tenant-utils";
import {
  acquireInvoiceGatewayAttempt,
  canReuseInvoiceGatewayAttempt,
  failInvoiceGatewayAttempt,
} from "@/lib/payments/gateway-attempts";

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

function resolveRequestOrigin(request: NextRequest): string {
  const configuredOrigin = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (configuredOrigin) {
    return normalizeOrigin(configuredOrigin);
  }

  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) {
    const host = forwardedHost.split(",")[0]?.trim();
    if (host) {
      const proto =
        request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
        "https";
      return `${proto}://${host}`;
    }
  }

  const host = request.headers.get("host");
  if (host) {
    const protocol = request.nextUrl.protocol?.replace(":", "") || "https";
    return `${protocol}://${host}`;
  }

  return request.nextUrl.origin || "http://localhost:3000";
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await connectDB();
    await ensurePaymentIndexes();

    const session = await auth();
    if (!session?.user) {
      return createErrorResponse("Authentication required", 401);
    }
    const accessProfile = await resolveAccessProfile(session.user.role);
    const userId = session.user.id;

    const { id: invoiceId } = await params;
    if (!Types.ObjectId.isValid(invoiceId)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    const invoice = await Invoice.findById(invoiceId).populate(
      "propertyId",
      "name"
    );
    if (!invoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    // tenantId is the User ref (not populated here) — use it directly.
    const tenantIdRef = invoice.tenantId as Types.ObjectId | null;
    if (!tenantIdRef) {
      return createErrorResponse(
        "Invoice tenant profile is unavailable. Please record this payment manually.",
        400
      );
    }

    // Match the whole tenant identity set (User _id + Tenant-profile _id) so a
    // drifted invoice.tenantId doesn't 403 its legitimate owner.
    if (accessProfile.isTenant) {
      const identity = await resolveTenantIdentityContext(userId);
      if (
        !isOwnedTenantId(
          tenantIdRef.toString(),
          identity?.tenantIdentityIds,
          userId
        )
      ) {
        return createErrorResponse("Access denied", 403);
      }
    }

    if (invoice.status === "paid") {
      return createErrorResponse("Invoice is already paid", 400);
    }
    if (invoice.status === "cancelled") {
      return createErrorResponse("Cannot pay cancelled invoice", 400);
    }
    if (invoice.balanceRemaining <= 0) {
      return createErrorResponse("Invoice has no remaining balance", 400);
    }

    const body = await request.json().catch(() => ({}));
    const amount = Number(body?.amount);

    if (!amount || amount <= 0) {
      return createErrorResponse("Invalid payment amount", 400);
    }
    if (amount > invoice.balanceRemaining) {
      return createErrorResponse(
        "Payment amount exceeds remaining balance",
        400
      );
    }
    if (amount < 0.5) {
      return createErrorResponse(
        "Payment amount is below the minimum accepted by PayPal",
        400
      );
    }

    const attempt = await acquireInvoiceGatewayAttempt({
      invoiceId: invoice._id.toString(),
      balanceRemaining: invoice.balanceRemaining,
      provider: "paypal",
      paymentData: {
        tenantId: tenantIdRef,
        propertyId: invoice.propertyId._id,
        leaseId: invoice.leaseId,
        invoiceId: invoice._id,
        amount,
        paymentMethod: PaymentMethod.PAYPAL,
        status: PaymentStatus.PENDING,
        type: PaymentType.INVOICE,
        dueDate: invoice.dueDate,
        description: `Online payment for invoice ${invoice.invoiceNumber}`,
        createdBy: userId,
      },
    });
    const payment = attempt.payment;

    if (!attempt.created) {
      if (
        !canReuseInvoiceGatewayAttempt(payment, "paypal", amount) ||
        !payment.paypalOrderId ||
        !payment.gatewayAttempt?.checkoutUrl
      ) {
        return createErrorResponse(
          "Another checkout is already active for this invoice balance. Complete it or wait for it to finish before starting a new one.",
          409
        );
      }
      return createSuccessResponse(
        {
          orderId: payment.paypalOrderId,
          approveUrl: payment.gatewayAttempt.checkoutUrl,
          payment: {
            id: payment._id,
            amount: payment.amount,
            status: payment.status,
          },
          reused: true,
        },
        "Existing PayPal order reused"
      );
    }

    const origin = resolveRequestOrigin(request);
    const returnPath = `/dashboard/accounting/invoices/${invoice._id.toString()}`;
    const returnUrl = `${origin}${returnPath}?payment=success&provider=paypal`;
    const cancelUrl = `${origin}${returnPath}?payment=canceled`;

    // PayPal expects an uppercase ISO currency code; resolve from settings
    // instead of hardcoding USD.
    const currency = await getPaymentCurrency();

    let order;
    try {
      order = await createOrder({
        amount,
        currency,
        paymentId: payment._id.toString(),
        description: `Invoice ${invoice.invoiceNumber}`,
        returnUrl,
        cancelUrl,
      });
    } catch (error) {
      await failInvoiceGatewayAttempt(
        payment._id.toString(),
        "PayPal checkout initialization failed"
      ).catch(() => undefined);
      console.error("PayPal createOrder failed:", error);
      return createErrorResponse(
        error instanceof Error
          ? error.message
          : "Failed to start PayPal checkout. Please check your PayPal configuration.",
        502
      );
    }

    if (!order.approveUrl) {
      await failInvoiceGatewayAttempt(
        payment._id.toString(),
        "PayPal did not return an approval URL"
      ).catch(() => undefined);
      return createErrorResponse(
        "PayPal did not return an approval URL. Please try again.",
        502
      );
    }

    payment.paypalOrderId = order.id;
    payment.gatewayAttempt = {
      ...payment.gatewayAttempt!,
      checkoutUrl: order.approveUrl,
      currency,
    };
    await payment.save();

    return createSuccessResponse(
      {
        orderId: order.id,
        approveUrl: order.approveUrl,
        payment: {
          id: payment._id,
          amount: payment.amount,
          status: payment.status,
        },
      },
      "PayPal order created"
    );
  } catch (error) {
    console.error("Error in POST /api/invoices/[id]/paypal/create-order:", error);
    return handleApiError(error);
  }
}
