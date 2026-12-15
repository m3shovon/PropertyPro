"use client";

import * as z from "zod";
import { useState, useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useParams, useRouter } from "next/navigation";
import { useForm, useFieldArray } from "react-hook-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  FileText,
  Calculator,
  AlertTriangle,
} from "lucide-react";
import { format } from "date-fns";
import { InvoiceType } from "@/types";
import { INVOICE_CATEGORY_GROUPS } from "@/lib/invoice/invoice-type-options";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

// Mirrors the Invoice model constraints. No upper bounds on money fields —
// the create flow has none, so the edit flow must not reject amounts the
// system already accepted.
const lineItemSchema = z.object({
  description: z
    .string()
    .min(1, "Description is required")
    .max(200, "Description too long"),
  amount: z.number().min(0.01, "Amount must be at least 0.01"),
  type: z.nativeEnum(InvoiceType),
  quantity: z.number().min(1, "Quantity must be at least 1"),
  unitPrice: z.number().min(0.01, "Unit price must be at least 0.01"),
});

const invoiceEditSchema = z
  .object({
    invoiceNumber: z
      .string()
      .min(1, "Invoice number is required")
      .max(50, "Invoice number too long"),
    dueDate: z.string().min(1, "Due date is required"),
    issueDate: z.string().min(1, "Issue date is required"),
    lineItems: z
      .array(lineItemSchema)
      .min(1, "At least one line item is required")
      .max(50, "Too many line items"),
    notes: z.string().max(1000, "Notes too long").optional(),
    taxAmount: z.number().min(0, "Tax amount cannot be negative"),
    discountAmount: z.number().min(0, "Discount cannot be negative"),
  })
  .refine(
    (data) => {
      const issueDate = new Date(data.issueDate);
      const dueDate = new Date(data.dueDate);
      return dueDate >= issueDate;
    },
    {
      message: "Due date must be on or after issue date",
      path: ["dueDate"],
    }
  );

type InvoiceEditFormData = z.infer<typeof invoiceEditSchema>;

// ============================================================================
// INTERFACES
// ============================================================================

interface InvoiceLineItem {
  description: string;
  amount: number;
  type: string;
  quantity: number;
  unitPrice: number;
  dueDate?: string;
}

