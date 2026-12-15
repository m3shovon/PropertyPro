"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  STORAGE_PROVIDER_LABELS,
  type StorageProvider,
} from "@/lib/storage/types";

/**
 * PropertyPro - Storage Setup Guide
 *
 * The account-setup checklist for the selected provider, plus the one thing an
 * admin has to do that no form can do for them: deal with the media that is
 * already on the server's disk.
 *
 * Local disk was retired in 3.1, so every install now has to reach an
 * object-storage provider before it can accept a single upload — and none of
 * the four is guessable from the field labels alone. The steps live here rather
 * than in a README because they are needed at exactly the moment the fields
 * above are empty.
 */

/** A step, with an optional command or config fragment shown verbatim. */
interface GuideStep {
  text: string;
  code?: string;
}

/** Where the provider's own dashboard lives. MinIO has none — it is software. */
const CONSOLE: Record<StorageProvider, { url: string; label: string }> = {
  cloudflare_r2: {
    url: "https://dash.cloudflare.com/?to=/:account/r2",
    label: "Open the Cloudflare dashboard",
  },
  s3: {
    url: "https://s3.console.aws.amazon.com/s3/buckets",
    label: "Open the AWS S3 console",
  },
  digitalocean: {
    url: "https://cloud.digitalocean.com/spaces",
    label: "Open DigitalOcean Spaces",
  },
  minio: {
    url: "https://min.io/docs/minio/container/index.html",
    label: "Open the MinIO install guide",
  },
  cloudinary: {
    url: "https://console.cloudinary.com/settings/api-keys",
    label: "Open the Cloudinary API Keys console",
  },
};

const SETUP: Record<StorageProvider, { steps: GuideStep[]; caution: string }> = {
  cloudflare_r2: {
    steps: [
      {
        text: "In the Cloudflare dashboard open R2 → Create bucket. Its name goes in Bucket Name above.",
      },
      {
        text: "R2 → Manage R2 API Tokens → Create API token, permission Object Read & Write, scoped to that bucket. Copy both halves into Access Key ID and Secret Access Key — the secret is shown once.",
      },
      {
        text: "Copy the 32-character Account ID from the R2 overview sidebar into Account ID.",
      },
      {
        text: "Bucket → Settings → Public access: enable the r2.dev subdomain or connect a custom domain, then paste that address into Public URL / CDN.",
      },
      {
        text: "Press Test Connection, then Save Settings.",
      },
    ],
    caution:
      "Without a Public URL every property photo and document link returns 403 in the browser while the credentials still look correct — R2's own endpoint only answers signed requests, so it is never anonymously readable. A custom domain beats r2.dev: Cloudflare's CDN then answers cached requests without billing the bucket.",
  },
  s3: {
    steps: [
      {
        text: "Create a bucket in the S3 console and note its region — it goes in Region exactly as AWS writes it (us-east-1, eu-west-2, …).",
      },
      {
        text: "IAM → create a user with programmatic access and a policy granting these actions on that bucket, then copy its key pair into Access Key ID and Secret Access Key:",
        code: "s3:PutObject, s3:GetObject, s3:DeleteObject, s3:ListBucket",
      },
      {
        text: "Allow public reads with a bucket policy, or put CloudFront in front of the bucket and paste that domain into Public URL / CDN. Leave the field blank to serve straight from the bucket URL.",
      },
      {
        text: "Press Test Connection, then Save Settings.",
      },
    ],
    caution:
      "New buckets have Block all public access switched on. Leave it on only if you serve through CloudFront — otherwise every uploaded image returns 403 in the browser even though the connection test passes.",
  },
  digitalocean: {
    steps: [
      {
        text: "Spaces Object Storage → Create a Space. The datacenter you pick is the endpoint (nyc3, fra1, sgp1, …) and goes in Region; the Space's own name goes in Space Name.",
      },
      {
        text: "API → Spaces Keys → Generate New Key, and copy both halves into Access Key ID and Secret Access Key.",
      },
      {
        text: "Space → Settings → set File Listing to public, or enable the CDN.",
      },
      {
        text: "Leave Public URL / CDN blank to serve from the Space itself, or paste the CDN endpoint (…cdn.digitaloceanspaces.com) to serve from the edge. Then Test Connection and Save Settings.",
      },
    ],
    caution:
      "A Space cannot be moved between datacenters once it exists — its region is fixed at creation, and the Region field here has to match that slug exactly or the connection test fails.",
  },
  minio: {
    steps: [
      {
        text: "Run MinIO next to the app — Coolify and Dokploy both have a one-click template. Mount a volume at /data, or the next redeploy takes every uploaded file with it.",
        code: "volumes:\n  - minio-data:/data",
      },
      {
        text: "Open the MinIO console (port 9001 by default), create a bucket, then Access Keys → Create access key.",
      },
      {
        text: "Let browsers read the bucket:",
        code: "mc anonymous set download myminio/<bucket>",
      },
      {
        text: "Endpoint URL is the API address (port 9000), not the console. Region can stay blank — MinIO ignores it unless it was configured with one. Public URL / CDN is where browsers reach the bucket; blank serves from the endpoint above.",
      },
      {
        text: "Press Test Connection, then Save Settings.",
      },
    ],
    caution:
      "Serve MinIO over HTTPS on its own subdomain. Browsers block mixed content, so an http:// endpoint breaks every image on an HTTPS install.",
  },
  cloudinary: {
    steps: [
      {
        text: "In the Cloudinary Console open Settings → API Keys. Copy your Cloud Name into Cloud Name (or STORAGE_BUCKET in .env.local).",
      },
      {
        text: "Copy your API Key into Access Key ID and your API Secret into Secret Access Key.",
      },
      {
        text: "Leave Custom Delivery URL blank unless you use a custom CNAME in Cloudinary.",
      },
      {
        text: "Press Test Connection, then Save Settings.",
      },
    ],
    caution:
      "Cloudinary treats Access Key ID as your API Key, Secret Access Key as your API Secret, and Bucket Name as your Cloud Name.",
  },
};

