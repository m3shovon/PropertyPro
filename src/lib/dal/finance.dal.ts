import { ClientSession, Types } from "mongoose";
import { Invoice, Lease, Payment } from "@/models";
import { InvoiceStatus, PaymentMethod, PaymentStatus } from "@/types";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";

export type BillingDataMode = "invoice" | "legacy_payment";

export interface BillingSummary {
  dataMode: BillingDataMode;
  fallbackUsed: boolean;
  dueCount: number;
  overdueCount: number;
  outstandingCount: number;
  totalOutstanding: number;
  totalOverdue: number;
  nextDueDate?: Date;
}

export interface OutstandingCharge {
  chargeId: string;
  invoiceId: string;
  invoiceNumber: string;
  dueDate: Date;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  status: string;
  daysOverdue: number;
  dataMode: BillingDataMode;
}

export interface PaymentApplication {
  invoiceId: string;
  amountApplied: number;
  remainingBalance: number;
  fullyPaid: boolean;
}

export interface PaymentAllocationResult {
  paymentId: string;
  totalAmountApplied: number;
  applicationsApplied: PaymentApplication[];
  remainingPaymentAmount: number;
  transactional: boolean;
}

export interface PaymentContext {
  tenantId: Types.ObjectId;
  propertyId: Types.ObjectId;
  leaseId?: Types.ObjectId;
}

type SessionOptions = {
  session?: ClientSession;
};

type AllocateOptions = SessionOptions & {
  useTransaction?: boolean;
};

type BillingDocument = {
  dueDate?: Date | string;
  amount?: number;
  amountPaid?: number;
  totalAmount?: number;
  balanceRemaining?: number;
  status?: string;
};

type InvoiceSnapshot = {
  invoiceId: Types.ObjectId;
  amountPaid: number;
  balanceRemaining: number;
  status: InvoiceStatus;
  paymentIds: Types.ObjectId[];
  lastPaymentDate?: Date;
  appliedAmount: number;
};

const TERMINAL_PAYMENT_STATUSES = [
  PaymentStatus.CANCELLED,
  PaymentStatus.FAILED,
  PaymentStatus.REFUNDED,
];

const OUTSTANDING_INVOICE_STATUSES = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
];

function asObjectId(value: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return new Types.ObjectId(value);
}

function sameId(left: unknown, right: unknown): boolean {
  return Boolean(left && right && String(left) === String(right));
}

function money(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) / 100 : 0;
}

function outstandingAmount(document: BillingDocument): number {
  if (document.balanceRemaining !== undefined) {
    return Math.max(0, money(document.balanceRemaining));
  }
  return Math.max(0, money(document.amount) - money(document.amountPaid));
}

function invoiceStatusAfterPayment(
  invoice: {
    issueDate?: Date;
    dueDate?: Date;
    totalAmount?: number;
  },
  amountPaid: number,
  balanceRemaining: number,
): InvoiceStatus {
  const now = new Date();
  if (balanceRemaining <= 0 && money(invoice.totalAmount) > 0) {
    return InvoiceStatus.PAID;
  }
  if (invoice.dueDate && invoice.dueDate < now) {
    return InvoiceStatus.OVERDUE;
  }
  if (amountPaid > 0) {
    return InvoiceStatus.PARTIAL;
  }
  if (invoice.issueDate && invoice.issueDate <= now) {
    return InvoiceStatus.ISSUED;
  }
  return InvoiceStatus.SCHEDULED;
}

function summarizeDocuments(
  documents: BillingDocument[],
  dataMode: BillingDataMode,
): BillingSummary {
  const now = new Date();
  const withDates = documents.map((document) => ({
    document,
    dueDate: document.dueDate ? new Date(document.dueDate) : undefined,
    balance: outstandingAmount(document),
  }));
  const unpaid = withDates.filter(({ balance }) => balance > 0);
  const outstanding = unpaid.filter(
    ({ document }) =>
      dataMode === "legacy_payment" ||
      OUTSTANDING_INVOICE_STATUSES.includes(document.status as InvoiceStatus),
  );
  const overdue = outstanding.filter(({ dueDate }) => dueDate && dueDate < now);
  const nextDueDate = unpaid
    .filter(({ dueDate }) => dueDate && dueDate > now)
    .sort(
      (left, right) => left.dueDate!.getTime() - right.dueDate!.getTime(),
    )[0]?.dueDate;

  return {
    dataMode,
    fallbackUsed: dataMode === "legacy_payment",
    dueCount: withDates.filter(({ dueDate }) => dueDate && dueDate <= now)
      .length,
    overdueCount: overdue.length,
    outstandingCount: outstanding.length,
    totalOutstanding: money(
      outstanding.reduce((sum, item) => sum + item.balance, 0),
    ),
    totalOverdue: money(overdue.reduce((sum, item) => sum + item.balance, 0)),
    nextDueDate,
  };
}

