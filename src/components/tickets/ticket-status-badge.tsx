"use client";

import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { TicketStatus, TicketPriority } from "@/types";
import { cn } from "@/lib/utils";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

const statusKeys: Record<TicketStatus, string> = {
  [TicketStatus.OPEN]: "tickets.status.open",
  [TicketStatus.IN_PROGRESS]: "tickets.status.inProgress",
  [TicketStatus.RESOLVED]: "tickets.status.resolved",
  [TicketStatus.CLOSED]: "tickets.status.closed",
};

const priorityStyles: Record<TicketPriority, string> = {
  [TicketPriority.LOW]:
    "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-800",
  [TicketPriority.MEDIUM]:
    "bg-yellow-100 text-yellow-700 border-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-400 dark:border-yellow-800",
  [TicketPriority.HIGH]:
    "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-400 dark:border-orange-800",
  [TicketPriority.URGENT]:
    "bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800",
};

const priorityKeys: Record<TicketPriority, string> = {
  [TicketPriority.LOW]: "tickets.priority.low",
  [TicketPriority.MEDIUM]: "tickets.priority.medium",
  [TicketPriority.HIGH]: "tickets.priority.high",
  [TicketPriority.URGENT]: "tickets.priority.urgent",
};

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  const { t } = useLocalizationContext();
  const key = statusKeys[status] || statusKeys[TicketStatus.OPEN];
  return <StatusBadge status={status} label={t(key)} />;
}

export function TicketPriorityBadge({ priority }: { priority: TicketPriority }) {
  const { t } = useLocalizationContext();
  const style = priorityStyles[priority] || priorityStyles[TicketPriority.MEDIUM];
  const key = priorityKeys[priority] || priorityKeys[TicketPriority.MEDIUM];
  return (
    <Badge variant="outline" className={cn("text-xs font-medium", style)}>
      {t(key)}
    </Badge>
  );
}