/**
 * What to do about media from an earlier install. PropertyPro has no automatic
 * mover — legacy files stay readable where they are — so the honest steps are:
 * leave them alone, re-upload what matters, and back the folder up before a
 * deploy that would delete it.
 */
const LEGACY_STEPS: GuideStep[] = [
  {
    text: "Files from a pre-3.1 install sit in public/uploads/ on the server. They stay readable and keep appearing in the Media Library next to the bucket's files, so nothing breaks the moment you switch.",
  },
  {
    text: "There is no automatic mover. Re-upload the ones that matter — property photos, branding, lease documents — and delete the local copies from the Media Library once the new ones load.",
  },
  {
    text: "Upgrading an install that used R2 before 3.1? Copy the old credentials into the per-provider layout so this page opens pre-filled. The dry run writes nothing.",
    code: "pnpm db:migrate-storage-providers --dry-run\npnpm db:migrate-storage-providers",
  },
];

const BACKUP_COMMAND = "cp -r public/uploads ~/propertypro-media-backup/";

export function StorageSetupGuide({
  provider,
  configured,
  legacyLocal,
}: {
  provider: StorageProvider;
  /** Credentials are already on file, so the steps are reference, not work. */
  configured: boolean;
  /** The stored provider is the retired "local", so the move is overdue. */
  legacyLocal: boolean;
}) {
  const setup = SETUP[provider];
  const consoleLink = CONSOLE[provider];

  // Open what is actually unfinished: the steps while the provider has no
  // credentials, the legacy section while the install is still on local disk.
  return (
    <Card className="gap-0 py-0">
      <Section
        icon={BookOpen}
        title={`${STORAGE_PROVIDER_LABELS[provider]} setup guide`}
        defaultOpen={!configured}
      >
        <Steps steps={setup.steps} />
        <Caution>{setup.caution}</Caution>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild type="button" variant="outline" size="sm">
            <a href={consoleLink.url} target="_blank" rel="noopener noreferrer">
              {consoleLink.label}
              <ExternalLink className="ml-2 h-3.5 w-3.5" />
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">
            Test Connection only checks that the credentials can reach the
            bucket. Public readability is a separate setting on every provider —
            upload one image afterwards and open it in a new tab to be sure.
          </p>
        </div>
      </Section>

      <Section
        icon={ArrowRightLeft}
        title="Files you already have"
        defaultOpen={legacyLocal}
        className="border-t"
      >
        <p className="text-xs leading-relaxed text-muted-foreground">
          Choosing a provider only changes where new uploads go. Everything
          uploaded before it stays where it was and keeps loading until you move
          it across.
        </p>
        <Steps steps={LEGACY_STEPS} />
        <Caution>
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="block">
              Before your next deploy: if your update method replaces the app
              folder — cPanel upload, zip overwrite, a container with no volume —
              copy the media off the server first. Replacing the folder deletes
              it.
            </span>
            <Snippet code={BACKUP_COMMAND} />
          </span>
        </Caution>
      </Section>
    </Card>
  );
}

/**
 * One collapsible block. Hand-rolled rather than pulled from a primitive
 * because the app has no accordion component, and this needs nothing an
 * open/closed boolean cannot express.
 */
function Section({
  icon: Icon,
  title,
  defaultOpen,
  className,
  children,
}: {
  icon: typeof BookOpen;
  title: string;
  defaultOpen: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {title}
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open && <div className="space-y-3 px-6 pb-5">{children}</div>}
    </div>
  );
}

function Steps({ steps }: { steps: GuideStep[] }) {
  return (
    <ol className="space-y-3">
      {steps.map((step, index) => (
        <li key={step.text} className="flex gap-3">
          <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-background text-[11px] font-medium tabular-nums ring-1 ring-border">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <p>{step.text}</p>
            {step.code && <Snippet code={step.code} />}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The one thing in each section that breaks a live install if it is skipped. */
function Caution({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      {children}
    </p>
  );
}

/**
 * A command block. Commands are what an admin gets wrong by retyping — a
 * missing `--dry-run` runs the real migration — so every one of them is
 * copyable.
 */
function Snippet({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Unable to copy");
    }
  };

  return (
    <span className="relative block">
      <span className="block overflow-x-auto whitespace-pre rounded-md bg-background py-1.5 pl-2.5 pr-9 font-mono text-[11px] leading-relaxed text-foreground ring-1 ring-border">
        {code}
      </span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label="Copy"
        className="absolute right-1 top-1 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-600" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
    </span>
  );
}
