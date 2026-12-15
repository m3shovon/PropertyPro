import assert from "node:assert/strict";
import test from "node:test";
import { InvoiceType } from "@/types";
import { resolveInvoiceEmailRequest } from "@/lib/invoice/invoice-email-request";
import {
  invoiceCreateSchema,
  invoiceUpdateSchema,
} from "@/lib/invoice/invoice-update-validation";
import { buildInvoiceEmailHtml } from "@/lib/templates/invoice-email-template";
import {
  formatInvoicePropertyLine,
  getInvoicePdfFileName,
  getInvoiceUnitNumber,
  normalizeInvoiceForPrint,
} from "@/lib/invoice/invoice-shared";

const validUpdate = {
  invoiceNumber: "  INV-2026-001  ",
  issueDate: "2026-07-01T00:00:00.000Z",
  dueDate: "2026-07-15T00:00:00.000Z",
  lineItems: [
    {
      description: "  Monthly rent  ",
      type: InvoiceType.RENT,
      quantity: 2,
      unitPrice: 500,
      amount: 1,
    },
  ],
  notes: "  July charge  ",
  taxAmount: 25,
  discountAmount: 10,
};

test("invoice updates normalize editable text and accept valid totals input", () => {
  const parsed = invoiceUpdateSchema.parse(validUpdate);

  assert.equal(parsed.invoiceNumber, "INV-2026-001");
  assert.equal(parsed.lineItems[0].description, "Monthly rent");
  assert.equal(parsed.notes, "July charge");
  assert.equal(parsed.lineItems[0].quantity * parsed.lineItems[0].unitPrice, 1000);
});

test("invoice updates reject invalid dates, items, types, and money", () => {
  const invalidDate = invoiceUpdateSchema.safeParse({
    ...validUpdate,
    dueDate: "2026-06-30T00:00:00.000Z",
  });
  assert.equal(invalidDate.success, false);
  if (!invalidDate.success) {
    assert.ok(
      invalidDate.error.issues.some(
        (issue) => issue.path.join(".") === "dueDate",
      ),
    );
  }

  const parsed = invoiceUpdateSchema.safeParse({
    ...validUpdate,
    lineItems: [
      {
        description: "",
        type: "not_an_invoice_type",
        quantity: 0,
        unitPrice: -5,
      },
    ],
    taxAmount: -1,
  });

  assert.equal(parsed.success, false);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join("."));
    assert.ok(paths.includes("lineItems.0.description"));
    assert.ok(paths.includes("lineItems.0.type"));
    assert.ok(paths.includes("lineItems.0.quantity"));
    assert.ok(paths.includes("lineItems.0.unitPrice"));
    assert.ok(paths.includes("taxAmount"));
  }
});

test("invoice creation rejects malformed relationships and financial input", () => {
  const parsed = invoiceCreateSchema.safeParse({
    tenantId: "not-an-object-id",
    propertyId: "also-invalid",
    category: InvoiceType.RENT,
    issueDate: "2026-07-15T00:00:00.000Z",
    dueDate: "2026-07-14T00:00:00.000Z",
    taxAmount: -1,
    lineItems: [
      { description: "Rent", amount: 0, type: InvoiceType.RENT },
    ],
  });

  assert.equal(parsed.success, false);
});

test("invoice email requests derive safe defaults from canonical invoice data", () => {
  const resolved = resolveInvoiceEmailRequest(
    {},
    {
      tenantEmail: "tenant@example.com",
      invoiceNumber: "INV-42",
    },
  );

  assert.deepEqual(resolved, {
    success: true,
    data: {
      recipient: "tenant@example.com",
      invoiceNumber: "INV-42",
      subject: "Invoice INV-42",
      message: "Please find attached your invoice INV-42.",
    },
  });
});

test("invoice email requests cannot redirect a tenant invoice", () => {
  const resolved = resolveInvoiceEmailRequest(
    { to: "attacker@example.com" },
    { tenantEmail: "tenant@example.com", invoiceNumber: "INV-42" },
  );

  assert.equal(resolved.success, false);
  if (!resolved.success) {
    assert.match(resolved.error, /does not match/i);
  }
});

test("invoice email HTML escapes stored and custom content", () => {
  const html = buildInvoiceEmailHtml({
    message: '<script>alert("message")</script>',
    propertyName: "<img src=x onerror=alert(1)>",
    tenantName: "Tenant & Co",
    invoiceNumber: "INV-<42>",
    companyName: "Company <Admin>",
  });

  assert.doesNotMatch(html, /<script>|<img src=x/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Tenant &amp; Co/);
  assert.match(html, /INV-&lt;42&gt;/);
  assert.match(html, /Company &lt;Admin&gt;/);
});

