"use client";

/**
 * Property details — a tabbed management page.
 *
 * A photo-collage hero (gallery + identity + quick-facts + a financial glance
 * strip) sits above four tabs that cover the property's full record: overview
 * (specs, occupancy, location, financials, features), units, photos, and
 * amenities. Tab selection syncs with the URL hash so every panel deep-links.
 */

import { toast } from "sonner";
import { useSession } from "@/lib/auth-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  useState,
  useEffect,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DetailPageSkeleton } from "@/components/ui/skeleton-layouts";
import {
  ArrowLeft,
  DollarSign,
  MapPin,
  Edit,
  Trash2,
  ImageIcon,
  Eye,
  Building2,
  LayoutGrid,
  Star,
  Plus,
} from "lucide-react";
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
import { unitService } from "@/lib/services/unit.service";
import { propertyService } from "@/lib/services/property.service";
import { AddUnitDialog } from "@/components/properties/AddUnitDialog";
import PropertyAmenities from "@/components/properties/PropertyAmenities";
import PropertyImageGallery from "@/components/properties/PropertyImageGallery";
import PropertyStatusManager from "@/components/properties/PropertyStatusManager";
import { EnhancedUnitDisplay } from "@/components/properties/UnitDisplay";
import { useLocalization } from "@/hooks/use-localization";
import { formatVocabularyLabel } from "@/lib/properties/property-config";
import { createAccessProfile } from "@/lib/permissions-manager";
import { cn } from "@/lib/utils";

const PROPERTY_TABS = ["overview", "units", "photos", "amenities"] as const;
type PropertyTab = (typeof PROPERTY_TABS)[number];

function isPropertyTab(value: string): value is PropertyTab {
  return PROPERTY_TABS.includes(value as PropertyTab);
}

