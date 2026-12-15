"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Bed,
  Bath,
  Square,
  MapPin,
  Edit,
  Car,
  Wifi,
  Droplets,
  Zap,
  Calendar,
  User,
  Building,
  Search,
} from "lucide-react";
import { EditUnitDialog } from "./EditUnitDialog";
import UnitDetailsModal from "./UnitDetailsModal";
import type { IEmbeddedUnit as Unit } from "@/types";
import { useLocalization } from "@/hooks/use-localization";
import { formatVocabularyLabel } from "@/lib/properties/property-config";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface EnhancedUnitDisplayProps {
  units: Unit[];
  propertyId: string;
  onDeleteUnit?: (unitId: string) => void;
  onAddUnit: () => void;
  onUnitsChange: (() => void) | (() => Promise<void>); // Callback to refresh units after edit
  isLoading?: boolean;
}

export function EnhancedUnitDisplay({
  units,
  propertyId,
  onDeleteUnit,
  onAddUnit,
  onUnitsChange,
  isLoading = false,
}: EnhancedUnitDisplayProps) {
  const { t, formatCurrency, formatNumber, formatDate } = useLocalization();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  const [selectedUnitForDetails, setSelectedUnitForDetails] =
    useState<Unit | null>(null);

  const handleEditUnit = (unit: Unit) => {
    setSelectedUnit(unit);
    setEditDialogOpen(true);
  };

  const handleViewUnitDetails = (unit: Unit) => {
    setSelectedUnitForDetails(unit);
    setDetailsModalOpen(true);
  };

  const handleUnitUpdated = () => {
    onUnitsChange();
    setEditDialogOpen(false);
    setSelectedUnit(null);
  };

  // Filter units based on search and filters
  const filteredUnits = units.filter((unit) => {
    const matchesSearch = unit.unitNumber
      .toLowerCase()
      .includes(searchTerm.toLowerCase());
    const matchesStatus =
      statusFilter === "all" || unit.status === statusFilter;
    const matchesType = typeFilter === "all" || unit.unitType === typeFilter;

    return matchesSearch && matchesStatus && matchesType;
  });

  const unitTypes = Array.from(new Set(units.map((unit) => unit.unitType)));

  return (
    <div className="space-y-6">
      {/* Header with Search and Filters */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle className="flex items-center gap-2">
              <Building className="h-5 w-5 text-muted-foreground" />
              {t("properties.units.list.title")}
              <span className="text-sm font-normal text-muted-foreground">
                (
                {t("properties.units.list.summary", {
                  values: {
                    filtered: filteredUnits.length,
                    total: units.length,
                  },
                })}
                )
              </span>
            </CardTitle>
            <Button onClick={onAddUnit} size="sm">
              <Building className="h-4 w-4 mr-2" />
              {t("properties.units.actions.addUnit")}
            </Button>
          </div>
          {units.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t("properties.units.filters.searchPlaceholder", {
                    defaultValue: "Search units...",
                  })}
                  className="pl-9"
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("properties.units.filters.allStatuses", {
                      defaultValue: "All statuses",
                    })}
                  </SelectItem>
                  {(
                    ["available", "occupied", "maintenance", "unavailable"] as const
                  ).map((status) => (
                    <SelectItem key={status} value={status}>
                      {t(`properties.status.${status}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardHeader>
      </Card>

      {/* Units Grid */}
      {filteredUnits.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Building className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
            <h3 className="mb-2 text-lg font-semibold">
              {units.length === 0
                ? t("properties.units.empty.noUnitsAdded.title")
                : t("properties.units.empty.noUnitsFound.title")}
            </h3>
            <p className="mb-6 text-muted-foreground">
              {units.length === 0
                ? t("properties.units.empty.noUnitsAdded.description")
                : t("properties.units.empty.noUnitsFound.description")}
            </p>
            {units.length === 0 && (
              <Button onClick={onAddUnit}>
                <Building className="h-4 w-4 mr-2" />
                {t("properties.units.actions.addFirstUnit")}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredUnits
            .filter((unit) => unit?.unitNumber)
            .map((unit) => (
              <Card
                key={unit._id?.toString()}
                className="cursor-pointer transition-all duration-200 hover:border-primary/40 hover:shadow-md"
                onClick={() => handleViewUnitDetails(unit)}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold">
                        {t("properties.units.card.unitTitle", {
                          values: { unitNumber: unit.unitNumber },
                        })}
                      </h3>
                      {unit.floor !== undefined && (
                        <p className="flex items-center text-sm text-muted-foreground">
                          <MapPin className="mr-1 h-3 w-3" />
                          {t("properties.units.card.floor", {
                            values: { floor: unit.floor },
                          })}
                        </p>
                      )}
                    </div>
                    <StatusBadge status={unit.status} size="sm" />
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {/* Unit Type */}
                  <div className="flex items-center justify-between">
                    <Badge variant="outline" className="capitalize">
                      {t(`properties.unitType.${unit.unitType}`, {
                        defaultValue: formatVocabularyLabel(unit.unitType),
                      })}
                    </Badge>
                    <div className="text-right">
                      <div className="text-2xl font-bold tracking-tight">
                        {formatCurrency(unit.rentAmount)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t("properties.labels.perMonth")}
                      </div>
                    </div>
                  </div>

                  {/* Unit Details */}
                  <div className="grid grid-cols-3 gap-3 border-t py-3">
                    <div className="text-center">
                      <div className="mb-1 flex items-center justify-center">
                        <Bed className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="text-lg font-semibold">
                        {formatNumber(unit.bedrooms)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t("properties.units.card.beds")}
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="mb-1 flex items-center justify-center">
                        <Bath className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="text-lg font-semibold">
                        {formatNumber(unit.bathrooms)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t("properties.units.card.baths")}
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="mb-1 flex items-center justify-center">
                        <Square className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="text-lg font-semibold">
                        {formatNumber(unit.squareFootage)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t("properties.labels.squareFeetUnit")}
                      </div>
                    </div>
                  </div>

                  {/* Features */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {unit.balcony && (
                        <Badge variant="secondary" className="text-xs">
                          {t("properties.units.features.balcony")}
                        </Badge>
                      )}
                      {unit.patio && (
                        <Badge variant="secondary" className="text-xs">
                          {t("properties.units.features.patio")}
                        </Badge>
                      )}
                      {unit.garden && (
                        <Badge variant="secondary" className="text-xs">
                          {t("properties.units.features.garden")}
                        </Badge>
                      )}
                      {unit.parking?.included && (
                        <Badge variant="secondary" className="text-xs">
                          <Car className="h-3 w-3 mr-1" />
                          {t("properties.units.features.parking")}
                        </Badge>
                      )}
                    </div>

                    {/* Utilities */}
                    <div className="flex flex-wrap gap-1">
                      {unit.utilities?.internet === "included" && (
                        <Badge variant="outline" className="text-xs">
                          <Wifi className="h-3 w-3 mr-1" />
                          {t("properties.units.utilities.internet")}
                        </Badge>
                      )}
                      {unit.utilities?.water === "included" && (
                        <Badge variant="outline" className="text-xs">
                          <Droplets className="h-3 w-3 mr-1" />
                          {t("properties.units.utilities.water")}
                        </Badge>
                      )}
                      {unit.utilities?.electricity === "included" && (
                        <Badge variant="outline" className="text-xs">
                          <Zap className="h-3 w-3 mr-1" />
                          {t("properties.units.utilities.electricity")}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Tenant Info */}
                  {unit.status === "occupied" && unit.currentTenantId && (
                    <div className="rounded-lg border border-info/20 bg-info/10 p-3">
                      <div className="flex items-center text-sm text-info">
                        <User className="h-4 w-4 mr-2" />
                        <span className="font-medium">
                          {t("properties.status.occupied")}
                        </span>
                      </div>
                      {unit.currentLeaseId && (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {t("properties.units.tenant.activeLeaseOnFile")}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Available Date */}
                  {unit.status === "available" && unit.availableFrom && (
                    <div className="rounded-lg border border-success/20 bg-success/10 p-3">
                      <div className="flex items-center text-sm text-success">
                        <Calendar className="h-4 w-4 mr-2" />
                        <span className="font-medium">
                          {t("properties.units.card.availableFrom", {
                            values: {
                              date: formatDate(new Date(unit.availableFrom)),
                            },
                          })}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex gap-2 border-t pt-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleEditUnit(unit);
                      }}
                      className="flex-1"
                    >
                      <Edit className="h-4 w-4 mr-2" />
                      {t("properties.units.actions.editUnit")}
                    </Button>
                    {/* DISABLED: Delete functionality temporarily disabled */}
                    {/* <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteUnit(unit._id);
                      }}
                      className="text-red-600 border-red-200 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button> */}
                  </div>
                </CardContent>
              </Card>
            ))}
        </div>
      )}

      {/* Edit Unit Dialog */}
      <EditUnitDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        propertyId={propertyId}
        unit={selectedUnit}
        onUnitUpdated={handleUnitUpdated}
      />

      {/* Unit Details Modal */}
      {selectedUnitForDetails?._id && (
        <UnitDetailsModal
          open={detailsModalOpen}
          onOpenChange={setDetailsModalOpen}
          propertyId={propertyId}
          unitId={selectedUnitForDetails._id.toString()}
          onUnitUpdated={onUnitsChange}
          onUnitDeleted={() => {
            if (selectedUnitForDetails?._id) {
              onDeleteUnit?.(selectedUnitForDetails._id.toString());
            }
            setDetailsModalOpen(false);
            setSelectedUnitForDetails(null);
          }}
        />
      )}
    </div>
  );
}