interface Invoice {
  _id: string;
  invoiceNumber: string;
  unitNumber?: string;
  tenantId?: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  propertyId?: {
    _id: string;
    name: string;
    address: any;
  } | null;
  leaseId?: {
    _id: string;
    startDate: string;
    endDate: string;
  } | null;
  issueDate?: string;
  dueDate?: string;
  status?: string;
  subtotal?: number;
  taxAmount?: number;
  discountAmount?: number;
  totalAmount?: number;
  amountPaid?: number;
  balanceRemaining?: number;
  lineItems?: InvoiceLineItem[];
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

const VALID_INVOICE_STATUSES = new Set([
  "scheduled",
  "issued",
  "paid",
  "partial",
  "overdue",
  "cancelled",
]);

const VALID_LINE_ITEM_TYPES = new Set<string>(Object.values(InvoiceType));

function toInputDate(value?: string | null): string {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : format(parsed, "yyyy-MM-dd");
}

function normalizeStatus(value?: string | null): string {
  if (value && VALID_INVOICE_STATUSES.has(value)) {
    return value;
  }
  return "issued";
}

function normalizeLineItemType(value?: string | null): InvoiceType {
  if (value && VALID_LINE_ITEM_TYPES.has(value)) {
    return value as InvoiceType;
  }
  return InvoiceType.OTHER;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function InvoiceEditForm({ basePath }: { basePath: string }) {
  const params = useParams();
  const router = useRouter();
  const invoiceId = params.id as string;
  const { t, formatCurrency } = useLocalizationContext();

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);

  const form = useForm<InvoiceEditFormData>({
    resolver: zodResolver(invoiceEditSchema),
    defaultValues: {
      lineItems: [
        {
          description: "",
          amount: 0,
          type: InvoiceType.RENT,
          quantity: 1,
          unitPrice: 0,
        },
      ],
      taxAmount: 0,
      discountAmount: 0,
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "lineItems",
  });

  // ============================================================================
  // EFFECTS
  // ============================================================================

  useEffect(() => {
    fetchInvoice();
  }, [invoiceId]);

  useEffect(() => {
    const subscription = form.watch(() => {
      setHasChanges(true);
    });
    return () => subscription.unsubscribe();
  }, [form]);

  // ============================================================================
  // API FUNCTIONS
  // ============================================================================

  const fetchInvoice = async () => {
    try {
      setLoading(true);
      const response = await fetch(`/api/invoices/${invoiceId}`);
      const data = await response.json();

      if (data?.success && data?.data) {
        const invoiceData = data.data as Invoice;
        setInvoice(invoiceData);

        const lineItems = Array.isArray(invoiceData?.lineItems)
          ? invoiceData.lineItems
          : [];

        // Populate form with invoice data
        form.reset({
          invoiceNumber: invoiceData?.invoiceNumber || "",
          dueDate: toInputDate(invoiceData?.dueDate),
          issueDate: toInputDate(invoiceData?.issueDate),
          lineItems: lineItems.map((item: InvoiceLineItem) => ({
            description: item?.description || "",
            amount: item?.amount || 0,
            type: normalizeLineItemType(item?.type),
            quantity: item?.quantity || 1,
            unitPrice: item?.unitPrice || item?.amount || 0,
          })),
          notes: invoiceData?.notes || "",
          taxAmount: invoiceData?.taxAmount || 0,
          discountAmount: invoiceData?.discountAmount || 0,
        });
        setHasChanges(false);
      } else {
        showSimpleError("Load Error", t("leases.invoices.details.toasts.fetchError"));
        router.push(basePath);
      }
    } catch (error) {
      showSimpleError("Load Error", t("leases.invoices.details.toasts.fetchError"));
      router.push(basePath);
    } finally {
      setLoading(false);
    }
  };

  // ============================================================================
  // FORM HANDLERS
  // ============================================================================

  const onSubmit = async (data: InvoiceEditFormData) => {
    try {
      setSaving(true);

      const response = await fetch(`/api/invoices/${invoiceId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...data,
          dueDate: new Date(data.dueDate).toISOString(),
          issueDate: new Date(data.issueDate).toISOString(),
        }),
      });

      const result = await response.json();

      if (result?.success) {
        showSimpleSuccess(
          "Invoice Updated",
          t("leases.invoices.edit.toasts.updateSuccess", {
            values: { invoiceNumber: result.data?.invoiceNumber ?? "" },
          })
        );
        setHasChanges(false);
        router.push(`${basePath}/${invoiceId}`);
      } else {
        showSimpleError(
          "Update Failed",
          result.error || t("leases.invoices.edit.toasts.updateError")
        );
      }
    } catch (error) {
      showSimpleError("Update Failed", t("leases.invoices.edit.toasts.updateError"));
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    if (hasChanges) {
      setShowUnsavedDialog(true);
    } else {
      router.push(`${basePath}/${invoiceId}`);
    }
  };

  const confirmCancel = () => {
    setShowUnsavedDialog(false);
    router.push(`${basePath}/${invoiceId}`);
  };

  // ============================================================================
  // UTILITY FUNCTIONS
  // ============================================================================

  const calculateTotals = () => {
    const lineItems = form.watch("lineItems") || [];
    const taxAmount = form.watch("taxAmount") || 0;
    const discountAmount = form.watch("discountAmount") || 0;

    const subtotal = lineItems.reduce(
      (sum, item) => sum + (item.amount || 0),
      0
    );
    const totalAmount = Math.max(0, subtotal + taxAmount - discountAmount);

    return { subtotal, totalAmount };
  };

  const addLineItem = () => {
    append({
      description: "",
      amount: 0,
      type: InvoiceType.RENT,
      quantity: 1,
      unitPrice: 0,
    });
  };

  const removeLineItem = (index: number) => {
    if (fields.length > 1) {
      remove(index);
    } else {
      showSimpleError("Validation Error", t("leases.invoices.edit.toasts.atLeastOneLineItemRequired"));
    }
  };

  // ============================================================================
  // LOADING STATE
  // ============================================================================

  if (loading) {
    return (
      <div className="container mx-auto py-6">
        <div className="animate-pulse space-y-6">
          <div className="h-8 bg-gray-200 rounded w-1/3"></div>
          <div className="h-64 bg-gray-200 rounded"></div>
          <div className="h-96 bg-gray-200 rounded"></div>
        </div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="container mx-auto py-6">
        <Card>
          <CardContent className="flex items-center justify-center py-12">
            <div className="text-center">
              <FileText className="h-12 w-12 text-gray-400 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-900 mb-2">
                {t("leases.invoices.details.notFound.title")}
              </h3>
              <p className="text-gray-600 mb-4">
                {t("leases.invoices.details.notFound.description")}
              </p>
              <Button onClick={() => router.push(basePath)}>
                {t("leases.invoices.details.notFound.backButton")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { subtotal, totalAmount } = calculateTotals();
  const currentStatus = normalizeStatus(invoice.status);

  return (
    <div className="container mx-auto py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("leases.invoices.edit.header.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t("leases.invoices.edit.header.subtitle")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {invoice.tenantId && (
            <Badge variant="outline">
              {invoice.tenantId?.firstName || "Unknown"}{" "}
              {invoice.tenantId?.lastName || "Tenant"}
            </Badge>
          )}
          {invoice.propertyId && (
            <Badge variant="outline">
              {invoice.propertyId?.name || "Unknown Property"}
            </Badge>
          )}
          {invoice.unitNumber && (
            <Badge variant="outline">
              {t("properties.form.units.fields.unitNumber")}: {" "}
              {invoice.unitNumber}
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleCancel}
            className="flex items-center gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("leases.invoices.details.header.backToInvoices")}
          </Button>
        </div>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          {/* Invoice Summary */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" />
                {t("leases.invoices.edit.summary.title")}
              </CardTitle>
              <CardDescription>
                {t("leases.invoices.edit.summary.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Invoice Number */}
                <FormField
                  control={form.control}
                  name="invoiceNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("leases.invoices.edit.form.invoiceNumber.label")}
                      </FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder={t(
                            "leases.invoices.edit.form.invoiceNumber.placeholder"
                          )}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Status (derived from dates and payments — not editable) */}
                <div className="space-y-2">
                  <Label>{t("leases.invoices.edit.form.status.label")}</Label>
                  <div>
                    <Badge variant="outline" className="text-sm">
                      {t(`leases.invoices.status.${currentStatus}`)}
                    </Badge>
                  </div>
                </div>

                {/* Issue Date */}
                <FormField
                  control={form.control}
                  name="issueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("leases.invoices.edit.form.issueDate.label")}
                      </FormLabel>
                      <FormControl>
                        <Input type="date" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Due Date */}
                <FormField
                  control={form.control}
                  name="dueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("leases.invoices.edit.form.dueDate.label")}
                      </FormLabel>
                      <FormControl>
                        <Input type="date" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Notes */}
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t("leases.invoices.edit.form.notes.label")}
                    </FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder={t(
                          "leases.invoices.edit.form.notes.placeholder"
                        )}
                        rows={3}
                      />
                    </FormControl>
                    <FormDescription>
                      {t("leases.invoices.edit.form.notes.description")}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          {/* Line Items */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Calculator className="h-5 w-5" />
                    {t("leases.invoices.edit.lineItems.title")}
                  </CardTitle>
                  <CardDescription>
                    {t("leases.invoices.edit.lineItems.description")}
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLineItem}
                  className="flex items-center gap-2"
                >
                  <Plus className="h-4 w-4" />
                  {t("leases.invoices.edit.lineItems.addItem")}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {fields.map((field, index) => (
                <div key={field.id} className="rounded-lg p-4 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                  <div className="flex items-center justify-between">
                    <h4 className="font-medium">
                      {t("leases.invoices.edit.lineItems.itemTitle", {
                        values: { index: index + 1 },
                      })}
                    </h4>
                    {fields.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeLineItem(index)}
                        className="text-red-600 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    {/* Description */}
                    <FormField
                      control={form.control}
                      name={`lineItems.${index}.description`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t(
                              "leases.invoices.edit.lineItems.description.label"
                            )}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder={t(
                                "leases.invoices.edit.lineItems.description.placeholder"
                              )}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Type */}
                    <FormField
                      control={form.control}
                      name={`lineItems.${index}.type`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t("leases.invoices.edit.lineItems.type.label")}
                          </FormLabel>
                          <Select
                            onValueChange={field.onChange}
                            defaultValue={field.value}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {INVOICE_CATEGORY_GROUPS.map((group) => (
                                <SelectGroup key={group.label}>
                                  <SelectLabel>{group.label}</SelectLabel>
                                  {group.options.map((option) => (
                                    <SelectItem
                                      key={option.value}
                                      value={option.value}
                                    >
                                      {option.label}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Quantity */}
                    <FormField
                      control={form.control}
                      name={`lineItems.${index}.quantity`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t("leases.invoices.edit.lineItems.quantity.label")}
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min="1"
                              {...field}
                              onChange={(e) => {
                                const quantity = Number(e.target.value);
                                const unitPrice =
                                  form.getValues(
                                    `lineItems.${index}.unitPrice`
                                  ) || 0;
                                field.onChange(quantity);
                                form.setValue(
                                  `lineItems.${index}.amount`,
                                  unitPrice * (quantity || 1)
                                );
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Unit Price */}
                    <FormField
                      control={form.control}
                      name={`lineItems.${index}.unitPrice`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t(
                              "leases.invoices.edit.lineItems.unitPrice.label"
                            )}
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              {...field}
                              onChange={(e) => {
                                const unitPrice = Number(e.target.value);
                                const quantity =
                                  form.getValues(
                                    `lineItems.${index}.quantity`
                                  ) || 1;
                                field.onChange(unitPrice);
                                form.setValue(
                                  `lineItems.${index}.amount`,
                                  unitPrice * quantity
                                );
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* Amount (calculated) */}
                  <div className="flex justify-end">
                    <div className="text-right">
                      <Label className="text-sm text-muted-foreground">
                        {t("leases.invoices.edit.lineItems.totalAmount.label")}
                      </Label>
                      <div className="text-lg font-semibold">
                        {formatCurrency(
                          (form.watch(`lineItems.${index}.quantity`) || 1) *
                            (form.watch(`lineItems.${index}.unitPrice`) || 0),
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Totals, Tax and Discount */}
          <Card>
            <CardHeader>
              <CardTitle>{t("leases.invoices.edit.totals.title")}</CardTitle>
              <CardDescription>
                {t("leases.invoices.edit.totals.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-4">
                  {/* Tax Amount */}
                  <FormField
                    control={form.control}
                    name="taxAmount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t("leases.invoices.edit.totals.taxAmount.label")}
                        </FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            {...field}
                            onChange={(e) =>
                              field.onChange(Number(e.target.value))
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t("leases.invoices.edit.totals.taxAmount.description")}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Discount Amount */}
                  <FormField
                    control={form.control}
                    name="discountAmount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t("leases.invoices.edit.totals.discountAmount.label", {
                            defaultValue: "Discount Amount",
                          })}
                        </FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            {...field}
                            onChange={(e) =>
                              field.onChange(Number(e.target.value))
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Totals Display */}
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">
                      {t("leases.invoices.edit.totals.subtotal.label")}
                    </span>
                    <span className="font-medium">
                      {formatCurrency(subtotal)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">
                      {t("leases.invoices.edit.totals.tax.label")}
                    </span>
                    <span className="font-medium">
                      {formatCurrency(form.watch("taxAmount") || 0)}
                    </span>
                  </div>
                  {(form.watch("discountAmount") || 0) > 0 && (
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-muted-foreground">
                        {t("leases.invoices.edit.totals.discount.label", {
                          defaultValue: "Discount",
                        })}
                      </span>
                      <span className="font-medium text-red-600">
                        -{formatCurrency(form.watch("discountAmount") || 0)}
                      </span>
                    </div>
                  )}
                  <Separator />
                  <div className="flex justify-between items-center">
                    <span className="text-lg font-semibold">
                      {t("leases.invoices.edit.totals.totalAmount.label")}
                    </span>
                    <span className="text-lg font-bold text-green-600">
                      {formatCurrency(totalAmount)}
                    </span>
                  </div>
                  {(invoice.amountPaid || 0) > 0 && (
                    <>
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">
                          {t("leases.invoices.edit.totals.amountPaid.label")}
                        </span>
                        <span className="font-medium text-green-600">
                          {formatCurrency(invoice.amountPaid || 0)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">
                          {t(
                            "leases.invoices.edit.totals.balanceRemaining.label"
                          )}
                        </span>
                        <span className="font-medium text-red-600">
                          {formatCurrency(
                            totalAmount - (invoice.amountPaid || 0),
                          )}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Form Actions */}
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {hasChanges && (
                    <div className="flex items-center gap-2 text-amber-600">
                      <AlertTriangle className="h-4 w-4" />
                      <span className="text-sm">
                        {t("leases.invoices.edit.unsavedChanges.banner")}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCancel}
                    disabled={saving}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    disabled={saving || !hasChanges}
                    className="flex items-center gap-2"
                  >
                    {saving ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        {t("leases.invoices.edit.actions.saving")}
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" />
                        {t("leases.invoices.edit.actions.saveChanges")}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </form>
      </Form>

      {/* Unsaved Changes Dialog */}
      <AlertDialog open={showUnsavedDialog} onOpenChange={setShowUnsavedDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("leases.invoices.edit.unsavedChanges.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("leases.invoices.edit.unsavedChanges.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t("leases.invoices.edit.unsavedChanges.stayButton")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmCancel}
              className="bg-red-600 hover:bg-red-700"
            >
              {t("leases.invoices.edit.unsavedChanges.leaveButton")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
