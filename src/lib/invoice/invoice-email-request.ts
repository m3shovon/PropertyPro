const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SUBJECT_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 5000;

interface InvoiceEmailRequestInput {
  to?: unknown;
  subject?: unknown;
  message?: unknown;
  invoiceNumber?: unknown;
}

interface InvoiceEmailContext {
  tenantEmail?: string;
  invoiceNumber?: string;
}

export type ResolvedInvoiceEmailRequest =
  | {
      success: true;
      data: {
        recipient: string;
        invoiceNumber: string;
        subject: string;
        message: string;
      };
    }
  | { success: false; error: string };

export function resolveInvoiceEmailRequest(
  input: InvoiceEmailRequestInput,
  context: InvoiceEmailContext,
): ResolvedInvoiceEmailRequest {
  const recipient = (context.tenantEmail || "").trim();
  if (!recipient || !EMAIL_REGEX.test(recipient)) {
    return {
      success: false,
      error: "The invoice tenant does not have a valid email address",
    };
  }

  if (input.to !== undefined) {
    if (
      typeof input.to !== "string" ||
      input.to.trim().toLowerCase() !== recipient.toLowerCase()
    ) {
      return {
        success: false,
        error: "Recipient does not match the invoice tenant email",
      };
    }
  }

  const requestedInvoiceNumber =
    typeof input.invoiceNumber === "string" ? input.invoiceNumber.trim() : "";
  const invoiceNumber =
    (context.invoiceNumber || "").trim() || requestedInvoiceNumber || "Invoice";
  const subject =
    input.subject === undefined
      ? `Invoice ${invoiceNumber}`
      : typeof input.subject === "string"
        ? input.subject.trim()
        : "";
  const message =
    input.message === undefined
      ? `Please find attached your invoice ${invoiceNumber}.`
      : typeof input.message === "string"
        ? input.message.trim()
        : "";

  if (!subject || subject.length > MAX_SUBJECT_LENGTH || /[\r\n]/.test(subject)) {
    return {
      success: false,
      error: `Subject must be between 1 and ${MAX_SUBJECT_LENGTH} characters and cannot contain line breaks`,
    };
  }
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return {
      success: false,
      error: `Message must be between 1 and ${MAX_MESSAGE_LENGTH} characters`,
    };
  }

  return {
    success: true,
    data: { recipient, invoiceNumber, subject, message },
  };
}
