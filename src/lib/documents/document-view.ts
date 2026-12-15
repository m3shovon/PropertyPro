export function toSafeDocumentView(document: any) {
  const value = document?.toObject ? document.toObject() : { ...document };
  const id = String(value._id ?? value.id ?? "");
  delete value.r2ObjectKey;
  delete value.accessLogs;

  if (value.sharing) {
    delete value.sharing.password;
  }
  if (value.encryption) {
    delete value.encryption.keyId;
  }
  if (Array.isArray(value.versions)) {
    value.versions = value.versions.map((version: any) => {
      const safeVersion = { ...version };
      delete safeVersion.fileUrl;
      delete safeVersion.r2ObjectKey;
      return safeVersion;
    });
  }
  if (Array.isArray(value.digitalSignatures)) {
    value.digitalSignatures = value.digitalSignatures.map((signature: any) => {
      const safeSignature = { ...signature };
      delete safeSignature.signatureData;
      delete safeSignature.ipAddress;
      delete safeSignature.userAgent;
      return safeSignature;
    });
  }

  value.fileUrl = `/api/tenant/documents/${id}/download`;
  return value;
}