export class FinanceDAL {
  async getLeaseBillingSummary(
    leaseId: string,
    options: SessionOptions = {},
  ): Promise<BillingSummary> {
    const leaseObjectId = asObjectId(leaseId, "lease ID");
    const invoices = await Invoice.find({
      leaseId: leaseObjectId,
      deletedAt: null,
    })
      .select("dueDate totalAmount amountPaid balanceRemaining status")
      .session(options.session ?? null)
      .lean();

    // Invoice is canonical as soon as any invoice exists for the lease.
    // Never add legacy obligations beside it; doing so double-counts charges.
    if (invoices.length > 0) {
      return summarizeDocuments(
        invoices.filter(
          (invoice) => invoice.status !== InvoiceStatus.CANCELLED,
        ),
        "invoice",
      );
    }

    const legacyPayments = await Payment.find({
      leaseId: leaseObjectId,
      invoiceId: null,
      status: { $nin: TERMINAL_PAYMENT_STATUSES },
      deletedAt: null,
    })
      .select("dueDate amount amountPaid")
      .session(options.session ?? null)
      .lean();

    if (legacyPayments.length > 0) {
      return summarizeDocuments(legacyPayments, "legacy_payment");
    }

    return summarizeDocuments([], "invoice");
  }

  async getOutstandingCharges(
    tenantId: string,
    leaseId?: string,
    options: SessionOptions = {},
  ): Promise<{ dataMode: BillingDataMode; charges: OutstandingCharge[] }> {
    const tenantObjectId = asObjectId(tenantId, "tenant ID");
    const scope: Record<string, unknown> = {
      tenantId: tenantObjectId,
      deletedAt: null,
    };
    if (leaseId) {
      scope.leaseId = asObjectId(leaseId, "lease ID");
    }

    // Check the complete canonical scope first, not only unpaid invoices. A
    // paid canonical invoice must still suppress its old duplicate obligation.
    const canonicalInvoices = await Invoice.find(scope)
      .select(
        "invoiceNumber dueDate totalAmount amountPaid balanceRemaining status",
      )
      .sort({ dueDate: 1, createdAt: 1 })
      .session(options.session ?? null)
      .lean();

    if (canonicalInvoices.length > 0) {
      return {
        dataMode: "invoice",
        charges: canonicalInvoices
          .filter(
            (invoice) =>
              invoice.status !== InvoiceStatus.CANCELLED &&
              outstandingAmount(invoice) > 0,
          )
          .map((invoice) =>
            this.toOutstandingCharge(invoice, "invoice", String(invoice._id)),
          ),
      };
    }

    const legacyScope: Record<string, unknown> = {
      tenantId: tenantObjectId,
      invoiceId: null,
      status: { $nin: TERMINAL_PAYMENT_STATUSES },
      deletedAt: null,
    };
    if (leaseId) {
      legacyScope.leaseId = asObjectId(leaseId, "lease ID");
    }

    const legacyPayments = await Payment.find(legacyScope)
      .select("dueDate amount amountPaid status")
      .sort({ dueDate: 1, createdAt: 1 })
      .session(options.session ?? null)
      .lean();

    return {
      dataMode: legacyPayments.length > 0 ? "legacy_payment" : "invoice",
      charges: legacyPayments
        .filter((payment) => outstandingAmount(payment) > 0)
        .map((payment) =>
          this.toOutstandingCharge(
            payment,
            "legacy_payment",
            String(payment._id),
          ),
        ),
    };
  }

