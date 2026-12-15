"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ArrowRight, LockKeyhole, RefreshCw } from "lucide-react";
import { PropertyStatus } from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { summarizePropertyUnitStatuses } from "@/lib/leases/lifecycle-algorithms";

interface PropertyStatusManagerProps {
  currentStatus: PropertyStatus;
  unitStatuses: Array<string | undefined>;
  onViewUnits: () => void;
}

const PropertyStatusManager: React.FC<PropertyStatusManagerProps> = ({
  currentStatus,
  unitStatuses,
  onViewUnits,
}) => {
  const { t } = useLocalizationContext();
  const summary = summarizePropertyUnitStatuses(unitStatuses, currentStatus);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <LockKeyhole className="h-4 w-4" />
          {t("properties.statusManager.automatic.badge")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary">
            <RefreshCw className="h-4 w-4" />
          </div>
          <div className="space-y-1">
            <p className="font-semibold">
              {t("properties.statusManager.automatic.title")}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("properties.statusManager.automatic.description")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-sm">
          {(
            ["available", "occupied", "maintenance", "unavailable"] as const
          ).map((status) => (
            <div key={status} className="rounded-md px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
              <div className="font-semibold">{summary[status]}</div>
              <div className="text-xs text-muted-foreground">
                {t(`properties.status.${status}`)}
              </div>
            </div>
          ))}
        </div>

        <p className="text-xs text-muted-foreground">
          {t("properties.statusManager.automatic.rule")}
        </p>

        <Button variant="ghost" size="sm" className="w-full" onClick={onViewUnits}>
          {t("properties.statusManager.automatic.viewUnits")}
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </PopoverContent>
    </Popover>
  );
};

export default PropertyStatusManager;