export default function PropertyDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { data: session } = useSession();
  const [property, setProperty] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PropertyTab>("overview");
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [units, setUnits] = useState<any[]>([]);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showAddUnitDialog, setShowAddUnitDialog] = useState(false);
  const { t, formatCurrency, formatNumber } = useLocalization();
  const propertyId = params.id as string;

  // Helper function to get unit statistics
  const getUnitStats = (units: any[]) => {
    if (!units || units.length === 0) {
      return { available: 0, occupied: 0, maintenance: 0, total: 0, types: [] };
    }

    const stats = {
      available: 0,
      occupied: 0,
      maintenance: 0,
      total: units.length,
      types: [] as string[],
    };

    const typeSet = new Set<string>();

    units.forEach((unit) => {
      switch (unit.status) {
        case "available":
          stats.available++;
          break;
        case "occupied":
          stats.occupied++;
          break;
        case "maintenance":
          stats.maintenance++;
          break;
      }
      typeSet.add(unit.unitType);
    });

    stats.types = Array.from(typeSet);
    return stats;
  };

  // Helper function to get rent range for multi-unit properties
  const getRentRange = (units: any[]) => {
    if (!units || units.length === 0) return null;

    const rents = units.map((unit: any) => unit.rentAmount);
    const minRent = Math.min(...rents);
    const maxRent = Math.max(...rents);

    if (minRent === maxRent) {
      return `${formatCurrency(minRent)}`;
    }

    return `${formatCurrency(minRent)} - ${formatCurrency(maxRent)}`;
  };

  // Helper function to get total square footage from units
  const getTotalSquareFootage = (units: any[]) => {
    if (units.length > 0) {
      return units.reduce(
        (total, unit) => total + (unit.squareFootage || 0),
        0
      );
    }
    return 0;
  };

  // Helper function to get total bedrooms from units
  const getTotalBedrooms = (units: any[]) => {
    if (units.length > 0) {
      return units.reduce((total, unit) => total + (unit.bedrooms || 0), 0);
    }
    return 0;
  };

  // Helper function to get total bathrooms from units
  const getTotalBathrooms = (units: any[]) => {
    if (units.length > 0) {
      return units.reduce((total, unit) => total + (unit.bathrooms || 0), 0);
    }
    return 0;
  };

  // Helper function to get security deposit range from units
  const getSecurityDepositRange = (units: any[]) => {
    if (!units || units.length === 0) return null;

    const deposits = units.map((unit: any) => unit.securityDeposit || 0);
    const minDeposit = Math.min(...deposits);
    const maxDeposit = Math.max(...deposits);

    if (minDeposit === maxDeposit) {
      return `${formatCurrency(minDeposit)}`;
    }

    return `${formatCurrency(minDeposit)} - ${formatCurrency(maxDeposit)}`;
  };

  // Average price per square foot across all units
  const getAveragePricePerSqFt = (units: any[]) => {
    if (units.length === 0) return null;
    const totalRent = units.reduce((sum, u) => sum + (u.rentAmount || 0), 0);
    const totalSqFt = getTotalSquareFootage(units);
    if (totalSqFt <= 0) return null;
    return formatCurrency(Number((totalRent / totalSqFt).toFixed(2)));
  };

  useEffect(() => {
    const fetchProperty = async () => {
      try {
        setLoading(true);
        setError(null);

        const propertyData = await propertyService.getProperty(propertyId);

        if (!propertyData) {
          throw new Error("Property data is null or undefined");
        }

        setProperty(propertyData);

        // Set units from property data for all properties (both single and multi-unit)
        // The API already includes units data, so we don't need to fetch separately
        if (propertyData.units?.length > 0) {
          setUnits(propertyData.units);

          // Ensure totalUnits is in sync with actual units count
          if (propertyData.totalUnits !== propertyData.units.length) {
            setProperty((prev: any) =>
              prev
                ? {
                    ...prev,
                    totalUnits: propertyData.units?.length || 0,
                  }
                : null
            );
          }
        } else {
          setUnits([]);
        }
      } catch (err: any) {
        console.error("Failed to fetch property details", err);
        const errorMessage = t("properties.details.error.fetchFailed");
        toast.error(errorMessage);
        setError(errorMessage);
      } finally {
        setLoading(false);
      }
    };

    if (propertyId) {
      fetchProperty();
    }
  }, [propertyId, t]);

  // Keep each panel directly linkable and make browser back/forward restore
  // the selected tab. Invalid hashes safely fall back to overview.
  useEffect(() => {
    const syncTabFromHash = () => {
      const hash = window.location.hash.slice(1);
      setActiveTab(isPropertyTab(hash) ? hash : "overview");
    };
    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);
    return () => window.removeEventListener("hashchange", syncTabFromHash);
  }, []);

  const handleTabChange = (value: string) => {
    if (!isPropertyTab(value)) return;
    setActiveTab(value);
    if (window.location.hash !== `#${value}`) {
      window.location.hash = value;
    }
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]:not(:disabled)'
      )
    );
    const currentIndex = tabs.indexOf(
      document.activeElement as HTMLButtonElement
    );
    if (currentIndex < 0 || tabs.length === 0) return;

    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (currentIndex + 1) % tabs.length
            : (currentIndex - 1 + tabs.length) % tabs.length;
    tabs[nextIndex].focus();
    tabs[nextIndex].click();
  };

  // Refresh units data after unit operations
  const refreshUnits = async () => {
    try {
      setUnitsLoading(true);
      const unitsData = await unitService.getUnits(propertyId);
      setUnits(unitsData);

      // Update property's totalUnits to keep it in sync
      if (property) {
        setProperty((prev: any) =>
          prev ? { ...prev, totalUnits: unitsData.length } : null
        );
      }
    } catch (err: any) {
      console.error("Failed to refresh units", err);
      toast.error(err.message || t("properties.details.units.refreshError"));
    } finally {
      setUnitsLoading(false);
    }
  };

  // Handler for editing property
  const handleEditProperty = () => {
    router.push(`/dashboard/properties/${propertyId}/edit`);
  };

  const handleDeleteProperty = async () => {
    try {
      setIsDeleting(true);
      await propertyService.deleteProperty(propertyId);
      toast.success("Property deleted successfully");
      router.push("/dashboard/properties");
    } catch (err: any) {
      toast.error(err.message || "Failed to delete property");
    } finally {
      setIsDeleting(false);
      setShowDeleteDialog(false);
    }
  };

  // Check if user can edit/delete this property - Single company architecture
  const canModifyProperty = () => {
    if (!session?.user || !property) return false;
    const accessProfile = createAccessProfile((session.user as any).role);
    return accessProfile.isCompanyStaff;
  };

  // Show loading skeleton while fetching data
  if (loading) {
    return <DetailPageSkeleton showImage showTabs />;
  }

  if (error) {
    return (
      <div className="space-y-6 animate-fade-in-up">
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <h3 className="text-lg font-semibold mb-2">
              {t("properties.details.error.title")}
            </h3>
            <p className="text-muted-foreground text-center mb-6">{error}</p>
            <div className="flex gap-3">
              <Button
                size="sm"
                onClick={() => window.location.reload()}
                variant="outline"
              >
                {t("properties.details.actions.retry")}
              </Button>
              <Button
                size="sm"
                onClick={() => router.push("/dashboard/properties")}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                {t("properties.details.actions.backToList")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!property) {
    return (
      <div className="space-y-6 animate-fade-in-up">
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <h3 className="text-lg font-semibold mb-2">
              {t("properties.details.notFound.title")}
            </h3>
            <p className="text-muted-foreground text-center mb-6">
              {t("properties.details.notFound.description")}
            </p>
            <Button
              size="sm"
              onClick={() => router.push("/dashboard/properties")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              {t("properties.details.actions.backToList")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const canModify = canModifyProperty();
  const unitStats = getUnitStats(units);
  const occupancyRate =
    unitStats.total > 0
      ? Math.round((unitStats.occupied / unitStats.total) * 100)
      : 0;
  const notAvailable = t("properties.details.common.notAvailable");

  const totalBedrooms = getTotalBedrooms(units);
  const totalBathrooms = getTotalBathrooms(units);
  const totalSqFt = getTotalSquareFootage(units);
  const rentRange = getRentRange(units);
  const avgPsf = getAveragePricePerSqFt(units);

  const addressLine = [
    property?.address?.street,
    property?.address?.city,
    property?.address?.state,
    property?.address?.zipCode,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Slim header — identity + actions (stats live inside the tabs) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            size="icon"
            variant="ghost"
            onClick={() => router.push("/dashboard/properties")}
            aria-label={t("properties.details.actions.backToList")}
            className="shrink-0 text-muted-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight">
                {property?.name || t("properties.details.unknownProperty")}
              </h1>
              {property?.status && (
                <StatusBadge status={property.status} size="md" />
              )}
              {property?.type && (
                <Badge variant="secondary" className="capitalize">
                  {t(`properties.type.${property.type}`, {
                    defaultValue: formatVocabularyLabel(property.type),
                  })}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
              {addressLine && (
                <span className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{addressLine}</span>
                </span>
              )}
              <span className="font-mono text-xs">#{propertyId.slice(-8)}</span>
            </div>
          </div>
        </div>

        {canModify && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleEditProperty}
              className="flex items-center"
            >
              <Edit className="h-4 w-4" />
              <span>{t("properties.details.actions.editProperty")}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowDeleteDialog(true)}
              className="flex items-center text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 hover:border-red-300"
            >
              <Trash2 className="h-4 w-4" />
              <span>{t("properties.details.actions.deleteProperty")}</span>
            </Button>
          </div>
        )}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-6">
        <div className="overflow-x-auto pb-1">
          <TabsList
            role="tablist"
            aria-label={t("properties.details.tabs.overview")}
            onKeyDown={handleTabKeyDown}
            className="grid h-auto w-full min-w-[30rem] grid-cols-4"
          >
            <TabsTrigger
              value="overview"
              role="tab"
              aria-selected={activeTab === "overview"}
              tabIndex={activeTab === "overview" ? 0 : -1}
              className="flex items-center gap-2"
            >
              <Building2 className="h-4 w-4" />
              {t("properties.details.tabs.overview")}
            </TabsTrigger>
            <TabsTrigger
              value="units"
              role="tab"
              aria-selected={activeTab === "units"}
              tabIndex={activeTab === "units" ? 0 : -1}
              className="flex items-center gap-2"
            >
              <LayoutGrid className="h-4 w-4" />
              {t("properties.details.tabs.units")}
            </TabsTrigger>
            <TabsTrigger
              value="photos"
              role="tab"
              aria-selected={activeTab === "photos"}
              tabIndex={activeTab === "photos" ? 0 : -1}
              className="flex items-center gap-2"
            >
              <ImageIcon className="h-4 w-4" />
              {t("properties.details.tabs.images")}
            </TabsTrigger>
            <TabsTrigger
              value="amenities"
              role="tab"
              aria-selected={activeTab === "amenities"}
              tabIndex={activeTab === "amenities" ? 0 : -1}
              className="flex items-center gap-2"
            >
              <Star className="h-4 w-4" />
              {t("properties.details.tabs.amenities")}
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Overview */}
        <TabsContent value="overview" className="space-y-6">
          {/* Occupancy */}
          {property?.isMultiUnit && units.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  {t("properties.details.overview.occupancy.title")}
                </CardTitle>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleTabChange("units")}
                  >
                    <Eye className="h-4 w-4 mr-2" />
                    {t("properties.details.overview.actions.viewAllUnits")}
                  </Button>
                  {canModify && (
                    <Button size="sm" onClick={() => setShowAddUnitDialog(true)}>
                      <Plus className="h-4 w-4 mr-2" />
                      {t("properties.details.overview.actions.addUnit")}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Occupancy rate */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.overview.occupancy.rateLabel")}
                    </span>
                    <span className="text-2xl font-bold tracking-tight">
                      {occupancyRate}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${occupancyRate}%` }}
                    />
                  </div>
                </div>

                {/* Breakdown */}
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {[
                    {
                      value: unitStats.available,
                      label: t("properties.status.available"),
                      dot: "bg-success",
                    },
                    {
                      value: unitStats.occupied,
                      label: t("properties.status.occupied"),
                      dot: "bg-warning",
                    },
                    {
                      value: unitStats.maintenance,
                      label: t("properties.status.maintenance"),
                      dot: "bg-info",
                    },
                    {
                      value: unitStats.total,
                      label: t("properties.details.specs.fields.totalUnits"),
                      dot: "bg-muted-foreground",
                    },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-lg bg-muted/40 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none"
                    >
                      <div className="text-2xl font-bold tracking-tight">
                        {stat.value}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <span
                          className={cn("h-2 w-2 rounded-full", stat.dot)}
                        />
                        <span className="capitalize">{stat.label}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Details */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  {t("properties.details.specs.title")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.specs.fields.type")}
                    </label>
                    <p className="text-sm capitalize">
                      {property?.type
                        ? t(`properties.type.${property.type}`, {
                            defaultValue: formatVocabularyLabel(property.type),
                          })
                        : notAvailable}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.specs.fields.status")}
                    </label>
                    <div className="flex items-center gap-2">
                      {property?.status ? (
                        <StatusBadge status={property.status} size="sm" />
                      ) : (
                        <p className="text-sm">{notAvailable}</p>
                      )}
                      {canModify && (
                        <PropertyStatusManager
                          currentStatus={property?.status}
                          unitStatuses={units.map((unit) => unit?.status)}
                          onViewUnits={() => handleTabChange("units")}
                        />
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.specs.fields.totalUnits")}
                    </label>
                    <p className="text-sm">{units.length || 1}</p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.overview.bedrooms")}
                    </label>
                    <p className="text-sm">
                      {totalBedrooms > 0
                        ? formatNumber(totalBedrooms)
                        : notAvailable}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.overview.bathrooms")}
                    </label>
                    <p className="text-sm">
                      {totalBathrooms > 0
                        ? formatNumber(totalBathrooms)
                        : notAvailable}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.overview.totalSquareFootage")}
                    </label>
                    <p className="text-sm">
                      {totalSqFt > 0
                        ? `${formatNumber(totalSqFt)} ${t("properties.labels.squareFeetUnit")}`
                        : notAvailable}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.specs.fields.yearBuilt")}
                    </label>
                    <p className="text-sm">{property?.yearBuilt || notAvailable}</p>
                  </div>
                  {property?.description && (
                    <div className="col-span-2">
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("properties.details.specs.fields.description")}
                      </label>
                      <p className="text-sm">{property.description}</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Location */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MapPin className="h-5 w-5" />
                  {t("properties.details.location.title")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.location.street")}
                    </label>
                    <p className="text-sm">
                      {property?.address?.street || notAvailable}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("properties.details.location.city")}
                      </label>
                      <p className="text-sm">
                        {property?.address?.city || notAvailable}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("properties.details.location.state")}
                      </label>
                      <p className="text-sm">
                        {property?.address?.state || notAvailable}
                      </p>
                    </div>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("properties.details.location.postalCode")}
                    </label>
                    <p className="text-sm">
                      {property?.address?.zipCode || notAvailable}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Financial */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <DollarSign className="h-5 w-5" />
                {t("properties.details.financial.title")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-lg bg-muted/40 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                  <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("properties.details.financial.monthlyRent.label")}
                  </label>
                  <p className="mt-1 text-lg font-bold tracking-tight">
                    {rentRange || notAvailable}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("properties.details.financial.monthlyRent.helper")}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                  <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("properties.details.financial.securityDeposit.label")}
                  </label>
                  <p className="mt-1 text-lg font-bold tracking-tight">
                    {getSecurityDepositRange(units) || notAvailable}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("properties.details.financial.securityDeposit.helper")}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                  <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("properties.details.financial.pricePerSquareFoot.label", {
                      values: {
                        unit: t("properties.labels.squareFeetUnit"),
                      },
                    })}
                  </label>
                  <p className="mt-1 text-lg font-bold tracking-tight">
                    {avgPsf || notAvailable}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "properties.details.financial.pricePerSquareFoot.helper"
                    )}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Features */}
          {property?.features?.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Star className="h-5 w-5" />
                  {t("properties.details.features.title")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {property.features.map((feature: string, index: number) => (
                    <Badge key={index} variant="secondary">
                      {feature}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Units */}
        <TabsContent value="units" className="space-y-6">
          <EnhancedUnitDisplay
            units={units}
            propertyId={propertyId}
            onAddUnit={() => setShowAddUnitDialog(true)}
            onUnitsChange={refreshUnits}
            isLoading={unitsLoading}
          />
        </TabsContent>

        {/* Photos */}
        <TabsContent value="photos" className="space-y-6">
          <PropertyImageGallery
            images={property?.images || []}
            propertyName={
              property?.name || t("properties.details.unknownProperty")
            }
            canEdit={canModify}
            onImagesUpdate={(newImages) => {
              setProperty((prev: any) =>
                prev ? { ...prev, images: newImages } : null
              );
            }}
            propertyId={propertyId}
          />
        </TabsContent>

        {/* Amenities */}
        <TabsContent value="amenities" className="space-y-6">
          <PropertyAmenities
            amenities={property.amenities}
            canEdit={canModify}
            onAmenitiesUpdate={(newAmenities) => {
              setProperty((prev: any) =>
                prev ? { ...prev, amenities: newAmenities } : null
              );
            }}
            propertyId={propertyId}
          />
        </TabsContent>
      </Tabs>

      {/* Delete confirmation */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Property</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &quot;{property?.name}&quot;? This
              action cannot be undone. All associated data including leases,
              payments, and maintenance requests will be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteProperty}
              disabled={isDeleting}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {isDeleting ? "Deleting..." : "Delete Property"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AddUnitDialog
        open={showAddUnitDialog}
        onOpenChange={setShowAddUnitDialog}
        propertyId={propertyId}
        onUnitAdded={refreshUnits}
      />
    </div>
  );
}
