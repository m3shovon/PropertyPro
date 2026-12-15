/**
 * PropertyPro - Invoice Stripe Checkout Session API
 * Creates a hosted Stripe Checkout Session for an invoice and returns the redirect URL.
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { auth } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import { Invoice, User, ensurePaymentIndexes } from "@/models";
import { PaymentStatus, PaymentMethod, PaymentType } from "@/types";
import { getStripeClient } from "@/lib/stripe";
import { getPaymentCurrency } from "@/lib/services/payment-config.service";
import { stripePaymentService } from "@/lib/services/stripe-payment.service";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { resolveTenantIdentityContext, isOwnedTenantId } from "@/lib/tenant-utils";
import { toMinorUnits } from "@/lib/payments/amounts";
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

    const invoice = await Invoice.findById(invoiceId)
      .populate("tenantId", "firstName lastName email")
      .populate("propertyId", "name");

    if (!invoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    const tenantRef = invoice.tenantId as
      | { _id?: Types.ObjectId; email?: string; firstName?: string; lastName?: string }
      | null;
    const tenantIdRef = tenantRef?._id;
    if (!tenantIdRef) {
      return createErrorResponse(
        "Invoice tenant profile is unavailable. Please record this payment manually.",
        400
      );
    }

    // A tenant may own an invoice under either identity id (User _id or
    // Tenant-profile _id) because of documented identity drift, so match the
    // whole identity set rather than a single id.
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
        "Payment amount is below the minimum accepted by the card processor",
        400
      );
    }

    // For a tenant paying their own invoice the authenticated user is the payer;
    // resolve the User by that id so a drifted invoice.tenantId (Tenant-profile
    // _id) doesn't miss the Stripe customer. Staff-initiated charges keep using
    // the invoice's tenant ref.
    const payerUserId = accessProfile.isTenant ? userId : tenantIdRef.toString();
    const tenant = await User.findById(payerUserId);
    if (!tenant) {
      return createErrorResponse("Tenant not found", 404);
    }

    const customer = await stripePaymentService.createOrGetCustomer(
      tenant._id.toString(),
      tenant.email,
      `${tenant.firstName} ${tenant.lastName}`.trim()
    );

    const attempt = await acquireInvoiceGatewayAttempt({
      invoiceId: invoice._id.toString(),
      balanceRemaining: invoice.balanceRemaining,
      provider: "stripe",
      flow: "checkout",
      paymentData: {
        tenantId: tenantIdRef,
        propertyId: invoice.propertyId._id,
        leaseId: invoice.leaseId,
        invoiceId: invoice._id,
        amount,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        status: PaymentStatus.PENDING,
        type: PaymentType.INVOICE,
        dueDate: invoice.dueDate,
        description: `Online payment for invoice ${invoice.invoiceNumber}`,
        createdBy: userId,
        stripeCustomerId: customer.id,
      },
    });
    const payment = attempt.payment;

    if (!attempt.created) {
      if (
        !canReuseInvoiceGatewayAttempt(
          payment,
          "stripe",
          amount,
          "checkout"
        ) ||
        !payment.stripeCheckoutSessionId ||
        !payment.gatewayAttempt?.checkoutUrl
      ) {
        return createErrorResponse(
          "Another checkout is already active for this invoice balance. Complete it or wait for it to finish before starting a new one.",
          409
        );
      }
      return createSuccessResponse(
        {
          url: payment.gatewayAttempt.checkoutUrl,
          sessionId: payment.stripeCheckoutSessionId,
          payment: {
            id: payment._id,
            amount: payment.amount,
            status: payment.status,
          },
          reused: true,
        },
        "Existing checkout session reused"
      );
    }

    const origin = resolveRequestOrigin(request);

    const returnPath = `/dashboard/accounting/invoices/${invoice._id.toString()}`;
    const successUrl = `${origin}${returnPath}?payment=success&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${origin}${returnPath}?payment=canceled`;

    const stripe = await getStripeClient();
    // Stripe expects a lowercase ISO currency code; resolve from settings
    // instead of hardcoding USD.
    const stripeCurrency = (await getPaymentCurrency()).toLowerCase();
    let checkoutSession;
    try {
      checkoutSession = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          customer: customer.id,
          client_reference_id: payment._id.toString(),
          success_url: successUrl,
          cancel_url: cancelUrl,
          payment_intent_data: {
            description: `Invoice ${invoice.invoiceNumber}`,
            metadata: {
              source: "PropertyPro",
              paymentId: payment._id.toString(),
              invoiceId: invoice._id.toString(),
              invoiceNumber: invoice.invoiceNumber,
              tenantId: tenant._id.toString(),
              propertyId: invoice.propertyId._id.toString(),
              leaseId: invoice.leaseId?.toString() || "",
            },
          },
          metadata: {
            source: "PropertyPro",
            paymentId: payment._id.toString(),
            invoiceId: invoice._id.toString(),
            invoiceNumber: invoice.invoiceNumber,
            tenantId: tenant._id.toString(),
          },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: stripeCurrency,
                // Zero-decimal currencies (JPY, KRW, …) must NOT be multiplied by
                // 100; toMinorUnits handles both cases.
                unit_amount: toMinorUnits(amount, stripeCurrency),
                product_data: {
                  name: `Invoice ${invoice.invoiceNumber}`,
                  description: `Payment to ${
                    (invoice.propertyId as { name?: string } | null)?.name ||
                    "property"
                  }`,
                },
              },
            },
          ],
        },
        {
          idempotencyKey: `checkout-session-${payment._id.toString()}`,
        },
      );
    } catch (error) {
      await failInvoiceGatewayAttempt(
        payment._id.toString(),
        "Stripe checkout initialization failed",
      );
      throw error;
    }

    payment.stripeCheckoutSessionId = checkoutSession.id;
    if (checkoutSession.payment_intent) {
      payment.stripePaymentIntentId =
        typeof checkoutSession.payment_intent === "string"
          ? checkoutSession.payment_intent
          : checkoutSession.payment_intent.id;
    }
    payment.gatewayAttempt = {
      ...payment.gatewayAttempt!,
      checkoutUrl: checkoutSession.url || undefined,
      currency: stripeCurrency,
      amountMinor: toMinorUnits(amount, stripeCurrency),
    };
    await payment.save();

    return createSuccessResponse(
      {
        url: checkoutSession.url,
        sessionId: checkoutSession.id,
        payment: {
          id: payment._id,
          amount: payment.amount,
          status: payment.status,
        },
      },
      "Checkout session created"
    );
  } catch (error) {
    console.error(
      "Error in POST /api/invoices/[id]/checkout-session:",
      error
    );
    return handleApiError(error);
  }
}
