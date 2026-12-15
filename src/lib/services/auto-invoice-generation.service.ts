/**
 * PropertyPro - Auto Invoice Generation Service
 * Service for automatically generating invoices from lease terms
 */

import mongoose, { ClientSession, HydratedDocument } from "mongoose";
import { CommunicationLog, Invoice, Lease, Payment } from "@/models";
import {
  InvoiceStatus,
  InvoiceType,
  ILease,
  IInvoice,
  LeaseStatus,
  PaymentType,
  PaymentStatus,
} from "@/types";
import { connectDB } from "@/lib/db";
import { EmailService } from "@/lib/email-service";
import { buildInvoiceEmailHtml } from "@/lib/templates/invoice-email-template";
import { generateInvoicePdfBuffer } from "@/lib/services/invoice-pdf.service";
import { formatCurrency } from "@/lib/utils/formatting";
import {
  calculateProratedMonthlyRent,
  getLeaseRentDueDates,
} from "@/lib/billing/date-algorithms";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";
import {
  getAdvancePaymentConfigError,
  getGeneratedInvoiceStatus,
  shouldEmailGeneratedInvoice,
} from "@/lib/invoice/generation-algorithms";

export interface InvoiceGenerationConfig {
  generateOnLeaseCreation: boolean;
  generateMonthlyRent: boolean;
  generateSecurityDeposit: boolean;
  advanceMonths: number;
  gracePeriodDays: number;
  autoIssue: boolean;
  autoEmail: boolean;
}

export interface GenerationResult {
  success: boolean;
  invoicesGenerated: number;
  invoiceIds: string[];
  errors: string[];
  warnings: string[];
  emailsSent: number;
}

export interface InvoiceGenerationOptions {
  session?: ClientSession;
  skipEmail?: boolean;
}

export class AutoInvoiceGenerationService {
  private defaultConfig: InvoiceGenerationConfig = {
    generateOnLeaseCreation: true,
    generateMonthlyRent: true,
    generateSecurityDeposit: true,
    advanceMonths: 0,
    gracePeriodDays: 5,
    autoIssue: false,
    autoEmail: false,
  };

