import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  CircleDashed,
  CircleDollarSign,
  CircleDot,
  CircleX,
  Clock3,
  FileClock,
  FilePenLine,
  FileText,
  LoaderCircle,
  UserCheck,
  UserRoundCheck,
  UserX,
  Wrench,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusBadgeTone =
  | "neutral"
  | "primary"
  | "info"
  | "success"
  | "warning"
  | "danger";

export type StatusBadgeSize = "sm" | "md" | "lg";

interface StatusVisual {
  tone: StatusBadgeTone;
  icon: LucideIcon;
}

const statusVisuals: Record<string, StatusVisual> = {
  active: { tone: "success", icon: UserCheck },
  approved: { tone: "success", icon: CheckCircle2 },
  available: { tone: "success", icon: CheckCircle2 },
  completed: { tone: "success", icon: CheckCircle2 },
  paid: { tone: "success", icon: CircleDollarSign },
  resolved: { tone: "success", icon: CheckCircle2 },
  accepted: { tone: "success", icon: CheckCircle2 },
  verified: { tone: "success", icon: CheckCircle2 },
  published: { tone: "success", icon: CheckCircle2 },
  sent: { tone: "success", icon: CheckCircle2 },
  replied: { tone: "success", icon: CheckCircle2 },
  delivered: { tone: "success", icon: CheckCircle2 },
  opened: { tone: "success", icon: CheckCircle2 },
  vacant: { tone: "success", icon: CheckCircle2 },
  all_clear: { tone: "success", icon: CheckCircle2 },
  fully_refunded: { tone: "success", icon: CircleDollarSign },

  open: { tone: "info", icon: CircleDot },
  assigned: { tone: "info", icon: UserRoundCheck },
  in_progress: { tone: "info", icon: LoaderCircle },
  processing: { tone: "info", icon: LoaderCircle },
  running: { tone: "info", icon: LoaderCircle },
  generating: { tone: "info", icon: LoaderCircle },
  screening_in_progress: { tone: "info", icon: LoaderCircle },
  under_review: { tone: "info", icon: Clock3 },
  application_submitted: { tone: "info", icon: FileClock },
  submitted: { tone: "info", icon: FileClock },
  new: { tone: "info", icon: CircleDot },
  reviewing: { tone: "info", icon: Clock3 },
  collected: { tone: "info", icon: CircleDollarSign },
  maintenance: { tone: "info", icon: Wrench },

  pending: { tone: "warning", icon: Clock3 },
  partial: { tone: "warning", icon: CircleDashed },
  issued: { tone: "warning", icon: FileText },
  scheduled: { tone: "warning", icon: Clock3 },
  upcoming: { tone: "warning", icon: Clock3 },
  occupied: { tone: "warning", icon: CircleDot },
  renovation: { tone: "warning", icon: Wrench },
  notice: { tone: "warning", icon: AlertCircle },
  notice_given: { tone: "warning", icon: AlertCircle },
  moving_out: { tone: "warning", icon: UserX },
  expiring: { tone: "warning", icon: Clock3 },
  partially_refunded: { tone: "warning", icon: CircleDollarSign },
  warning: { tone: "warning", icon: AlertCircle },

  overdue: { tone: "danger", icon: AlertCircle },
  late: { tone: "danger", icon: AlertCircle },
  severely_overdue: { tone: "danger", icon: AlertCircle },
  failed: { tone: "danger", icon: CircleX },
  rejected: { tone: "danger", icon: CircleX },
  terminated: { tone: "danger", icon: CircleX },
  expired: { tone: "danger", icon: AlertCircle },
  critical: { tone: "danger", icon: AlertCircle },
  emergency: { tone: "danger", icon: AlertCircle },
  error: { tone: "danger", icon: AlertCircle },
  forfeited: { tone: "danger", icon: CircleX },
  spam: { tone: "danger", icon: Ban },

  inactive: { tone: "neutral", icon: UserX },
  cancelled: { tone: "neutral", icon: Ban },
  canceled: { tone: "neutral", icon: Ban },
  closed: { tone: "neutral", icon: CircleX },
  draft: { tone: "neutral", icon: FilePenLine },
  refunded: { tone: "neutral", icon: CircleDollarSign },
  withdrawn: { tone: "neutral", icon: CircleX },
  moved_out: { tone: "neutral", icon: UserX },
  unavailable: { tone: "neutral", icon: Ban },
  normal: { tone: "neutral", icon: Clock3 },
  archived: { tone: "neutral", icon: FileText },
  read: { tone: "neutral", icon: CheckCircle2 },
  unread: { tone: "primary", icon: CircleDot },
  unknown: { tone: "neutral", icon: CircleDashed },
};

const toneVariants = {
  neutral: "secondary",
  primary: "default",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const;

const sizeClasses: Record<StatusBadgeSize, string> = {
  sm: "rounded-lg px-2.5 py-1 text-xs leading-4 gap-1.5 [&>svg]:size-3",
  md: "h-6 rounded-md px-2 py-0 text-xs leading-none gap-1 [&>svg]:size-3.5",
  lg: "h-7 rounded-lg px-2.5 py-0 text-sm leading-none gap-1.5 [&>svg]:size-4",
};

export function normalizeStatus(status?: string | null): string {
  const normalized = status
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return normalized || "unknown";
}

export function formatStatusLabel(status?: string | null): string {
  return normalizeStatus(status)
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function getStatusVisual(status?: string | null): StatusVisual {
  return statusVisuals[normalizeStatus(status)] ?? statusVisuals.unknown;
}

export interface StatusBadgeProps
  extends Omit<ComponentProps<typeof Badge>, "children" | "variant"> {
  status?: string | null;
  label?: ReactNode;
  children?: ReactNode;
  tone?: StatusBadgeTone;
  icon?: LucideIcon | null;
  showIcon?: boolean;
  size?: StatusBadgeSize;
}

export function StatusBadge({
  status,
  label,
  children,
  tone,
  icon,
  showIcon = true,
  size = "sm",
  className,
  ...props
}: StatusBadgeProps) {
  const normalizedStatus = normalizeStatus(status);
  const visual = getStatusVisual(normalizedStatus);
  const Icon = icon === null ? null : (icon ?? visual.icon);

  return (
    <Badge
      variant={toneVariants[tone ?? visual.tone]}
      data-status={normalizedStatus}
      className={cn(
        "max-w-full capitalize tabular-nums",
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {showIcon && Icon ? <Icon aria-hidden="true" /> : null}
      <span className="truncate">{label ?? formatStatusLabel(status)}</span>
      {children}
    </Badge>
  );
}