test("invoice email brands the header, sign-off and copyright with the business name", () => {
  const html = buildInvoiceEmailHtml({
    message: "Your invoice is attached.",
    companyName: "Hawkflight Construction",
    brandColor: "#0F766E",
    portalUrl: "https://portal.hawkflight.test/",
  });

  // The product name must never leak into a branded deployment's email.
  assert.doesNotMatch(html, /PropertyPro/);

  const brandMentions = html.match(/Hawkflight Construction/g) || [];
  assert.equal(brandMentions.length, 4); // header, sign-off, "sent from", copyright
  assert.match(
    html,
    new RegExp(`© ${new Date().getFullYear()} Hawkflight Construction`),
  );
  assert.match(html, /background: #0F766E/);
  assert.match(html, /https:\/\/portal\.hawkflight\.test\/dashboard/);
});

test("invoice email omits the property row instead of printing a placeholder", () => {
  const withProperty = buildInvoiceEmailHtml({
    message: "hi",
    propertyName: "Maple Court",
    companyName: "Acme Rentals",
  });
  assert.match(withProperty, /<strong>Property:<\/strong> Maple Court/);

  const withoutProperty = buildInvoiceEmailHtml({
    message: "hi",
    companyName: "Acme Rentals",
  });
  assert.doesNotMatch(withoutProperty, /<strong>Property:<\/strong>/);
  assert.match(withoutProperty, /<strong>Tenant:<\/strong>/);
});

test("invoice email rejects a brand colour that is not a plain hex value", () => {
  const html = buildInvoiceEmailHtml({
    message: "hi",
    companyName: "Acme Rentals",
    brandColor: "red; background-image: url(https://evil.test/pixel.png)",
  });

  assert.doesNotMatch(html, /evil\.test/);
  assert.match(html, /background: #3B82F6/);
});

test("invoice documents use canonical finance totals and effective status", () => {
  const normalized = normalizeInvoiceForPrint({
    invoiceNumber: "INV-42",
    status: "issued",
    issueDate: "2020-01-01T00:00:00.000Z",
    dueDate: "2020-01-31T00:00:00.000Z",
    lineItems: [{ description: "Legacy rounded line", amount: 100 }],
    subtotal: 100,
    totalAmount: 125,
    amountPaid: 50,
    balanceRemaining: 75,
  });

  assert.equal(normalized.status, "overdue");
  assert.equal(normalized.totals.total, 125);
  assert.equal(normalized.totals.amountPaid, 50);
  assert.equal(normalized.totals.balanceDue, 75);
  assert.equal(getInvoicePdfFileName('INV-42"\r\nBad'), "invoice-INV-42-Bad.pdf");
});

test("invoice documents resolve only the explicitly linked embedded unit", () => {
  const linkedUnitId = "507f1f77bcf86cd799439011";
  const normalized = normalizeInvoiceForPrint({
    invoiceNumber: "SD-42",
    status: "issued",
    issueDate: "2026-07-01T00:00:00.000Z",
    dueDate: "2026-07-15T00:00:00.000Z",
    unitId: linkedUnitId,
    propertyId: {
      name: "Harbor Heights",
      units: [
        { _id: "507f1f77bcf86cd799439012", unitNumber: "A-101" },
        { _id: linkedUnitId, unitNumber: "B-204" },
      ],
    },
    lineItems: [{ description: "Security Deposit", amount: 800 }],
    totalAmount: 800,
    balanceRemaining: 800,
  });

  assert.equal(getInvoiceUnitNumber(normalized), "B-204");
  assert.equal(normalized.unitNumber, "B-204");
  assert.equal(
    getInvoiceUnitNumber({
      leaseId: { unitId: linkedUnitId },
      propertyId: {
        units: [{ _id: linkedUnitId, unitNumber: "B-204" }],
      },
    }),
    "B-204",
  );
  assert.equal(
    getInvoiceUnitNumber({
      propertyId: {
        name: "Single-family Home",
        units: [{ _id: linkedUnitId, unitNumber: "Should not be inferred" }],
      },
    }),
    undefined,
  );
});

test("the Bill To property line names the unit only for multi-unit invoices", () => {
  const property = {
    name: "Emthunzini Housing Project",
    address: {
      street: "Emthunzini",
      city: "Bulawayo",
      state: "Matabeleland",
      zipCode: "0000",
      country: "Zimbabwe",
    },
  };

  assert.equal(
    formatInvoicePropertyLine(property, "B-204"),
    "Emthunzini Housing Project — Unit B-204 — Emthunzini, Bulawayo, Matabeleland, 0000, Zimbabwe",
  );
  // Single-unit properties never resolve a unit number: unchanged output.
  assert.equal(
    formatInvoicePropertyLine(property),
    "Emthunzini Housing Project — Emthunzini, Bulawayo, Matabeleland, 0000, Zimbabwe",
  );
  // A unit already labelled by the manager is not double-prefixed.
  assert.equal(
    formatInvoicePropertyLine({ name: "Harbor Heights" }, "Unit 12"),
    "Harbor Heights — Unit 12",
  );
  assert.equal(formatInvoicePropertyLine({}, "   "), "");
});