  /**
   * Generate invoices for a new lease
   */
  async generateInvoicesForLease(
    leaseId: string,
    config: Partial<InvoiceGenerationConfig> = {},
    options: InvoiceGenerationOptions = {},
  ): Promise<GenerationResult> {
    const finalConfig = { ...this.defaultConfig, ...config };

    const result: GenerationResult = {
      success: false,
      invoicesGenerated: 0,
      invoiceIds: [],
      errors: [],
      warnings: [],
      emailsSent: 0,
    };

    try {
      const advancePaymentError = getAdvancePaymentConfigError(
        finalConfig.advanceMonths
      );
      if (advancePaymentError) {
        result.errors.push(advancePaymentError);
        return result;
      }

      // Connect to database
      if (!options.session && mongoose.connection.readyState !== 1) {
        await connectDB();
      }

      // Get lease details

      const lease = await Lease.findById(leaseId)
        .populate("tenantId propertyId")
        .session(options.session ?? null);

      if (!lease) {
        throw new Error("Lease not found");
      }

      // An ended lease must never be (re-)billed: termination/expiry voided its
      // post-cutoff charges, and because the period-idempotency check skips
      // CANCELLED invoices, regeneration would resurrect exactly those charges.
      const endedStatuses: string[] = [
        LeaseStatus.TERMINATED,
        LeaseStatus.EXPIRED,
        LeaseStatus.RENEWED,
      ];
      if (endedStatuses.includes(lease.status)) {
        throw new Error(`Cannot generate invoices for a ${lease.status} lease`);
      }

      // Legacy double-billing guard. The Invoice is now the ONLY charge — the
      // standalone Payment-obligation paradigm (a Payment with no invoiceId that
      // IS the charge) has been retired along with its services. This guard is
      // retained as a safety net for LEGACY leases that were billed as
      // obligations before `src/scripts/migrate-obligations-to-invoices.ts` was
      // run: raising invoices for a charge such a lease already owes as a
      // standalone payment would bill the tenant twice. It goes inert once the
      // migration has converted those obligations into invoices. Detect per
      // charge type and skip only that type.
      //
      // Only ACTIVE obligations count: CANCELLED/FAILED/REFUNDED payments are
      // voided and must not block billing (otherwise a single stale/reverted
      // payment silently stops all future invoice generation for the lease).
      // `invoiceId: null` matches both explicit-null and unset (a payment tied
      // to an invoice carries invoiceId, so those are excluded).
      const activeObligation = {
        $nin: [
          PaymentStatus.CANCELLED,
          PaymentStatus.FAILED,
          PaymentStatus.REFUNDED,
        ],
      };
      const [standaloneRentPayments, standaloneDepositPayments] =
        await Promise.all([
          Payment.countDocuments({
            leaseId: lease._id,
            type: PaymentType.RENT,
            invoiceId: null,
            status: activeObligation,
            deletedAt: null,
          }).session(options.session ?? null),
          Payment.countDocuments({
            leaseId: lease._id,
            type: PaymentType.SECURITY_DEPOSIT,
            invoiceId: null,
            status: activeObligation,
            deletedAt: null,
          }).session(options.session ?? null),
        ]);

      const generatedInvoices: HydratedDocument<IInvoice>[] = [];

      // Generate security deposit invoice if needed

      if (
        finalConfig.generateSecurityDeposit &&
        lease.terms.securityDeposit > 0
      ) {
        if (standaloneDepositPayments > 0) {
          result.warnings.push(
            `Skipped security deposit invoice: lease already has ${standaloneDepositPayments} standalone security-deposit payment obligation(s) (double-billing guard).`,
          );
        } else {
          try {
            const existingDepositInvoice = await Invoice.findOne({
              leaseId: lease._id,
              category: InvoiceType.SECURITY_DEPOSIT,
              status: { $ne: InvoiceStatus.CANCELLED },
              deletedAt: null,
            }).session(options.session ?? null);
            let canonicalDepositInvoice = existingDepositInvoice;
            if (!existingDepositInvoice) {
              const securityDepositInvoice =
                await this.generateSecurityDepositInvoice(
                  lease,
                  options.session,
                );

              generatedInvoices.push(securityDepositInvoice);
              result.invoiceIds.push(securityDepositInvoice._id.toString());
              result.invoicesGenerated++;
              canonicalDepositInvoice = securityDepositInvoice;
            }
            if (canonicalDepositInvoice) {
              await securityDepositAccountingService.syncFromInvoice(
                String(canonicalDepositInvoice._id),
                undefined,
                { session: options.session },
              );
            }
          } catch (error) {
            result.errors.push(`Security deposit invoice: ${error}`);
          }
        }
      }

      // Generate monthly rent invoices

      if (finalConfig.generateMonthlyRent) {
        if (standaloneRentPayments > 0) {
          result.warnings.push(
            `Skipped monthly rent invoices: lease already has ${standaloneRentPayments} standalone rent payment obligation(s) (double-billing guard).`,
          );
        } else {
          // The sink is filled as each invoice is saved, so invoices created
          // before a mid-loop failure still reach result.invoiceIds and can
          // be cancelled by the caller's rollback instead of being orphaned.
          const rentInvoices: HydratedDocument<IInvoice>[] = [];
          try {
            await this.generateMonthlyRentInvoices(
              lease,
              finalConfig,
              rentInvoices,
              options.session,
            );
          } catch (error) {
            result.errors.push(`Monthly rent invoices: ${error}`);
          } finally {
            generatedInvoices.push(...rentInvoices);
            result.invoiceIds.push(
              ...rentInvoices.map((inv) => inv._id.toString()),
            );
            result.invoicesGenerated += rentInvoices.length;
          }
        }
      }

      if (
        generatedInvoices.length > 0 &&
        finalConfig.autoEmail &&
        !options.skipEmail
      ) {
        try {
          const { sent, failures } = await this.emailGeneratedInvoices(
            lease,
            generatedInvoices,
          );
          result.emailsSent += sent;
          if (failures.length > 0) {
            result.errors.push(...failures);
          }
        } catch (error) {
          console.error("❌ Failed to auto-email invoices:", error);
          result.errors.push(
            `Auto-email invoices failed: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
      }

      // Success means "completed without errors". Generating zero invoices is a
      // valid outcome (e.g. the double-billing guard intentionally skipped a
      // charge type already billed via standalone payments) and must not be
      // reported as a failure.
      result.success = result.errors.length === 0;

      return result;
    } catch (error) {
      console.error("❌ Invoice generation failed:", error);
      result.errors.push(`General error: ${error}`);
      return result;
    }
  }

  /**
   * Generate security deposit invoice
   */
  private async generateSecurityDepositInvoice(
    lease: ILease,
    session?: ClientSession,
  ): Promise<HydratedDocument<IInvoice>> {
    const dueDate = new Date(lease.startDate);
    dueDate.setDate(dueDate.getDate() - 7); // Due 7 days before move-in

    // Issue date should be before due date
    const issueDate = new Date(dueDate);
    issueDate.setDate(issueDate.getDate() - 7); // Issue 7 days before due date

    // Generate unique invoice number
    const invoiceNumber = this.generateInvoiceNumber("SD");

    const invoice = new Invoice({
      invoiceNumber,
      tenantId: lease.tenantId,
      propertyId: lease.propertyId,
      leaseId: lease._id,
      unitId: lease.unitId,
      category: InvoiceType.SECURITY_DEPOSIT,
      issueDate,
      dueDate,
      status: getGeneratedInvoiceStatus(issueDate, true),
      subtotal: lease.terms.securityDeposit,
      totalAmount: lease.terms.securityDeposit,
      balanceRemaining: lease.terms.securityDeposit,
      gracePeriodEnd: new Date(
        dueDate.getTime() +
          (lease.terms.paymentConfig?.lateFeeConfig?.gracePeriodDays ?? 5) *
            24 *
            60 *
            60 *
            1000
      ),
      lineItems: [
        {
          description: "Security Deposit",
          amount: lease.terms.securityDeposit,
          type: InvoiceType.SECURITY_DEPOSIT,
          quantity: 1,
          unitPrice: lease.terms.securityDeposit,
        },
      ],
    });

    return await invoice.save({ session });
  }

  /** Deliver invoices only after their lifecycle transaction has committed. */
  async emailInvoicesForLease(
    leaseId: string,
    invoiceIds: string[],
  ): Promise<{ sent: number; failures: string[] }> {
    if (invoiceIds.length === 0) return { sent: 0, failures: [] };
    if (mongoose.connection.readyState !== 1) {
      await connectDB();
    }
    const lease = await Lease.findById(leaseId).populate("tenantId propertyId");
    if (!lease) throw new Error("Lease not found for invoice delivery");
    if (!lease.terms?.paymentConfig?.autoEmailInvoices) {
      return { sent: 0, failures: [] };
    }
    const invoices = await Invoice.find({ _id: { $in: invoiceIds } });
    return this.emailGeneratedInvoices(lease, invoices);
  }

  private async emailGeneratedInvoices(
    lease: HydratedDocument<ILease>,
    invoices: HydratedDocument<IInvoice>[],
  ): Promise<{ sent: number; failures: string[] }> {
    const failures: string[] = [];
    const leaseData =
      typeof lease.toObject === "function" ? lease.toObject() : (lease as any);

    const tenant = (leaseData.tenantId as any) || null;
    const property = (leaseData.propertyId as any) || null;

    if (!tenant || !tenant.email) {
      failures.push(
        "Tenant email not available for automatic invoice delivery",
      );
      return { sent: 0, failures };
    }

    const tenantName =
      [tenant.firstName, tenant.lastName].filter(Boolean).join(" ").trim() ||
      "Tenant";
    // Leave undefined when unknown so the template omits the row rather than
    // printing the literal word "Property".
    const propertyName: string | undefined = property?.name || undefined;
    const emailService = new EmailService();

    // App-wide currency and branding via the canonical global-owner resolvers
    // (an arbitrary ADMIN-role lookup missed custom admin roles and could pick
    // a different admin than the one whose settings the UI edits).
    const { resolveGlobalCurrencyCode, resolveBrandIdentity } = await import(
      "@/lib/utils/company-info-server"
    );
    const [currencyCode, brand] = await Promise.all([
      resolveGlobalCurrencyCode(),
      resolveBrandIdentity(),
    ]);

    let sent = 0;

    for (const invoice of invoices) {
      if (invoice.emailSent) continue;
      if (
        !shouldEmailGeneratedInvoice(
          invoice.status,
          new Date(invoice.issueDate)
        )
      ) {
        continue;
      }

      // Mark the invoice as delivered AS the claim, not after the send.
      //
      // Previously `emailSent` was written only once SMTP had accepted the
      // message, guarded by a claim token that went stale after 15 minutes. Any
      // interruption between "SMTP accepted" and "flag persisted" — a slow send
      // outrunning the stale window, a crash, a failed write — left the flag
      // unset, and the invoice-status cron then re-sent the very same invoice
      // on every subsequent run, forever.
      //
      // Reserving up front inverts the failure mode: a crash now means one
      // notice that was never sent (recoverable, and visible in the failure
      // log) instead of an unbounded stream of duplicates. A definite failure
      // below releases the reservation so the next run retries.
      const claimedAt = new Date();
      const claimToken = new mongoose.Types.ObjectId().toString();
      const claimed = await Invoice.findOneAndUpdate(
        { _id: invoice._id, emailSent: { $ne: true } },
        {
          $set: {
            emailSent: true,
            emailSentDate: claimedAt,
            "metadata.autoEmailClaimToken": claimToken,
            "metadata.autoEmailClaimedAt": claimedAt,
          },
        },
        { new: true }
      );
      if (!claimed) continue;

      try {
        const populatedInvoice = await Invoice.findById(invoice._id)
          .populate("tenantId", "firstName lastName email")
          .populate("propertyId", "name address units._id units.unitNumber")
          .lean();

        if (!populatedInvoice) {
          throw new Error("Invoice not found for email generation");
        }

        const invoiceData = populatedInvoice as unknown as IInvoice & {
          tenantId?: any;
          propertyId?: any;
        };

        const pdfBuffer = await generateInvoicePdfBuffer(invoiceData);

        const amountDue = Number(
          invoiceData.balanceRemaining ??
            invoiceData.totalAmount ??
            invoiceData.subtotal ??
            0,
        );
        const dueDate = invoiceData.dueDate
          ? new Date(invoiceData.dueDate)
          : undefined;
        const formattedAmount = formatCurrency(amountDue, currencyCode);
        const dueDateText = dueDate
          ? ` due on ${dueDate.toLocaleDateString()}`
          : "";

        const plainMessage = `Hello ${tenantName},\n\nPlease find your invoice ${
          invoiceData.invoiceNumber || invoiceData._id
        } attached. The total due is ${formattedAmount}${dueDateText}.\n\nYou can view and pay this invoice through your ${
          brand.name
        } tenant portal.\n\nThank you.`;

        const emailHtml = buildInvoiceEmailHtml({
          message: plainMessage,
          // Prefer the invoice's own populated property; fall back to the lease's.
          propertyName: invoiceData.propertyId?.name || propertyName,
          tenantName,
          invoiceNumber: invoiceData.invoiceNumber,
          amountDue,
          dueDate,
          currencyCode,
          companyName: brand.name,
          brandColor: brand.color,
          portalUrl: brand.appUrl,
        });

        const emailSent = await emailService.sendEmailWithAttachments(
          tenant.email,
          {
            subject: `Invoice ${invoiceData.invoiceNumber || invoiceData._id} - ${
              invoiceData.propertyId?.name || propertyName || brand.name
            }`,
            html: emailHtml,
            text: plainMessage,
          },
          [
            {
              filename: `${invoiceData.invoiceNumber || "lease-invoice"}.pdf`,
              content: pdfBuffer,
              contentType: "application/pdf",
            },
          ],
        );

        if (!emailSent) {
          throw new Error("Email service returned false");
        }

        // The reservation already carries emailSent/emailSentDate; all that is
        // left is to clear the claim bookkeeping. A failure here is harmless —
        // the delivery flag is what stops a resend.
        await Invoice.updateOne(
          {
            _id: invoice._id,
            "metadata.autoEmailClaimToken": claimToken,
          },
          {
            $unset: {
              "metadata.autoEmailClaimToken": 1,
              "metadata.autoEmailClaimedAt": 1,
            },
          }
        ).catch((trackingError) =>
          console.error(
            "Invoice email sent but claim cleanup failed:",
            trackingError
          )
        );

        // Record the delivery in the tenant's communication history. Advisory
        // only: the invoice's own emailSent flag remains the dedupe authority.
        await CommunicationLog.create({
          channel: "email",
          kind: "invoice_delivery",
          dedupeKey: `invoice_delivery:${String(invoice._id)}:s1`,
          status: "sent",
          attempts: 1,
          recipientUserId: tenant._id,
          recipientEmail: String(tenant.email).toLowerCase(),
          recipientRole: "tenant",
          invoiceId: invoice._id,
          leaseId: leaseData._id,
          propertyId: property?._id,
          subject: `Invoice ${invoiceData.invoiceNumber || invoiceData._id}`,
          sentAt: new Date(),
          lastAttemptAt: new Date(),
          metadata: { automatic: true },
        }).catch(() => undefined);

        sent += 1;
      } catch (error) {
        // Release the reservation so the next run may retry: this branch only
        // runs on a definite failure, where nothing reached the tenant.
        await Invoice.updateOne(
          {
            _id: invoice._id,
            "metadata.autoEmailClaimToken": claimToken,
          },
          {
            $set: { emailSent: false },
            $unset: {
              emailSentDate: 1,
              "metadata.autoEmailClaimToken": 1,
              "metadata.autoEmailClaimedAt": 1,
            },
          }
        ).catch(() => undefined);
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        const identifier = invoice.invoiceNumber || invoice._id.toString();
        const failureMessage = `Failed to email invoice ${identifier}: ${errorMessage}`;
        console.error(`❌ ${failureMessage}`);
        failures.push(failureMessage);
      }
    }

    return { sent, failures };
  }

  /**
   * Generate monthly rent invoices for the lease duration
   */
  private async generateMonthlyRentInvoices(
    lease: ILease,
    config: InvoiceGenerationConfig,
    // Filled progressively so the caller sees partial results on failure.
    invoices: HydratedDocument<IInvoice>[],
    session?: ClientSession,
  ): Promise<HydratedDocument<IInvoice>[]> {
    const rentDueDay = lease.terms.paymentConfig?.rentDueDay || 1;
    const dueDates = getLeaseRentDueDates(
      new Date(lease.startDate),
      new Date(lease.endDate),
      rentDueDay
    );

    for (const dueDate of dueDates) {
      try {
        // Idempotency: never create a second rent invoice for the same lease
        // and due day. Guards double-clicks and repeated generation runs.
        const dayStart = new Date(dueDate);
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(dueDate);
        dayEnd.setHours(23, 59, 59, 999);

        const existing = await Invoice.findOne({
          leaseId: lease._id,
          category: InvoiceType.RENT,
          dueDate: { $gte: dayStart, $lte: dayEnd },
          // Cancelled invoices (e.g. from a rolled-back activation) must not
          // block regeneration for the same due day.
          status: { $ne: InvoiceStatus.CANCELLED },
          deletedAt: null,
        }).session(session ?? null);

        if (!existing) {
          const invoice = await this.generateMonthlyRentInvoice(
            lease,
            dueDate,
            config,
            session,
          );
          invoices.push(invoice);
        }
      } catch (error) {
        // The unique (leaseId, category, dueDate) index means a concurrent
        // run already created this period — that is the idempotent outcome,
        // not a failure.
        const duplicate = error as {
          code?: number;
          keyPattern?: Record<string, number>;
        };
        const isPeriodCollision =
          duplicate.code === 11000 &&
          Boolean(
            duplicate.keyPattern?.dueDate ||
              duplicate.keyPattern?.billingPeriodKey
          );
        if (isPeriodCollision) {
          console.warn(
            `Rent invoice for ${dueDate} already exists (concurrent generation); skipping`,
          );
        } else {
          console.error(
            `Failed to generate invoice for ${dueDate}:`,
            error,
          );
          throw error;
        }
      }

    }

    return invoices;
  }

  /**
   * Generate a single monthly rent invoice
   */
  private async generateMonthlyRentInvoice(
    lease: ILease,
    dueDate: Date,
    config: InvoiceGenerationConfig,
    session?: ClientSession,
  ): Promise<HydratedDocument<IInvoice>> {
    const issueDate = new Date(dueDate);
    issueDate.setDate(issueDate.getDate() - 7); // Issue 7 days before due

    // First and last months can be partial and need proration
    const startDate = new Date(lease.startDate);
    const leaseEndDate = new Date(lease.endDate);
    const isFirstMonth =
      dueDate.getMonth() === startDate.getMonth() &&
      dueDate.getFullYear() === startDate.getFullYear();
    const isLastMonth =
      dueDate.getMonth() === leaseEndDate.getMonth() &&
      dueDate.getFullYear() === leaseEndDate.getFullYear();

    let rentAmount = lease.terms.rentAmount;
    let description = "Monthly Rent";

    if (
      (isFirstMonth || isLastMonth) &&
      lease.terms.paymentConfig?.prorationEnabled
    ) {
      const calculatedProration = calculateProratedMonthlyRent(
        lease.terms.rentAmount,
        startDate,
        leaseEndDate,
        dueDate,
        true,
        lease.terms.paymentConfig?.roundingMethod || "round"
      );
      const minimumProration = Math.max(
        0,
        Number(lease.terms.paymentConfig?.minimumProrationCharge ?? 0)
      );
      const proratedAmount = Math.min(
        rentAmount,
        Math.max(calculatedProration, minimumProration)
      );
      if (proratedAmount < rentAmount) {
        rentAmount = proratedAmount;
        description = "Monthly Rent (Prorated)";
      }
    }

    // Generate unique invoice number
    const invoiceNumber = this.generateInvoiceNumber("RENT");

    const invoice = new Invoice({
      invoiceNumber,
      tenantId: lease.tenantId,
      propertyId: lease.propertyId,
      leaseId: lease._id,
      unitId: lease.unitId,
      category: InvoiceType.RENT,
      // Always use the real issue date (7 days before due). Setting it to "now"
      // made the pre-save hook flip every future SCHEDULED invoice to ISSUED
      // immediately, so a whole lease's rent showed as outstanding at once.
      issueDate,
      dueDate,
      status: getGeneratedInvoiceStatus(issueDate, config.autoIssue),
      subtotal: rentAmount,
      totalAmount: rentAmount,
      balanceRemaining: rentAmount,
      gracePeriodEnd: new Date(
        dueDate.getTime() + config.gracePeriodDays * 24 * 60 * 60 * 1000,
      ),
      lineItems: [
        {
          description,
          amount: rentAmount,
          type: InvoiceType.RENT,
          quantity: 1,
          unitPrice: rentAmount,
          dueDate,
        },
      ],
    });

    return await invoice.save({ session });
  }

  /**
   * Generate advance payment invoices
   */
  async generateAdvancePaymentInvoices(
    _leaseId: string,
    months: number,
  ): Promise<GenerationResult> {
    return {
      success: false,
      invoicesGenerated: 0,
      invoiceIds: [],
      errors: [
        getAdvancePaymentConfigError(months) ||
          "Advance-payment invoice generation is disabled; use the canonical monthly rent schedule",
      ],
      warnings: [],
      emailsSent: 0,
    };
  }

  /**
   * Update invoice statuses based on current date
   */
  async updateInvoiceStatuses(): Promise<void> {
    const now = new Date();

    // Update scheduled invoices to issued if issue date has passed
    await Invoice.updateMany(
      {
        status: InvoiceStatus.SCHEDULED,
        issueDate: { $lte: now },
      },
      {
        $set: { status: InvoiceStatus.ISSUED },
      },
    );

    // Update issued/partial invoices to overdue if due date has passed
    await Invoice.updateMany(
      {
        status: { $in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIAL] },
        dueDate: { $lt: now },
        balanceRemaining: { $gt: 0 },
      },
      {
        $set: { status: InvoiceStatus.OVERDUE },
      },
    );
  }

  /**
   * Generate a unique invoice number
   */
  private generateInvoiceNumber(prefix: string = "INV"): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    // ObjectId entropy avoids the same-millisecond collisions produced by the
    // former six timestamp digits when a schedule was generated quickly.
    const uniqueSuffix = new mongoose.Types.ObjectId()
      .toHexString()
      .slice(-8)
      .toUpperCase();

    return `${prefix}-${year}${month}${day}-${uniqueSuffix}`;
  }
}

export const autoInvoiceGenerationService = new AutoInvoiceGenerationService();
