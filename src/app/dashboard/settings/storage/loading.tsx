import { StoragePageSkeleton } from "@/components/settings/storage/storage-skeleton";

/**
 * Route-level fallback while this page's chunk loads. The generic settings
 * skeleton one level up renders a narrow five-field card, which would then jump
 * to this page's tab shell and provider grid — so it mirrors the page instead.
 */
export default function StorageSettingsLoading() {
  return <StoragePageSkeleton />;
}