  async resolvePaymentContext(
    input: {
      tenantId: string;
      leaseId?: string;
      invoiceId?: string;
    },
    options: SessionOptions = {},
  ): Promise<PaymentContext> {
    const tenantId = asObjectId(input.tenantId, "tenant ID");
    const lease = input.leaseId
      ? await Lease.findById(asObjectId(input.leaseId, "lease ID"))
          .select("tenantId propertyId")
          .session(options.session ?? null)
          .lean()
      : null;
    const invoice = input.invoiceId
      ? await Invoice.findById(asObjectId(input.invoiceId, "invoice ID"))
          .select("tenantId propertyId leaseId")
          .session(options.session ?? null)
          .lean()
      : null;

    if (input.leaseId && !lease) {
      throw new Error("Lease not found");
    }
    if (input.invoiceId && !invoice) {
      throw new Error("Invoice not found");
    }
    if (lease && !sameId(lease.tenantId, tenantId)) {
      throw new Error("Lease does not belong to the specified tenant");
    }
    if (invoice && !sameId(invoice.tenantId, tenantId)) {
      throw new Error("Invoice does not belong to the specified tenant");
    }
    if (lease && invoice?.leaseId && !sameId(invoice.leaseId, lease._id)) {
      throw new Error("Invoice does not belong to the specified lease");
    }

    const propertyId = lease?.propertyId ?? invoice?.propertyId;
    if (!propertyId) {
      throw new Error(
        "propertyId could not be resolved. Provide leaseId or specificInvoiceId.",
      );
    }

    return {
      tenantId,
      propertyId: new Types.ObjectId(String(propertyId)),
      leaseId: lease?._id
        ? new Types.ObjectId(String(lease._id))
        : invoice?.leaseId
          ? new Types.ObjectId(String(invoice.leaseId))
          : undefined,
    };
  }

  async allocatePayment(
    input: {
      paymentId: string;
      paymentAmount: number;
      tenantId?: string;
      leaseId?: string;
      invoiceId?: string;
    },
    options: AllocateOptions = {},
  ): Promise<PaymentAllocationResult> {
    const run = (session?: ClientSession) =>
      this.allocatePaymentInSession(input, session);

    if (options.useTransaction === false || options.session) {
      return run(options.session);
    }
    return withOptionalTransaction(run);
  }

  async reversePayment(
    paymentId: string,
    options: AllocateOptions = {},
  ): Promise<{
    reversedAmount: number;
    affectedInvoices: string[];
    transactional: boolean;
  }> {
    const run = (session?: ClientSession) =>
      this.reversePaymentInSession(paymentId, session);

    if (options.useTransaction === false || options.session) {
      return run(options.session);
    }
    return withOptionalTransaction(run);
  }

