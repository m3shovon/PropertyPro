import { clearRolePermissionCache } from "@/lib/server-permissions";
import { clearEmailConfigCache } from "@/lib/services/email-config.service";
import { clearPaymentConfigCache } from "@/lib/services/payment-config.service";
import { clearPropertyConfigCache } from "@/lib/services/property-config.service";
import { clearStorageConfigCache } from "@/lib/services/storage-config.service";
import { clearCompanyInfoCache } from "@/lib/utils/company-info";

let lastSynchronizedRestoreToken: string | null = null;

/** Clear process-local values that may have been loaded from the old database. */
export function clearCachesAfterDatabaseRestore(): void {
  clearRolePermissionCache();
  clearEmailConfigCache();
  clearPaymentConfigCache();
  clearPropertyConfigCache();
  clearStorageConfigCache();
  clearCompanyInfoCache();
}

/** Make each app instance invalidate stale database-backed caches once. */
export function synchronizeCachesAfterDatabaseRestore(token?: string): void {
  if (!token || token === lastSynchronizedRestoreToken) return;
  clearCachesAfterDatabaseRestore();
  lastSynchronizedRestoreToken = token;
}
