"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Upload,
  Search,
  Copy,
  Trash2,
  Loader2,
  Cloud,
  HardDrive,
  FileText,
  Film,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { MediaGridSkeleton } from "@/components/settings/storage/storage-skeleton";
import { cn } from "@/lib/utils";
import {
  STORAGE_PROVIDER_LABELS,
  type StoredStorageProvider,
} from "@/lib/storage/types";

type MediaType = "image" | "video" | "file";

interface MediaItem {
  id: string;
  filename: string;
  originalName: string;
  url: string;
  previewUrl: string;
  provider: StoredStorageProvider;
  objectKey: string;
  mimeType: string;
  type: MediaType;
  size: number;
  lastModified: string | null;
  uploadedBy: { id: string; name: string } | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

const PAGE_SIZE = 24;

const TYPE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "image", label: "Images" },
  { value: "video", label: "Videos" },
  { value: "file", label: "Files" },
];

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function absoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window !== "undefined") return window.location.origin + url;
  return url;
}

export function MediaLibrary() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [activeProvider, setActiveProvider] =
    useState<StoredStorageProvider>("cloudflare_r2");
  const [truncated, setTruncated] = useState(false);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const fetchMedia = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_SIZE),
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (typeFilter) params.set("type", typeFilter);
      const res = await fetch(`/api/media?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load media");
      const data = json.data ?? json;
      setItems(data.media || []);
      setActiveProvider(data.activeProvider || "cloudflare_r2");
      setTruncated(!!data.truncated);
      setPagination(json.pagination || null);
    } catch (error: any) {
      toast.error(error?.message || "Failed to load media");
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, typeFilter]);

  useEffect(() => {
    fetchMedia();
  }, [fetchMedia]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      setUploading(true);
      const formData = new FormData();
      Array.from(files).forEach((f) => formData.append("files", f));
      const res = await fetch("/api/media", { method: "POST", body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Upload failed");
      const data = json.data ?? json;
      toast.success(json?.message || "Files uploaded");
      if (data?.errors?.length) {
        data.errors.forEach((e: { filename: string; error: string }) =>
          toast.error(`${e.filename}: ${e.error}`)
        );
      }
      setPage(1);
      await fetchMedia();
    } catch (error: any) {
      toast.error(error?.message || "Upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (item: MediaItem) => {
    try {
      setDeletingId(item.id);
      const params = new URLSearchParams({
        provider: item.provider,
        key: item.objectKey,
      });
      const res = await fetch(`/api/media?${params.toString()}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to delete");
      toast.success("File deleted");
      if (items.length === 1 && page > 1) {
        setPage((p) => p - 1);
      } else {
        await fetchMedia();
      }
    } catch (error: any) {
      toast.error(error?.message || "Failed to delete");
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(absoluteUrl(url));
      toast.success("URL copied to clipboard");
    } catch {
      toast.error("Could not copy URL");
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground">
            Every file in your storage — copy a URL to reuse it anywhere.
          </p>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>New uploads go to:</span>
            <Badge variant="secondary" className="gap-1">
              {activeProvider === "local" ? (
                <HardDrive className="h-3 w-3" />
              ) : (
                <Cloud className="h-3 w-3" />
              )}
              {STORAGE_PROVIDER_LABELS[activeProvider]}
            </Badge>
          </div>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => handleUpload(e.target.files)}
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…
              </>
            ) : (
              <>
                <Upload className="mr-2 h-4 w-4" /> Upload files
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Search + type filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search files…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="inline-flex items-center gap-1 rounded-md border p-1">
          {TYPE_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => {
                setTypeFilter(f.value);
                setPage(1);
              }}
              className={cn(
                "rounded px-3 py-1 text-xs font-medium transition-colors",
                typeFilter === f.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {truncated && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/30">
          <AlertTriangle className="h-3.5 w-3.5" />
          Showing the most recent files — your storage has more than can be
          listed at once.
        </div>
      )}

      {/* Content */}
      {loading ? (
        <MediaGridSkeleton />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <ImageOff className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">
              {debouncedSearch || typeFilter
                ? "No files match your filters"
                : "No media yet"}
            </p>
            <p className="text-xs text-muted-foreground">
              {debouncedSearch || typeFilter
                ? "Try a different search or filter."
                : "Upload files to build your media library."}
            </p>
          </div>
          {!debouncedSearch && !typeFilter && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              <Upload className="mr-2 h-4 w-4" /> Upload files
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              onCopy={() => handleCopy(item.url)}
              onDelete={() => handleDelete(item)}
              deleting={deletingId === item.id}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {pagination && pagination.totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-muted-foreground">
            {pagination.total} file{pagination.total === 1 ? "" : "s"} · page{" "}
            {pagination.page} of {pagination.totalPages}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={!pagination.hasPrev || loading}
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p + 1)}
              disabled={!pagination.hasNext || loading}
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function MediaCard({
  item,
  onCopy,
  onDelete,
  deleting,
}: {
  item: MediaItem;
  onCopy: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const [imgError, setImgError] = useState(false);
  const showImage = item.type === "image" && !imgError;
  const ext = (item.filename.split(".").pop() || "file").toUpperCase();

  return (
    <div className="group flex flex-col overflow-hidden rounded-lg bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] transition-shadow hover:shadow-sm dark:shadow-none">
      {/* Preview — fixed height so every card is identical regardless of the
          image's aspect ratio or whether its thumbnail loads. */}
      <div className="relative h-36 w-full overflow-hidden bg-muted/40">
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.previewUrl}
            alt={item.originalName}
            loading="lazy"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground">
            {item.type === "video" ? (
              <Film className="h-8 w-8" />
            ) : (
              <FileText className="h-8 w-8" />
            )}
            <span className="text-xs font-medium">{ext}</span>
          </div>
        )}
        <Badge
          variant="secondary"
          className="absolute left-2 top-2 gap-1 bg-background/85 backdrop-blur"
        >
          {item.provider === "local" ? (
            <HardDrive className="h-3 w-3" />
          ) : (
            <Cloud className="h-3 w-3" />
          )}
          {STORAGE_PROVIDER_LABELS[item.provider]}
        </Badge>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="truncate text-sm font-medium" title={item.originalName}>
          {item.originalName}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {formatBytes(item.size)}
          {item.lastModified ? ` · ${formatDate(item.lastModified)}` : ""}
          {item.uploadedBy?.name ? ` · ${item.uploadedBy.name}` : ""}
        </p>
      </div>

      {/* Actions */}
      <div className="flex items-center border-t">
        <button
          type="button"
          onClick={onCopy}
          className="flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Copy className="h-3.5 w-3.5" /> Copy URL
        </button>
        <div className="h-6 w-px bg-border" />
        <ConfirmationDialog
          title="Delete file"
          description={`"${item.originalName}" will be permanently removed from storage. If this file is used elsewhere in the app (e.g. a property photo), that reference will break. This cannot be undone.`}
          confirmText="Delete"
          variant="destructive"
          onConfirm={onDelete}
          loading={deleting}
        >
          <button
            type="button"
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10",
              deleting && "opacity-60"
            )}
          >
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Delete
          </button>
        </ConfirmationDialog>
      </div>
    </div>
  );
}