  private async allocatePaymentInSession(
    input: {
      paymentId: string;
      paymentAmount: number;
      tenantId?: string;
      leaseId?: string;
      invoiceId?: string;
    },
    session?: ClientSession,
  ): Promise<PaymentAllocationResult> {
    const requestedAmount = money(input.paymentAmount);
    if (requestedAmount <= 0) {
      throw new Error("Payment amount must be greater than zero");
    }

    const payment = await Payment.findById(
      asObjectId(input.paymentId, "payment ID"),
    )
      .session(session ?? null)
      .lean();
    if (!payment) {
      throw new Error("Payment not found");
    }
    if (
      input.tenantId &&
      !sameId(payment.tenantId, asObjectId(input.tenantId, "tenant ID"))
    ) {
      throw new Error("Payment does not belong to the specified tenant");
    }
    if (
      input.leaseId &&
      payment.leaseId &&
      !sameId(payment.leaseId, asObjectId(input.leaseId, "lease ID"))
    ) {
      throw new Error("Payment does not belong to the specified lease");
    }
    if (TERMINAL_PAYMENT_STATUSES.includes(payment.status)) {
      throw new Error(`Cannot allocate a ${payment.status} payment`);
    }

    const paymentRecord = payment as typeof payment & {
      allocations?: Array<{ invoiceId?: Types.ObjectId; amount?: number }>;
    };
    const existingAllocations = paymentRecord.allocations ?? [];
    const explicitInvoiceId = input.invoiceId
      ? asObjectId(input.invoiceId, "invoice ID")
      : undefined;
    const existingExplicitAllocation = explicitInvoiceId
      ? existingAllocations.find((allocation) =>
          sameId(allocation?.invoiceId, explicitInvoiceId),
        )
      : undefined;
    if (existingExplicitAllocation) {
      const invoice = await Invoice.findById(explicitInvoiceId)
        .select("balanceRemaining")
        .session(session ?? null)
        .lean();
      if (!invoice) {
        throw new Error("Allocated invoice not found");
      }
      return {
        paymentId: String(payment._id),
        totalAmountApplied: 0,
        applicationsApplied: [
          {
            invoiceId: String(invoice._id),
            amountApplied: 0,
            remainingBalance: money(invoice.balanceRemaining),
            fullyPaid: money(invoice.balanceRemaining) <= 0,
          },
        ],
        remainingPaymentAmount: 0,
        transactional: Boolean(session),
      };
    }
    const allocatedAmount = money(
      existingAllocations.reduce(
        (sum, allocation) => sum + money(allocation?.amount),
        0,
      ),
    );
    // Older paid receipt records can predate amountPaid normalization. Keep
    // them usable without weakening new partial-payment accounting.
    const receivedAmount =
      payment.status === PaymentStatus.PAID
        ? Math.max(money(payment.amountPaid), money(payment.amount))
        : money(payment.amountPaid);
    const availableAmount = money(receivedAmount - allocatedAmount);
    if (availableAmount <= 0) {
      throw new Error("Payment has no unallocated received amount");
    }
    if (requestedAmount > availableAmount) {
      throw new Error(
        `Requested allocation exceeds unallocated received amount (${availableAmount.toFixed(2)})`,
      );
    }

    const invoiceFilter: Record<string, unknown> = {
      tenantId: payment.tenantId,
      deletedAt: null,
      balanceRemaining: { $gt: 0 },
      status: { $in: OUTSTANDING_INVOICE_STATUSES },
    };
    if (input.invoiceId) {
      invoiceFilter._id = explicitInvoiceId;
      invoiceFilter.status = { $ne: InvoiceStatus.CANCELLED };
      delete invoiceFilter.balanceRemaining;
    }
    if (input.leaseId) {
      invoiceFilter.leaseId = asObjectId(input.leaseId, "lease ID");
    } else if (payment.leaseId) {
      invoiceFilter.leaseId = payment.leaseId;
    }

    const invoices = await Invoice.find(invoiceFilter)
      .sort({ dueDate: 1, createdAt: 1 })
      .session(session ?? null);
    if (invoices.length === 0) {
      throw new Error("No outstanding invoices found for this payment");
    }

    let remainingAmount = requestedAmount;
    const applications: PaymentApplication[] = [];
    const snapshots: InvoiceSnapshot[] = [];

    try {
      for (const invoice of invoices) {
        if (remainingAmount <= 0) break;
        if (!sameId(invoice.propertyId, payment.propertyId)) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} does not belong to the payment property`,
          );
        }
        if (
          payment.leaseId &&
          invoice.leaseId &&
          !sameId(invoice.leaseId, payment.leaseId)
        ) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} does not belong to the payment lease`,
          );
        }
        if (
          existingAllocations.some((allocation) =>
            sameId(allocation?.invoiceId, invoice._id),
          )
        ) {
          throw new Error(
            `Payment is already allocated to invoice ${invoice.invoiceNumber}`,
          );
        }

        const invoiceAlreadyLinksPayment = (invoice.paymentIds ?? []).some(
          (linkedPaymentId) => sameId(linkedPaymentId, payment._id),
        );
        if (invoiceAlreadyLinksPayment) {
          if (!explicitInvoiceId) {
            throw new Error(
              `Invoice ${invoice.invoiceNumber} links this payment without a matching allocation`,
            );
          }
          if (money(invoice.amountPaid) < requestedAmount) {
            throw new Error(
              `Invoice ${invoice.invoiceNumber} cannot safely repair the missing allocation`,
            );
          }

          const repairedPayment = await Payment.updateOne(
            {
              _id: payment._id,
              deletedAt: null,
              "allocations.invoiceId": { $ne: invoice._id },
            },
            {
              $set: {
                invoiceId: invoice._id,
                syncStatus: "pending",
                lastSyncedAt: new Date(),
              },
              $push: {
                allocations: {
                  invoiceId: invoice._id,
                  amount: requestedAmount,
                },
              },
            },
            { session },
          );
          if (repairedPayment.modifiedCount !== 1) {
            throw new Error("Payment changed during allocation repair; retry");
          }

          await this.syncSecurityDepositTrackers(
            [String(invoice._id)],
            String(payment._id),
            session,
          );

          return {
            paymentId: String(payment._id),
            totalAmountApplied: 0,
            applicationsApplied: [
              {
                invoiceId: String(invoice._id),
                amountApplied: 0,
                remainingBalance: money(invoice.balanceRemaining),
                fullyPaid: money(invoice.balanceRemaining) <= 0,
              },
            ],
            remainingPaymentAmount: 0,
            transactional: Boolean(session),
          };
        }

