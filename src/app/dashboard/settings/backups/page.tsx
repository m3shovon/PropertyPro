"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "@/lib/auth-client";
import {
  AlertTriangle,
  Archive,
  DatabaseBackup,
  Download,
  FileArchive,
  Loader2,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { BackupSettingsSkeleton } from "@/components/settings/backups-skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";

type BackupType = "database" | "application";

interface RestoreResult {
  targetDatabaseName: string;
  collectionCount: number;
  documentCount: number;
  warnings?: string[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${unit}`;
}

export default function BackupSettingsPage() {
  const router = useRouter();
  const { status } = useSession();
  const { permissions, isLoading: permissionsLoading } = useAuthorization();
  const canBackupRestore = permissions.includes("backup_restore");
  const [loading, setLoading] = useState<BackupType | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirmation, setRestoreConfirmation] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);

  useEffect(() => {
    if (
      status === "authenticated" &&
      !permissionsLoading &&
      !canBackupRestore
    ) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, permissionsLoading, canBackupRestore, router]);

  async function startBackup(type: BackupType) {
    setLoading(type);
    try {
      const response = await fetch(`/api/backups/${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation:
            type === "database" ? "BACKUP_DATABASE" : "BACKUP_APPLICATION",
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || "Could not start the backup");
      }

      const downloadUrl = payload?.data?.downloadUrl;
      const ticket = payload?.data?.ticket;
      if (typeof downloadUrl !== "string" || typeof ticket !== "string") {
        throw new Error("The server did not return a backup download link");
      }

      // A normal form POST lets the browser stream the response straight to
      // disk without buffering a Blob. Keeping the ticket in the request body
      // also prevents it from appearing in access logs and referrer URLs.
      const form = document.createElement("form");
      form.method = "POST";
      form.action = downloadUrl;
      form.style.display = "none";
      const ticketInput = document.createElement("input");
      ticketInput.type = "hidden";
      ticketInput.name = "ticket";
      ticketInput.value = ticket;
      form.appendChild(ticketInput);
      document.body.appendChild(form);
      form.submit();
      window.setTimeout(() => form.remove(), 0);

      toast.success(
        type === "database"
          ? "Database backup is being prepared. Keep this tab open until the download starts."
          : "Full application backup is being prepared. Large media libraries can take several minutes.",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not start the backup",
      );
      throw error;
    } finally {
      setLoading(null);
    }
  }

  async function restoreDatabase() {
    if (!restoreFile) throw new Error("Select a database backup ZIP");
    setRestoring(true);
    setRestoreResult(null);
    try {
      const authorizationResponse = await fetch(
        "/api/backups/restore/authorize",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmation: restoreConfirmation,
            fileName: restoreFile.name,
            fileSize: restoreFile.size,
          }),
        },
      );
      const authorization = await authorizationResponse.json();
      if (!authorizationResponse.ok) {
        throw new Error(
          authorization?.error || "Could not authorize the database restore",
        );
      }

      const ticket = authorization?.data?.ticket;
      const uploadUrl = authorization?.data?.uploadUrl;
      if (typeof ticket !== "string" || typeof uploadUrl !== "string") {
        throw new Error("The server did not return a secure restore ticket");
      }

      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": restoreFile.type || "application/zip",
          "X-Restore-Ticket": ticket,
          "X-Restore-Size": String(restoreFile.size),
        },
        body: restoreFile,
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || "Database restore failed");
      }

      setRestoreResult(payload.data as RestoreResult);
      setRestoreConfirmation("");
      toast.success("Database restore completed successfully");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Database restore failed",
      );
    } finally {
      setRestoring(false);
    }
  }

  // The header needs no data, so it is painted immediately and kept identical
  // across both states — only the body below it swaps from skeleton to page.
  const header = (
    <div className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight">Backups</h1>
      <p className="text-sm text-muted-foreground">
        Download portable, restore-documented copies of your data or the
        complete PropertyPro deployment.
      </p>
    </div>
  );

  // Session resolution, the permission fetch and the unauthorized redirect all
  // show the same shape-matched skeleton, so a slow load never blanks the page
  // or jumps as one gate clears into the next.
  if (
    status === "loading" ||
    permissionsLoading ||
    (status === "authenticated" && !canBackupRestore)
  ) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        {header}
        <BackupSettingsSkeleton />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {header}

      <Alert className="border-amber-500/40 bg-amber-500/5">
        <AlertTriangle className="h-4 w-4 text-amber-600" />
        <AlertTitle>Sensitive administrative export</AlertTitle>
        <AlertDescription>
          Backup files can contain personal, financial, authentication, and
          integration data. Store them in an encrypted location, restrict
          access, and delete local copies when they are no longer needed.
        </AlertDescription>
      </Alert>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader>
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="rounded-lg bg-blue-500/10 p-2 text-blue-600">
                <DatabaseBackup className="h-5 w-5" />
              </div>
              <Badge variant="secondary">Usually faster</Badge>
            </div>
            <CardTitle>Database backup</CardTitle>
            <CardDescription>
              A streamed ZIP of the active MongoDB database, ready to save on
              this computer.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-5">
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                All collections, documents, views, and index definitions
              </li>
              <li className="flex gap-2">
                <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Canonical MongoDB Extended JSON preserves BSON value types
              </li>
              <li className="flex gap-2">
                <Download className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Includes a manifest, restore script, and restore instructions
              </li>
            </ul>

            <ConfirmationDialog
              title="Download database backup?"
              description="This creates a live logical export of the entire application database. Avoid making important changes until the download completes, and protect the resulting file as sensitive data."
              confirmText="Create & download"
              onConfirm={() => startBackup("database")}
              loading={loading === "database"}
              disabled={loading !== null}
            >
              <Button className="mt-auto w-full" disabled={loading !== null}>
                {loading === "database" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-2 h-4 w-4" />
                )}
                Download database backup
              </Button>
            </ConfirmationDialog>
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader>
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="rounded-lg bg-violet-500/10 p-2 text-violet-600">
                <FileArchive className="h-5 w-5" />
              </div>
              <Badge variant="secondary">Complete package</Badge>
            </div>
            <CardTitle>Full application backup</CardTitle>
            <CardDescription>
              A portable ZIP containing the database, application files, and
              active uploaded media.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-5">
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <DatabaseBackup className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Includes the same complete database export
              </li>
              <li className="flex gap-2">
                <Archive className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Source, lockfiles, public assets, and local uploads
              </li>
              <li className="flex gap-2">
                <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                R2 media is included; runtime .env secrets and rebuildable
                caches are excluded
              </li>
            </ul>

            <ConfirmationDialog
              title="Download full application backup?"
              description="This export can be large and resource-intensive because it includes the database and active media storage. Keep this tab open and avoid deployments or important data changes until the download completes."
              confirmText="Create & download"
              onConfirm={() => startBackup("application")}
              loading={loading === "application"}
              disabled={loading !== null}
            >
              <Button className="mt-auto w-full" disabled={loading !== null}>
                {loading === "application" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-2 h-4 w-4" />
                )}
                Download full application backup
              </Button>
            </ConfirmationDialog>
          </CardContent>
        </Card>
      </div>

      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Recommended production strategy</AlertTitle>
        <AlertDescription>
          Use these downloads for migrations and manual recovery points. Also
          enable scheduled, encrypted, off-site MongoDB snapshots and periodic
          restore drills; a backup is only proven after a successful restore.
        </AlertDescription>
      </Alert>

      <Card className="border-red-500/40">
        <CardHeader>
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="rounded-lg bg-red-500/10 p-2 text-red-600">
              <RotateCcw className="h-5 w-5" />
            </div>
            <Badge variant="destructive">Danger zone</Badge>
          </div>
          <CardTitle>Restore database</CardTitle>
          <CardDescription>
            Replace this installation&apos;s database with a PropertyPro database
            backup. The archive is fully staged and verified before the live
            collections are swapped.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>This replaces all current application data</AlertTitle>
            <AlertDescription>
              Take a fresh backup first. Keep this tab open, stop normal user
              activity, and do not restart or deploy the application until the
              restore completes. Use the database-only ZIP, not a full
              application backup ZIP.
            </AlertDescription>
          </Alert>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="restore-file">
                Database backup ZIP
              </label>
              <label
                htmlFor="restore-file"
                className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition-colors hover:bg-muted/50"
              >
                <Upload className="mb-2 h-5 w-5 text-muted-foreground" />
                <span className="max-w-full truncate text-sm font-medium">
                  {restoreFile?.name || "Choose database backup"}
                </span>
                <span className="mt-1 text-xs text-muted-foreground">
                  {restoreFile
                    ? formatBytes(restoreFile.size)
                    : "PropertyPro database .zip files only"}
                </span>
              </label>
              <input
                id="restore-file"
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                className="sr-only"
                disabled={restoring || loading !== null}
                onChange={(event) => {
                  setRestoreFile(event.target.files?.[0] || null);
                  setRestoreResult(null);
                }}
              />
            </div>

            <div className="space-y-2">
              <label
                className="text-sm font-medium"
                htmlFor="restore-confirmation"
              >
                Type <code>RESTORE DATABASE</code> to continue
              </label>
              <input
                id="restore-confirmation"
                value={restoreConfirmation}
                onChange={(event) => setRestoreConfirmation(event.target.value)}
                placeholder="RESTORE DATABASE"
                autoComplete="off"
                spellCheck={false}
                disabled={restoring || loading !== null}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                Invalid or incomplete archives are discarded before your live
                data is touched. During the final swap, normal API activity is
                temporarily placed in maintenance mode.
              </p>
            </div>
          </div>

          <ConfirmationDialog
            title="Replace the entire database?"
            description="This is the final confirmation. Every current PropertyPro collection will be replaced by the selected backup. After completion, sign in with an account and password that existed when the backup was created."
            confirmText="Restore entire database"
            variant="destructive"
            onConfirm={restoreDatabase}
            loading={restoring}
            disabled={
              !restoreFile ||
              restoreConfirmation !== "RESTORE DATABASE" ||
              restoring ||
              loading !== null
            }
          >
            <Button
              variant="destructive"
              disabled={
                !restoreFile ||
                restoreConfirmation !== "RESTORE DATABASE" ||
                restoring ||
                loading !== null
              }
            >
              {restoring ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="mr-2 h-4 w-4" />
              )}
              {restoring ? "Staging and restoring…" : "Restore database"}
            </Button>
          </ConfirmationDialog>

          {restoring && (
            <Alert className="border-blue-500/40 bg-blue-500/5">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              <AlertTitle>Restore in progress</AlertTitle>
              <AlertDescription>
                The server is streaming and validating the backup. Large
                databases can take several minutes. Do not close this tab.
              </AlertDescription>
            </Alert>
          )}

          {restoreResult && (
            <Alert className="border-emerald-500/40 bg-emerald-500/5">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <AlertTitle>Database restored successfully</AlertTitle>
              <AlertDescription className="space-y-3">
                <p>
                  Restored {restoreResult.collectionCount.toLocaleString()} MongoDB
                  objects and {restoreResult.documentCount.toLocaleString()} documents
                  into {restoreResult.targetDatabaseName}.
                </p>
                {restoreResult.warnings?.map((warning) => (
                  <p key={warning} className="text-amber-700 dark:text-amber-400">
                    {warning}
                  </p>
                ))}
                <Button
                  size="sm"
                  onClick={() =>
                    void signOut({ callbackUrl: "/auth/signin?restored=1" })
                  }
                >
                  Sign in to the restored application
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
