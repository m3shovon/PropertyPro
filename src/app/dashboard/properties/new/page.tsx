"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import {
  EnhancedPropertyForm,
  type PropertySubmissionData,
} from "@/components/properties/PropertyForm";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { propertyService } from "@/lib/services/property.service";
import { handleApiError, showSimpleSuccess } from "@/lib/toast-notifications";

export default function EnhancedNewPropertyPage() {
  const router = useRouter();
  const { t } = useLocalizationContext();
  const [isLoading, setIsLoading] = useState(false);

  const handlePropertySubmit = async (data: PropertySubmissionData) => {
    setIsLoading(true);
    try {
      const property = await propertyService.createProperty(data);

      showSimpleSuccess(
        t("properties.newProperty.success.title"),
        t("properties.newProperty.success.description", {
          values: { name: data.name },
        })
      );

      // Redirect to property details page
      router.push(`/dashboard/properties/${property._id}`);
    } catch (error) {
      console.error("Property creation error:", error);
      handleApiError(
        error,
        t("properties.newProperty.error.title"),
        t("properties.newProperty.error.fallbackMessage")
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("properties.newProperty.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t("properties.newProperty.subtitle")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 border rounded-lg">
          <Link href="/dashboard/properties">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-2" />
              {t("properties.newProperty.backToList")}
            </Button>
          </Link>
        </div>
      </div>
      <EnhancedPropertyForm
        onSubmit={handlePropertySubmit}
        isLoading={isLoading}
        mode="create"
      />
    </div>
  );
}
