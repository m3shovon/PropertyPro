"use client";

/**
 * TenantDocuments — the Documents tab of the tenant details page.
 *
 * Lists the URLs stored on the tenant profile (Tenant.documents) and lets
 * company staff upload new files (R2 via /api/upload, then PATCH
 * addDocument) or remove existing ones (PATCH removeDocument, then
 * best-effort storage cleanup).
 */

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  CloudUpload,
  Download,
  Eye,
  File,
  FileImage,
  FileText,
  FolderOpen,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

// Mirrors UPLOAD_CONFIG in /api/upload for uploadType "document".
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/svg+xml",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
const ACCEPT_ATTR = ALLOWED_TYPES.join(",");

interface TenantDocumentsProps {
  tenantId: string;
  documents: string[];
  /** Refetch the tenant after the document list changes. */
  onUpdate: () => void;
  className?: string;
}

function documentName(url: string): string {
  try {
    const parsed = new URL(url, "https://placeholder.local");
    const last = parsed.pathname.split("/").filter(Boolean).pop() || url;
    return decodeURIComponent(last);
  } catch {
    const last = url.split("/").filter(Boolean).pop() || url;
    return decodeURIComponent(last);
  }
}

function fileIcon(name: string) {
  const extension = name.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "pdf":
      return <FileText className="h-4 w-4 text-red-600" />;
    case "doc":
    case "docx":
      return <FileText className="h-4 w-4 text-blue-600" />;
    case "jpg":
    case "jpeg":
    case "png":
    case "webp":
    case "svg":
      return <FileImage className="h-4 w-4 text-emerald-600" />;
    default:
      return <File className="h-4 w-4 text-muted-foreground" />;
  }
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export default function TenantDocuments({
  tenantId,
  documents,
  onUpdate,
  className,
}: TenantDocumentsProps) {
  const { t } = useLocalizationContext();
  const { isCompanyStaff } = useAuthorization();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [documentToRemove, setDocumentToRemove] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const validateFiles = (files: File[]): boolean => {
    const oversized = files.find((file) => file.size > MAX_FILE_SIZE);
    if (oversized) {
      toast.error(
        t("tenants.details.documents.toasts.fileTooLarge", {
          values: { name: oversized.name },
        }),
      );
      return false;
    }
    const invalid = files.find((file) => !ALLOWED_TYPES.includes(file.type));
    if (invalid) {
      toast.error(
        t("tenants.details.documents.toasts.invalidFileType", {
          values: { name: invalid.name },
        }),
      );
      return false;
    }
    return true;
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    if (validateFiles(files)) {
      setSelectedFiles((prev) => [...prev, ...files]);
    }
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length && validateFiles(files)) {
      setSelectedFiles((prev) => [...prev, ...files]);
    }
  };

  const cleanupUploads = async (urls: string[]) => {
    await Promise.allSettled(
      urls.map((url) =>
        fetch(`/api/upload?url=${encodeURIComponent(url)}`, {
          method: "DELETE",
        }),
      ),
    );
  };

  const attachDocument = async (url: string) => {
    const response = await fetch(`/api/tenants/${tenantId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "addDocument", document: url }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
      throw new Error(payload?.error || "Failed to attach document");
    }
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0) {
      toast.error(t("tenants.details.documents.toasts.noFiles"));
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);
    const uploadedUrls: string[] = [];
    try {
      for (let index = 0; index < selectedFiles.length; index += 1) {
        const file = selectedFiles[index];
        const formData = new FormData();
        formData.append("file", file);
        formData.append("type", "document");
        formData.append("folder", `PropertyPro/tenant-documents/${tenantId}`);

        const response = await fetch("/api/upload", {
          method: "POST",
          body: formData,
        });
        const payload = await response.json().catch(() => null);
        const url = payload?.data?.url as string | undefined;
        if (!response.ok || !payload?.success || !url) {
          throw new Error(
            payload?.error ||
              payload?.message ||
              `Failed to upload ${file.name}`,
          );
        }

        await attachDocument(url);
        uploadedUrls.push(url);
        setUploadProgress(
          Math.round(((index + 1) / selectedFiles.length) * 100),
        );
      }

      toast.success(
        t("tenants.details.documents.toasts.uploadSuccess", {
          values: { count: uploadedUrls.length },
        }),
      );
      setSelectedFiles([]);
      setIsUploadOpen(false);
      onUpdate();
    } catch (error) {
      // Documents already attached stay attached; only the failed file needs
      // attention. Surface the error and refresh what did succeed.
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("tenants.details.documents.toasts.uploadError"),
      );
      if (uploadedUrls.length > 0) onUpdate();
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleRemove = async () => {
    if (!documentToRemove) return;
    setIsRemoving(true);
    try {
      const response = await fetch(`/api/tenants/${tenantId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "removeDocument",
          document: documentToRemove,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || "Failed to remove document");
      }
      // Best-effort storage cleanup — the profile reference is already gone.
      await cleanupUploads([documentToRemove]);
      toast.success(t("tenants.details.documents.toasts.removeSuccess"));
      setDocumentToRemove(null);
      onUpdate();
    } catch {
      toast.error(t("tenants.details.documents.toasts.removeError"));
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <Card className={className}>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5" />
            {t("tenants.details.documents.title")} ({documents.length})
          </CardTitle>
          <CardDescription>
            {t("tenants.details.documents.description")}
          </CardDescription>
        </div>
        {isCompanyStaff && (
          <Button
            onClick={() => setIsUploadOpen(true)}
            className="flex items-center gap-2"
          >
            <CloudUpload className="h-4 w-4" />
            {t("tenants.details.documents.uploadButton")}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {documents.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-center">
            <div className="p-4 rounded-full bg-muted/50">
              <FolderOpen className="h-10 w-10 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-lg">
                {t("tenants.details.documents.empty.title")}
              </p>
              <p className="text-sm text-muted-foreground max-w-md">
                {t("tenants.details.documents.empty.description")}
              </p>
            </div>
            {isCompanyStaff && (
              <Button
                variant="outline"
                onClick={() => setIsUploadOpen(true)}
                className="flex items-center gap-2"
              >
                <CloudUpload className="h-4 w-4" />
                {t("tenants.details.documents.uploadButton")}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {documents.map((url) => {
              const name = documentName(url);
              return (
                <div
                  key={url}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {fileIcon(name)}
                    <p className="text-sm font-medium truncate">{name}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => window.open(url, "_blank")}
                      aria-label={t("tenants.details.documents.actions.view")}
                      title={t("tenants.details.documents.actions.view")}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button asChild variant="ghost" size="icon">
                      <a
                        href={url}
                        download
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t(
                          "tenants.details.documents.actions.download",
                        )}
                        title={t("tenants.details.documents.actions.download")}
                      >
                        <Download className="h-4 w-4" />
                      </a>
                    </Button>
                    {isCompanyStaff && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => setDocumentToRemove(url)}
                        aria-label={t(
                          "tenants.details.documents.actions.remove",
                        )}
                        title={t("tenants.details.documents.actions.remove")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {/* Upload dialog */}
      <Dialog
        open={isUploadOpen}
        onOpenChange={(open) => {
          if (isUploading) return;
          setIsUploadOpen(open);
          if (!open) setSelectedFiles([]);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CloudUpload className="h-5 w-5 text-primary" />
              {t("tenants.details.documents.dialogTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("tenants.details.documents.dialogDescription")}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div
              className={`relative border-2 border-dashed rounded-lg p-6 transition-all duration-200 ${
                isDragOver
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-muted-foreground/50"
              }`}
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                setIsDragOver(false);
              }}
              onDrop={handleDrop}
            >
              <div className="text-center space-y-2">
                <CloudUpload
                  className={`mx-auto h-12 w-12 ${
                    isDragOver ? "text-primary" : "text-muted-foreground"
                  }`}
                />
                <p className="text-sm font-medium">
                  {isDragOver
                    ? t("tenants.details.documents.dropActive")
                    : t("tenants.details.documents.dropInactive")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("tenants.details.documents.dropOr")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("tenants.details.documents.browse")}
                </Button>
              </div>
              <Input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT_ATTR}
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {selectedFiles.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-medium">
                    {t("tenants.details.documents.selectedFiles", {
                      values: { count: selectedFiles.length },
                    })}
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedFiles([])}
                    className="text-xs"
                  >
                    {t("tenants.details.documents.clearAll")}
                  </Button>
                </div>
                <div className="max-h-40 overflow-y-auto space-y-2">
                  {selectedFiles.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex items-center justify-between gap-2 p-2 bg-muted/50 rounded-md"
                    >
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        {fileIcon(file.name)}
                        <div className="min-w-0">
                          <p
                            className="text-xs font-medium truncate"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatFileSize(file.size)}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setSelectedFiles((prev) =>
                            prev.filter((_, i) => i !== index),
                          )
                        }
                        className="h-6 w-6 p-0 shrink-0 hover:bg-red-100 hover:text-red-600"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isUploading && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span>{t("tenants.details.documents.uploading")}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <Progress value={uploadProgress} className="h-2" />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setIsUploadOpen(false);
                setSelectedFiles([]);
              }}
              disabled={isUploading}
            >
              {t("common.cancel")}
            </Button>
            <Button
              onClick={handleUpload}
              disabled={isUploading || selectedFiles.length === 0}
              className="flex items-center gap-2"
            >
              <Upload className="h-4 w-4" />
              {isUploading
                ? t("tenants.details.documents.uploading")
                : t("tenants.details.documents.uploadButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove confirmation */}
      <AlertDialog
        open={documentToRemove !== null}
        onOpenChange={(open) => {
          if (!open && !isRemoving) setDocumentToRemove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("tenants.details.documents.removeDialog.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("tenants.details.documents.removeDialog.description", {
                values: {
                  name: documentToRemove ? documentName(documentToRemove) : "",
                },
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRemoving}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                handleRemove();
              }}
              disabled={isRemoving}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {isRemoving
                ? t("tenants.details.documents.removing")
                : t("tenants.details.documents.removeDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
