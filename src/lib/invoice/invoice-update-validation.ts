import { Types } from "mongoose";
import { z } from "zod";
import { InvoiceStatus, InvoiceType } from "@/types";

const invoiceLineItemUpdateSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, "Line item description is required")
    .max(200, "Line item description cannot exceed 200 characters"),
  type: z.nativeEnum(InvoiceType),
  quantity: z.number().finite().int().min(1, "Quantity must be at least 1"),
  unitPrice: z
    .number()
    .finite()
    .min(0.01, "Unit price must be at least 0.01"),
  // The client includes the calculated amount for its preview. The server
  // deliberately recomputes it from quantity * unitPrice before saving.
  amount: z.number().finite().min(0.01).optional(),
  dueDate: z.string().datetime({ offset: true }).nullable().optional(),
});

const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => Types.ObjectId.isValid(value), "Invalid record ID");

const invoiceCreateLineItemSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, "Line item description is required")
    .max(200, "Line item description cannot exceed 200 characters"),
  amount: z.number().finite().min(0.01, "Line item amount must be positive"),
  type: z.nativeEnum(InvoiceType),
  quantity: z.number().finite().positive().optional(),
  unitPrice: z.number().finite().min(0).optional(),
  dueDate: z.string().datetime({ offset: true }).optional(),
});

export const invoiceCreateSchema = z
  .object({
    leaseId: objectIdSchema.optional(),
    tenantId: objectIdSchema.optional(),
    propertyId: objectIdSchema.optional(),
    category: z.nativeEnum(InvoiceType),
    issueDate: z
      .string()
      .datetime({ offset: true })
      .default(() => new Date().toISOString()),
    dueDate: z.string().datetime({ offset: true }),
    lineItems: z
      .array(invoiceCreateLineItemSchema)
      .min(1, "At least one line item is required")
      .max(50, "An invoice cannot contain more than 50 line items"),
    notes: z.string().trim().max(1000).optional(),
    taxAmount: z.number().finite().min(0).default(0),
    discountAmount: z.number().finite().min(0).default(0),
    metadata: z.record(z.unknown()).optional(),
  })
  .refine(
    (data) => Boolean(data.leaseId || (data.tenantId && data.propertyId)),
    {
      message: "Provide a lease or both tenant and property",
      path: ["leaseId"],
    },
  )
  .refine((data) => new Date(data.dueDate) >= new Date(data.issueDate), {
    message: "Due date must be on or after issue date",
    path: ["dueDate"],
  });

export const invoiceUpdateSchema = z
  .object({
    invoiceNumber: z
      .string()
      .trim()
      .min(1, "Invoice number is required")
      .max(50, "Invoice number cannot exceed 50 characters"),
    issueDate: z.string().datetime({ offset: true }),
    dueDate: z.string().datetime({ offset: true }),
    lineItems: z
      .array(invoiceLineItemUpdateSchema)
      .min(1, "At least one line item is required")
      .max(50, "An invoice cannot contain more than 50 line items"),
    notes: z.string().trim().max(1000, "Notes cannot exceed 1000 characters").optional(),
    taxAmount: z.number().finite().min(0, "Tax amount cannot be negative"),
    discountAmount: z
      .number()
      .finite()
      .min(0, "Discount amount cannot be negative"),
    status: z.nativeEnum(InvoiceStatus).optional(),
  })
  .refine(
    (data) => new Date(data.dueDate) >= new Date(data.issueDate),
    {
      message: "Due date must be on or after issue date",
      path: ["dueDate"],
    },
  );

export type InvoiceUpdateInput = z.infer<typeof invoiceUpdateSchema>;
export type InvoiceCreateInput = z.infer<typeof invoiceCreateSchema>;

export function formatInvoiceUpdateValidationError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const field = issue.path.join(".");
      return field ? `${field}: ${issue.message}` : issue.message;
    })
    .join(", ");
}
