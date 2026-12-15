const TENANT_DOCUMENT_LINK =
  /^\/api\/tenant\/documents\/([0-9a-fA-F]{24})\/download$/;

export function tenantDocumentIdFromLink(value: string): string | null {
  return value.match(TENANT_DOCUMENT_LINK)?.[1] ?? null;
}

export function isTenantDocumentLink(value: string): boolean {
  return TENANT_DOCUMENT_LINK.test(value);
}
