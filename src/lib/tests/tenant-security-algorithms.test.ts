import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
  isEncryptedSensitiveValue,
} from "@/lib/sensitive-data";
import { getLeaseDerivedStatusViolation } from "@/lib/tenants/status-guard";
import { toSafeDocumentView } from "@/lib/documents/document-view";
import { applicationSchema } from "@/lib/validations";

test("sensitive tenant identity values use authenticated encryption", () => {
  const previous = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = "test-only-tenant-encryption-key-32-chars";
  try {
    const encrypted = encryptSensitiveValue("123-45-6789");
    assert.ok(encrypted);
    assert.equal(isEncryptedSensitiveValue(encrypted), true);
    assert.notEqual(encrypted, "123-45-6789");
    assert.equal(decryptSensitiveValue(encrypted), "123-45-6789");
  } finally {
    if (previous === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = previous;
  }
});

test("residency statuses cannot bypass lease lifecycle operations", () => {
  assert.match(
    getLeaseDerivedStatusViolation("active", false) || "",
    /activate the lease/i
  );
  assert.match(
    getLeaseDerivedStatusViolation("moved_out", false) || "",
    /terminate or expire/i
  );
  assert.match(
    getLeaseDerivedStatusViolation("terminated", true) || "",
    /end the active lease/i
  );
  assert.equal(getLeaseDerivedStatusViolation("approved", false), null);
});

test("tenant document views remove storage and signature secrets", () => {
  const view = toSafeDocumentView({
    _id: "507f1f77bcf86cd799439011",
    fileUrl: "https://public.example/raw.pdf",
    r2ObjectKey: "private/raw.pdf",
    accessLogs: [{ action: "view" }],
    sharing: { password: "secret", allowDownload: true },
    digitalSignatures: [{ signerName: "Tenant", signatureData: "base64" }],
  });
  assert.equal(
    view.fileUrl,
    "/api/tenant/documents/507f1f77bcf86cd799439011/download"
  );
  assert.equal(view.r2ObjectKey, undefined);
  assert.equal(view.accessLogs, undefined);
  assert.equal(view.sharing.password, undefined);
  assert.equal(view.digitalSignatures[0].signatureData, undefined);
});

test("application JSON dates and private document links validate", () => {
  const parsed = applicationSchema.parse({
    propertyId: "507f1f77bcf86cd799439011",
    applicantId: "507f191e810c19729de860ea",
    applicationFee: { amount: 0, status: "waived" },
    personalInfo: {
      firstName: "Test",
      lastName: "Tenant",
      email: "tenant@example.com",
      phone: "+1 555 555 1212",
      dateOfBirth: "1990-01-01T00:00:00.000Z",
    },
    documents: [
      {
        type: "id_verification",
        fileName: "id.pdf",
        fileUrl:
          "/api/tenant/documents/507f1f77bcf86cd799439012/download",
      },
    ],
  });
  assert.ok(parsed.personalInfo.dateOfBirth instanceof Date);
});
