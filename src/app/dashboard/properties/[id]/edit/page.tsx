"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ArrowLeft, AlertCircle } from "lucide-react";
import {
  propertyService,
  type PropertyResponse,
} from "@/lib/services/property.service";
import {
  showSimpleError,
  showSimpleSuccess,
  handleApiError,
  getApiErrorMessage,
} from "@/lib/toast-notifications";
import {
  EnhancedPropertyForm,
  type PropertySubmissionData,
} from "@/components/properties/PropertyForm";

export default function EditPropertyPage() {
  const params = useParams();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [propertyData, setPropertyData] = useState<PropertyResponse | null>(
    null
  );

  const propertyId = params.id as string;

  useEffect(() => {
    const fetchProperty = async () => {
      try {
        setLoading(true);
        setLoadError(null);
        const data = await propertyService.getProperty(propertyId);
        setPropertyData(data);
      } catch (err) {
        const message = getApiErrorMessage(
          err,
          "Failed to fetch property details"
        );
        setLoadError(message);
        showSimpleError("Load Error", message);
      } finally {
        setLoading(false);
      }
    };

    if (propertyId) {
      fetchProperty();
    }
  }, [propertyId]);

  const handlePropertySubmit = async (data: PropertySubmissionData) => {
    setSaving(true);
    setError(null);
    try {
      await propertyService.updateProperty(propertyId, data);

      showSimpleSuccess("Property Updated", "Property updated successfully!");
      router.push(`/dashboard/properties/${propertyId}`);
    } catch (err) {
      const message = getApiErrorMessage(
        err,
        "Failed to update property. Please try again."
      );
      setError(message);
      handleApiError(err, "Update Failed", message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-72" />
          </div>
          <Skeleton className="h-9 w-36" />
        </div>
        {Array.from({ length: 2 }).map((_, cardIndex) => (
          <Card key={cardIndex}>
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-9 rounded-xl" />
                <div className="space-y-2">
                  <Skeleton className="h-5 w-44" />
                  <Skeleton className="h-4 w-64" />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <h3 className="text-lg font-semibold mb-2">
              Error Loading Property
            </h3>
            <p className="text-muted-foreground text-center mb-6">{loadError}</p>
            <Button onClick={() => router.push("/dashboard/properties")}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Properties
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            Edit Property
          </h1>
          <p className="text-sm text-muted-foreground">
            Update property information and integrated unit management
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push(`/dashboard/properties/${propertyId}`)}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Property
          </Button>
        </div>
      </div>

      {/* Error Alert */}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <EnhancedPropertyForm
        initialData={propertyData ?? undefined}
        onSubmit={handlePropertySubmit}
        isLoading={saving}
        mode="edit"
        propertyId={propertyId}
      />
    </div>
  );
}