        const currentBalance = money(invoice.balanceRemaining);
        const amountToApply = input.invoiceId
          ? requestedAmount
          : Math.min(remainingAmount, currentBalance);
        if (amountToApply > currentBalance) {
          throw new Error("Payment amount exceeds invoice balance");
        }

        const nextAmountPaid = money(money(invoice.amountPaid) + amountToApply);
        const nextBalance = money(money(invoice.totalAmount) - nextAmountPaid);
        const nextStatus = invoiceStatusAfterPayment(
          invoice,
          nextAmountPaid,
          nextBalance,
        );
        const snapshot: InvoiceSnapshot = {
          invoiceId: invoice._id,
          amountPaid: money(invoice.amountPaid),
          balanceRemaining: currentBalance,
          status: invoice.status,
          paymentIds: [...(invoice.paymentIds ?? [])],
          lastPaymentDate: invoice.lastPaymentDate,
          appliedAmount: amountToApply,
        };

        const invoiceUpdate = await Invoice.updateOne(
          {
            _id: invoice._id,
            deletedAt: null,
            balanceRemaining: invoice.balanceRemaining,
            paymentIds: { $ne: payment._id },
          },
          {
            $set: {
              amountPaid: nextAmountPaid,
              balanceRemaining: nextBalance,
              status: nextStatus,
              lastPaymentDate: new Date(),
            },
            $addToSet: { paymentIds: payment._id },
          },
          { session },
        );
        if (invoiceUpdate.modifiedCount !== 1) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} changed during allocation; retry`,
          );
        }
        snapshots.push(snapshot);

        applications.push({
          invoiceId: String(invoice._id),
          amountApplied: amountToApply,
          remainingBalance: nextBalance,
          fullyPaid: nextBalance <= 0,
        });
        remainingAmount = money(remainingAmount - amountToApply);
      }

      if (applications.length === 0) {
        throw new Error("No outstanding invoices found for this payment");
      }

      const applicationAmount = money(
        applications.reduce(
          (sum, application) => sum + application.amountApplied,
          0,
        ),
      );
      const invoiceIds = applications.map(
        (application) => new Types.ObjectId(application.invoiceId),
      );
      const paymentUpdate: Record<string, unknown> = {
        $set: {
          invoiceId: payment.invoiceId ?? invoiceIds[0],
          status:
            receivedAmount >= money(payment.amount)
              ? PaymentStatus.PAID
              : PaymentStatus.PARTIAL,
          paidDate: payment.paidDate ?? new Date(),
          syncStatus: "pending",
          lastSyncedAt: new Date(),
        },
        $push: {
          allocations: {
            $each: applications.map((application) => ({
              invoiceId: new Types.ObjectId(application.invoiceId),
              amount: application.amountApplied,
            })),
          },
        },
      };
      if ((payment.paymentHistory?.length ?? 0) === 0) {
        (paymentUpdate.$push as Record<string, unknown>).paymentHistory = {
          amount: applicationAmount,
          paymentMethod: payment.paymentMethod ?? PaymentMethod.OTHER,
          paidDate: payment.paidDate ?? new Date(),
          notes: `Applied to ${applications.length} invoice(s)`,
        };
      }

      const updatedPayment = await Payment.updateOne(
        {
          _id: payment._id,
          deletedAt: null,
          status: { $nin: TERMINAL_PAYMENT_STATUSES },
          "allocations.invoiceId": { $nin: invoiceIds },
        },
        paymentUpdate,
        { session },
      );
      if (updatedPayment.modifiedCount !== 1) {
        throw new Error("Payment changed during allocation; retry");
      }

      await this.syncSecurityDepositTrackers(
        applications.map((application) => application.invoiceId),
        String(payment._id),
        session,
      );

      return {
        paymentId: String(payment._id),
        totalAmountApplied: applicationAmount,
        applicationsApplied: applications,
        remainingPaymentAmount: remainingAmount,
        transactional: Boolean(session),
      };
    } catch (error) {
      if (!session && snapshots.length > 0) {
        try {
          await this.restoreInvoices(snapshots);
        } catch (compensationError) {
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}; invoice compensation failed: ${
              compensationError instanceof Error
                ? compensationError.message
                : String(compensationError)
            }`,
          );
        }
      }
      throw error;
    }
  }

  private async reversePaymentInSession(
    paymentId: string,
    session?: ClientSession,
  ): Promise<{
    reversedAmount: number;
    affectedInvoices: string[];
    transactional: boolean;
  }> {
    const payment = await Payment.findById(asObjectId(paymentId, "payment ID"))
      .session(session ?? null)
      .lean();
    if (!payment) {
      throw new Error("Payment not found");
    }
    if (payment.status === PaymentStatus.REFUNDED) {
      throw new Error("Payment has already been reversed");
    }

    const paymentRecord = payment as typeof payment & {
      allocations?: Array<{ invoiceId?: Types.ObjectId; amount?: number }>;
    };
    let allocations = (paymentRecord.allocations ?? []).filter(
      (allocation) => allocation?.invoiceId && money(allocation.amount) > 0,
    );

    // Older records may have the invoice-side link but no allocation array.
    // A single link is recoverable; splitting one receipt over several invoices
    // without recorded amounts is ambiguous and must not be guessed.
    if (allocations.length === 0) {
      const linkedInvoices = await Invoice.find({
        paymentIds: payment._id,
        deletedAt: null,
      })
        .select("_id amountPaid")
        .session(session ?? null)
        .lean();
      if (linkedInvoices.length === 1) {
        allocations = [
          {
            invoiceId: linkedInvoices[0]._id,
            amount: Math.min(
              money(payment.amountPaid ?? payment.amount),
              money(linkedInvoices[0].amountPaid),
            ),
          },
        ];
      } else if (linkedInvoices.length > 1) {
        throw new Error(
          "Legacy payment has multiple invoice links without allocation amounts; reconcile it before reversal",
        );
      }
    }
    if (allocations.length === 0) {
      throw new Error("Payment is not allocated to an invoice");
    }

    const invoices = await Invoice.find({
      _id: { $in: allocations.map((allocation) => allocation.invoiceId) },
      deletedAt: null,
    }).session(session ?? null);
    if (invoices.length !== allocations.length) {
      throw new Error("One or more allocated invoices could not be found");
    }

    const snapshots: InvoiceSnapshot[] = [];
    const affectedInvoices: string[] = [];
    let reversedAmount = 0;
    try {
      for (const allocation of allocations) {
        const invoice = invoices.find((candidate) =>
          sameId(candidate._id, allocation.invoiceId),
        );
        if (!invoice) {
          throw new Error("Allocated invoice could not be found");
        }
        if (
          !sameId(invoice.tenantId, payment.tenantId) ||
          !sameId(invoice.propertyId, payment.propertyId) ||
          (payment.leaseId &&
            invoice.leaseId &&
            !sameId(invoice.leaseId, payment.leaseId))
        ) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} does not match the payment relationships`,
          );
        }

        const amount = money(allocation.amount);
        const nextAmountPaid = money(money(invoice.amountPaid) - amount);
        if (nextAmountPaid < 0) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} has less paid amount than the allocation`,
          );
        }
        const nextBalance = money(money(invoice.totalAmount) - nextAmountPaid);
        const nextStatus = invoiceStatusAfterPayment(
          invoice,
          nextAmountPaid,
          nextBalance,
        );
        const snapshot: InvoiceSnapshot = {
          invoiceId: invoice._id,
          amountPaid: money(invoice.amountPaid),
          balanceRemaining: money(invoice.balanceRemaining),
          status: invoice.status,
          paymentIds: [...(invoice.paymentIds ?? [])],
          lastPaymentDate: invoice.lastPaymentDate,
          // Reversal subtracts this amount, so the post-write value used by the
          // compensation compare-and-set is original + a negative delta.
          appliedAmount: -amount,
        };

        const invoiceUpdate = await Invoice.updateOne(
          {
            _id: invoice._id,
            deletedAt: null,
            amountPaid: invoice.amountPaid,
            paymentIds: payment._id,
          },
          {
            $set: {
              amountPaid: nextAmountPaid,
              balanceRemaining: nextBalance,
              status: nextStatus,
            },
            $pull: { paymentIds: payment._id },
          },
          { session },
        );
        if (invoiceUpdate.modifiedCount !== 1) {
          throw new Error(
            `Invoice ${invoice.invoiceNumber} changed during reversal; retry`,
          );
        }
        snapshots.push(snapshot);

        affectedInvoices.push(String(invoice._id));
        reversedAmount = money(reversedAmount + amount);
      }

      const paymentUpdate = await Payment.updateOne(
        {
          _id: payment._id,
          deletedAt: null,
          status: { $ne: PaymentStatus.REFUNDED },
        },
        {
          $set: {
            status: PaymentStatus.REFUNDED,
            invoiceId: null,
            allocations: [],
            syncStatus: "pending",
            lastSyncedAt: new Date(),
            notes: `${payment.notes ?? ""} [REVERSED]`.trim(),
          },
        },
        { session },
      );
      if (paymentUpdate.modifiedCount !== 1) {
        throw new Error("Payment changed during reversal; retry");
      }

      await this.syncSecurityDepositTrackers(
        affectedInvoices,
        undefined,
        session,
      );

      return {
        reversedAmount,
        affectedInvoices,
        transactional: Boolean(session),
      };
    } catch (error) {
      if (!session && snapshots.length > 0) {
        try {
          await this.restoreInvoices(snapshots);
        } catch (compensationError) {
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}; invoice compensation failed: ${
              compensationError instanceof Error
                ? compensationError.message
                : String(compensationError)
            }`,
          );
        }
      }
      throw error;
    }
  }

  /**
   * SecurityDeposit is a liability projection of the canonical invoice and
   * its receipts. A projection failure must not discard captured cash; mark it
   * for reconciliation while preserving Invoice/Payment as source of truth.
   */
  private async syncSecurityDepositTrackers(
    invoiceIds: string[],
    preferredPaymentId?: string,
    session?: ClientSession,
  ): Promise<void> {
    for (const invoiceId of invoiceIds) {
      try {
        await securityDepositAccountingService.syncFromInvoice(
          invoiceId,
          preferredPaymentId,
          { session },
        );
      } catch (error) {
        await securityDepositAccountingService.markReconciliationRequired(
          invoiceId,
          error,
          { session },
        );
        console.error(
          `Security-deposit accounting sync failed for invoice ${invoiceId}:`,
          error,
        );
      }
    }
  }

  private toOutstandingCharge(
    document: {
      _id: unknown;
      invoiceNumber?: string;
      dueDate: Date;
      totalAmount?: number;
      amount?: number;
      amountPaid?: number;
      balanceRemaining?: number;
      status: string;
    },
    dataMode: BillingDataMode,
    chargeId: string,
  ): OutstandingCharge {
    const now = new Date();
    const dueDate = new Date(document.dueDate);
    return {
      chargeId,
      // Keep the compatibility field populated for existing API consumers.
      invoiceId: chargeId,
      invoiceNumber:
        document.invoiceNumber ?? `LEGACY-${chargeId.slice(-8).toUpperCase()}`,
      dueDate,
      totalAmount: money(document.totalAmount ?? document.amount),
      amountPaid: money(document.amountPaid),
      balanceRemaining: outstandingAmount(document),
      status: document.status,
      daysOverdue:
        dueDate < now
          ? Math.ceil((now.getTime() - dueDate.getTime()) / 86_400_000)
          : 0,
      dataMode,
    };
  }

  private async restoreInvoices(snapshots: InvoiceSnapshot[]): Promise<void> {
    const results = await Promise.all(
      snapshots.map((snapshot) =>
        Invoice.updateOne(
          {
            _id: snapshot.invoiceId,
            amountPaid: money(snapshot.amountPaid + snapshot.appliedAmount),
          },
          {
            $set: {
              amountPaid: snapshot.amountPaid,
              balanceRemaining: snapshot.balanceRemaining,
              status: snapshot.status,
              paymentIds: snapshot.paymentIds,
              lastPaymentDate: snapshot.lastPaymentDate ?? null,
            },
          },
        ),
      ),
    );
    if (results.some((result) => result.modifiedCount !== 1)) {
      throw new Error("one or more invoices changed before rollback");
    }
  }
}

export const financeDAL = new FinanceDAL();
