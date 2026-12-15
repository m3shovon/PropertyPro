"use client";

import { z } from "zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Building2,
  Home,
  MapPin,
  Star,
  Plus,
  X,
  ImageIcon,
  Save,
  Loader2,
  LockKeyhole,
  Video,
} from "lucide-react";
import { PropertyType, PropertyStatus } from "@/types";
import { ImageUpload, type UploadedImage } from "@/components/ui/image-upload";
import { isPlayableVideoUrl } from "@/lib/listings/video";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { calculatePropertyStatusFromUnits } from "@/lib/leases/lifecycle-algorithms";
import { MANUALLY_ASSIGNABLE_UNIT_STATUSES } from "@/lib/properties/unit-input";
import { usePropertyConfig } from "@/hooks/usePropertyConfig";
import {
  AddressAutocomplete,
  type ResolvedAddress,
} from "@/components/properties/AddressAutocomplete";
import {
  formatVocabularyLabel,
  resolveTypeLabel,
} from "@/lib/properties/property-config";

// Enhanced form schema
const enhancedPropertySchema = (t: (key: string, options?: any) => string) =>
  z.object({
    // Basic Information
    name: z
      .string()
      .min(1, t("properties.form.validation.nameRequired"))
      .max(200),
    description: z.string().max(2000).optional(),
    // Offered property types are admin-configured (Property Configuration
    // settings); the API validates new values against the enabled list.
    type: z.string().min(1).max(30),

    // Address
    address: z.object({
      street: z
        .string()
        .min(1, t("properties.form.validation.streetRequired"))
        .max(200),
      city: z
        .string()
        .min(1, t("properties.form.validation.cityRequired"))
        .max(100),
      state: z
        .string()
        .min(1, t("properties.form.validation.stateRequired"))
        .max(50),
      zipCode: z
        .string()
        .min(1, t("properties.form.validation.zipRequired"))
        .max(20, t("properties.form.validation.zipTooLong")),
      country: z.string().optional().default("United States"),
      // Filled by the autocomplete/pin, never typed. Optional so an install
      // without a Maps key — or an address Google cannot place — still saves.
      coordinates: z
        .object({ lat: z.number(), lng: z.number() })
        .optional(),
      placeId: z.string().optional(),
      formattedAddress: z.string().optional(),
    }),

    // Property-level details removed - units are now required to be configured explicitly

    // Property Type Configuration (auto-calculated based on units)
    // isMultiUnit and totalUnits will be calculated automatically
    // Unit details are now managed through the inline unit management component
    yearBuilt: z
      .number()
      .min(1800, t("properties.form.validation.yearBuiltMin"))
      .max(
        new Date().getFullYear() + 5,
        t("properties.form.validation.yearBuiltMax")
      )
      .optional(),

    // Note: Property features have been consolidated into amenities

    // Property Amenities
    amenities: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          category: z.string(),
        })
      )
      .default([]),

    // Images, video tour and Attachments
    images: z.array(z.string()).default([]),
    // Empty means "no tour". Anything else has to be a link the public page's
    // player can actually open, so a typo is caught while the field still has
    // focus rather than shipping a Video Tour button that opens nothing.
    videoUrl: z
      .string()
      .trim()
      .max(500)
      .refine((value) => value === "" || isPlayableVideoUrl(value), {
        message: t("properties.form.video.invalid"),
      })
      .default(""),
    attachments: z
      .array(
        z.object({
          fileName: z.string(),
          fileUrl: z.string(),
          fileSize: z.number(),
          fileType: z.string(),
          // Round-trip audit metadata so an edit doesn't reset who/when
          // uploaded existing attachments (the API re-defaults missing values).
          uploadedAt: z.any().optional(),
          uploadedBy: z.any().optional(),
        })
      )
      .default([]),
  });

type EnhancedPropertyFormData = z.infer<
  ReturnType<typeof enhancedPropertySchema>
>;

// Extended initial data type to include units
interface ExtendedPropertyFormData extends Partial<EnhancedPropertyFormData> {
  status?: PropertyStatus;
  units?: Array<{
    _id?: string;
    id?: string;
    unitNumber?: string;
    // Offered unit types are admin-configured, so this stays a free string.
    unitType?: string;
    floor?: number;
    bedrooms?: number;
    bathrooms?: number;
    squareFootage?: number;
    rentAmount?: number;
    securityDeposit?: number;
    status?: PropertyStatus;
    images?: string[];
    videoUrl?: string;
  }>;
}

/**
 * A unit exactly as this form hands it to the API: images flattened to URLs,
 * and `_id` present only for units that already exist in the document.
 */
export interface PropertySubmissionUnit {
  _id?: string;
  unitNumber: string;
  unitType: string;
  floor?: number;
  bedrooms: number;
  bathrooms: number;
  squareFootage: number;
  rentAmount: number;
  securityDeposit: number;
  status: PropertyStatus;
  images: string[];
  videoUrl: string;
}

/**
 * The payload this form submits, for both create and edit. It is the single
 * source of truth for the property write shape — `propertyService.createProperty`
 * and `updateProperty` take it, so the form and the API client cannot drift.
 */
export type PropertySubmissionData = EnhancedPropertyFormData & {
  status: PropertyStatus;
  isMultiUnit: boolean;
  totalUnits: number;
  units: PropertySubmissionUnit[];
};

interface EnhancedPropertyFormProps {
  initialData?: ExtendedPropertyFormData;
  onSubmit: (data: PropertySubmissionData) => Promise<void>;
  isLoading?: boolean;
  mode?: "create" | "edit";
  propertyId?: string; // For edit mode to enable unit CRUD operations
}

// The amenity quick-pick list now comes from the admin-configured catalog
// (Settings → Property Configuration); defaults live in
// lib/properties/property-config.ts (DEFAULT_AMENITIES).

// Map amenity names to translation keys
const getAmenityTranslationKey = (amenityName: string): string => {
  const keyMap: Record<string, string> = {
    Parking: "parking",
    "In-Unit Laundry": "laundry",
    "Central AC": "airConditioning",
    "Central Heating": "heating",
    Internet: "wifi",
    Furnished: "furnished",
    "Hardwood Floors": "hardwoodFloors",
    Dishwasher: "dishwasher",
    "Balcony/Patio": "balcony",
    "Walk-in Closets": "walkInClosets",
    "Pets Allowed": "petFriendly",
    Pool: "pool",
    "Fitness Center": "fitnessCenter",
    Elevator: "elevator",
    Storage: "storage",
    Fireplace: "fireplace",
  };

  return keyMap[amenityName] || amenityName.toLowerCase().replace(/\s+/g, "");
};

// Function to map amenity names to appropriate categories
const getAmenityCategory = (amenityName: string): string => {
  const name = amenityName.toLowerCase();

  // Kitchen amenities
  if (
    name.includes("dishwasher") ||
    name.includes("kitchen") ||
    name.includes("granite") ||
    name.includes("stainless") ||
    name.includes("microwave") ||
    name.includes("refrigerator")
  ) {
    return "Kitchen";
  }

  // Bathroom amenities
  if (
    name.includes("bathroom") ||
    name.includes("jacuzzi") ||
    name.includes("tub")
  ) {
    return "Bathroom";
  }

  // Living amenities
  if (
    name.includes("hardwood") ||
    name.includes("fireplace") ||
    name.includes("furnished") ||
    name.includes("living") ||
    name.includes("carpet")
  ) {
    return "Living";
  }

  // Bedroom amenities
  if (
    name.includes("walk-in") ||
    name.includes("closet") ||
    name.includes("bedroom")
  ) {
    return "Bedroom";
  }

  // Outdoor amenities
  if (
    name.includes("balcony") ||
    name.includes("patio") ||
    name.includes("garden") ||
    name.includes("pool") ||
    name.includes("outdoor") ||
    name.includes("deck")
  ) {
    return "Outdoor";
  }

  // Parking amenities
  if (
    name.includes("parking") ||
    name.includes("garage") ||
    name.includes("carport")
  ) {
    return "Parking";
  }

  // Security amenities
  if (
    name.includes("security") ||
    name.includes("doorman") ||
    name.includes("concierge") ||
    name.includes("alarm") ||
    name.includes("camera")
  ) {
    return "Security";
  }

  // Utilities amenities
  if (
    name.includes("internet") ||
    name.includes("wifi") ||
    name.includes("cable") ||
    name.includes("utilities") ||
    name.includes("electric")
  ) {
    return "Utilities";
  }

  // Recreation amenities
  if (
    name.includes("fitness") ||
    name.includes("gym") ||
    name.includes("tennis") ||
    name.includes("basketball") ||
    name.includes("playground") ||
    name.includes("clubhouse")
  ) {
    return "Recreation";
  }

  // Laundry amenities
  if (
    name.includes("laundry") ||
    name.includes("washer") ||
    name.includes("dryer")
  ) {
    return "Laundry";
  }

  // Climate amenities
  if (
    name.includes("ac") ||
    name.includes("air") ||
    name.includes("heating") ||
    name.includes("hvac") ||
    name.includes("central")
  ) {
    return "Climate";
  }

  // Default to Other
  return "Other";
};

export function EnhancedPropertyForm({
  initialData,
  onSubmit,
  isLoading = false,
  mode = "create",
  propertyId,
}: EnhancedPropertyFormProps) {
  // Alert dialog state
  const [showAlert, setShowAlert] = useState(false);
  /** Unit number whose video link failed the save-time check, or null. */
  const [videoAlertUnit, setVideoAlertUnit] = useState<string | null>(null);

  // Manage amenities state (features are now consolidated into amenities)
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>(() => {
    const amenities =
      initialData?.amenities?.map((a) =>
        typeof a === "string" ? a : a.name
      ) || [];
    return amenities;
  });
  const [customAmenity, setCustomAmenity] = useState("");

  // Image upload state
  const [propertyImages, setPropertyImages] = useState<UploadedImage[]>(() => {
    return (initialData?.images || []).map((url, index) => ({
      url,
      publicId: `existing-${index}`,
    }));
  });

  // Units state for both create and edit mode. unitType is a free string —
  // offered types are admin-configured (Property Configuration settings).
  const [units, setUnits] = useState<
    Array<{
      id: string;
      unitNumber: string;
      unitType: string;
      floor?: number;
      bedrooms: number;
      bathrooms: number;
      squareFootage: number;
      rentAmount: number;
      securityDeposit: number;
      status: PropertyStatus;
      images: UploadedImage[];
      videoUrl: string;
    }>
  >(() => {
    // Initialize with units from initialData if in edit mode
    if (mode === "edit" && initialData?.units) {
      const mappedUnits = initialData.units.map((unit: any, index: number) => ({
        id: unit._id || unit.id || `unit-${index}`,
        unitNumber: unit.unitNumber || `Unit ${index + 1}`,
        unitType: unit.unitType || "apartment",
        floor: unit.floor,
        bedrooms: unit.bedrooms || 1,
        bathrooms: unit.bathrooms || 1,
        squareFootage: unit.squareFootage || 500,
        rentAmount: unit.rentAmount || 1000,
        securityDeposit: unit.securityDeposit || 1000,
        status: unit.status || PropertyStatus.AVAILABLE,
        images: (unit.images || []).map((url: string, imgIndex: number) => ({
          url,
          publicId: `existing-unit-${index}-${imgIndex}`,
        })),
        videoUrl: unit.videoUrl || "",
      }));
      return mappedUnits;
    }
    // In create mode, initialize with one default unit
    return [
      {
        id: `unit-${Date.now()}`,
        unitNumber: "Unit 1",
        unitType: "apartment" as const,
        floor: 1,
        bedrooms: 1,
        bathrooms: 1,
        squareFootage: 500,
        rentAmount: 1000,
        securityDeposit: 1000,
        status: PropertyStatus.AVAILABLE,
        images: [],
        videoUrl: "",
      },
    ];
  });

  const { t } = useLocalizationContext();

  // Admin-configured vocabulary: offered property/unit types, amenity
  // quick-pick catalog, and new-unit defaults (built-in fallback until loaded).
  const { config: propertyConfig, loaded: propertyConfigLoaded } =
    usePropertyConfig();

  // Offered types plus (in edit mode) the property's stored type, so a
  // since-disabled legacy type still renders without forcing a change.
  const propertyTypeOptions = useMemo(() => {
    const options = [...propertyConfig.propertyTypes];
    const current = initialData?.type;
    if (current && !options.some((option) => option.value === current)) {
      options.push({
        value: current,
        label: formatVocabularyLabel(current),
        builtIn: false,
        enabled: true,
      });
    }
    return options;
  }, [propertyConfig.propertyTypes, initialData?.type]);

  // Category for an amenity name: configured catalog first, keyword fallback.
  const amenityCategoryFor = (name: string): string =>
    propertyConfig.amenities.find(
      (amenity) => amenity.name.toLowerCase() === name.toLowerCase()
    )?.category ?? getAmenityCategory(name);

  const form = useForm({
    resolver: zodResolver(enhancedPropertySchema(t)),
    mode: "onChange", // Enable real-time validation
    defaultValues: {
      name: initialData?.name || "",
      description: initialData?.description || "",
      type: initialData?.type || PropertyType.APARTMENT,
      address: {
        street: initialData?.address?.street || "",
        city: initialData?.address?.city || "",
        state: initialData?.address?.state || "",
        zipCode: initialData?.address?.zipCode || "",
        country: initialData?.address?.country || "United States",
        coordinates: initialData?.address?.coordinates,
        placeId: initialData?.address?.placeId,
        formattedAddress: initialData?.address?.formattedAddress,
      },
      yearBuilt: initialData?.yearBuilt,
      amenities: initialData?.amenities || [],
      images: initialData?.images || [],
      videoUrl: initialData?.videoUrl || "",
      attachments: initialData?.attachments || [],
    },
  });

  const { watch, setValue } = form;
  const watchedValues = watch();

  // Apply configured defaults once on pristine create-mode forms. The config
  // loads asynchronously, so the initial state uses the built-in constants;
  // this swaps them only while nothing has been edited (deep value check —
  // the inline unit editors mutate in place, so references can't be trusted).
  const appliedConfigDefaultsRef = useRef(false);
  useEffect(() => {
    if (
      !propertyConfigLoaded ||
      mode !== "create" ||
      appliedConfigDefaultsRef.current
    ) {
      return;
    }
    appliedConfigDefaultsRef.current = true;

    const defaults = propertyConfig.unitDefaults;
    setUnits((current) => {
      if (current.length !== 1) return current;
      const unit = current[0];
      const pristine =
        unit.unitNumber === "Unit 1" &&
        unit.unitType === "apartment" &&
        unit.bedrooms === 1 &&
        unit.bathrooms === 1 &&
        unit.squareFootage === 500 &&
        unit.rentAmount === 1000 &&
        unit.securityDeposit === 1000 &&
        unit.images.length === 0;
      if (!pristine) return current;
      return [
        {
          ...unit,
          unitType: defaults.unitType,
          bedrooms: defaults.bedrooms,
          bathrooms: defaults.bathrooms,
          squareFootage: defaults.squareFootage,
          rentAmount: defaults.rentAmount,
          securityDeposit: defaults.securityDeposit,
        },
      ];
    });

    if (form.getValues("address.country") === "United States") {
      setValue("address.country", propertyConfig.defaultCountry);
    }
    const currentType = form.getValues("type");
    if (
      !propertyConfig.propertyTypes.some(
        (option) => option.value === currentType
      )
    ) {
      const firstEnabled = propertyConfig.propertyTypes[0];
      if (firstEnabled) setValue("type", firstEnabled.value);
    }
  }, [propertyConfigLoaded, propertyConfig, mode, form, setValue]);

  // Note: Unit management is now handled separately

  // Handle amenity selection
  const handleAmenityToggle = (item: string) => {
    const newItems = selectedAmenities.includes(item)
      ? selectedAmenities.filter((i) => i !== item)
      : [...selectedAmenities, item];

    setSelectedAmenities(newItems);

    // Update amenities in the form
    const amenityObjects = newItems.map((name) => ({
      name,
      category: amenityCategoryFor(name),
    }));
    setValue("amenities", amenityObjects);
  };

  const handleAddCustomAmenity = () => {
    if (
      customAmenity.trim() &&
      !selectedAmenities.includes(customAmenity.trim())
    ) {
      const newItems = [...selectedAmenities, customAmenity.trim()];
      setSelectedAmenities(newItems);

      const amenityObjects = newItems.map((name) => ({
        name,
        category: amenityCategoryFor(name),
      }));
      setValue("amenities", amenityObjects);
      setCustomAmenity("");
    }
  };

  const handleRemoveAmenity = (item: string) => {
    const newItems = selectedAmenities.filter((i) => i !== item);
    setSelectedAmenities(newItems);

    const amenityObjects = newItems.map((name) => ({
      name,
      category: amenityCategoryFor(name),
    }));
    setValue("amenities", amenityObjects);
  };

  // Image upload handlers
  const handleImagesUploaded = (newImages: UploadedImage[]) => {
    const updatedImages = [...propertyImages, ...newImages];
    setPropertyImages(updatedImages);
    setValue(
      "images",
      updatedImages.map((img) => img.url)
    );
  };

  // DISABLED: Delete functionality temporarily disabled
  const handleImageRemove = (imageToRemove: UploadedImage) => {
    const updatedImages = propertyImages.filter(
      (img) => img.publicId !== imageToRemove.publicId
    );
    setPropertyImages(updatedImages);
    setValue(
      "images",
      updatedImages.map((img) => img.url)
    );
  };

  const handleFormSubmit = async (data: EnhancedPropertyFormData) => {
    try {
      // Check if there are any units configured
      if (units.length === 0) {
        // Show a user-friendly error message using AlertDialog
        setShowAlert(true);
        return; // Don't proceed with submission
      }

      // Automatically determine if this is a multi-unit property based on units
      const isMultiUnit = units.length > 1;
      const totalUnits = Math.max(units.length, 1);

      // Transform units data for API submission. Existing units carry their
      // DB subdocument _id so lease/invoice unit references survive the edit;
      // new units (local placeholder ids) omit it and get one from the server.
      // A unit whose video link the player cannot open would be rejected by
      // the API as one opaque validation failure; catching it here points at
      // the unit that has the problem instead.
      const badVideoUnit = units.find(
        (unit) =>
          unit.videoUrl.trim() !== "" && !isPlayableVideoUrl(unit.videoUrl)
      );
      if (badVideoUnit) {
        setVideoAlertUnit(badVideoUnit.unitNumber);
        return;
      }

      const apiUnits = units.map(({ id, images, ...unit }) => ({
        ...unit,
        ...(/^[0-9a-fA-F]{24}$/.test(id) ? { _id: id } : {}),
        images: images.map((img) => img.url), // Convert UploadedImage[] to string[]
        videoUrl: unit.videoUrl.trim(),
      }));

      // Include units data and auto-calculated multi-unit status
      // For unified architecture, always include units array
      const submissionData: PropertySubmissionData = {
        ...data,
        // Property status is a unit roll-up. Occupied units themselves are
        // controlled by lease activation/termination, not by this form.
        status: calculatePropertyStatusFromUnits(
          apiUnits.map((unit) => unit.status),
          initialData?.status || PropertyStatus.AVAILABLE
        ),
        isMultiUnit,
        totalUnits,
        units: apiUnits, // Always include units array for unified architecture
      };

      await onSubmit(submissionData);
    } catch (error) {
      throw error; // Re-throw to show user the error
    }
  };

  return (
    <form onSubmit={form.handleSubmit(handleFormSubmit)} className="space-y-6">
      {/* General Information - Modern Design */}
      <Card className="border-0 shadow-lg bg-gradient-to-br from-white to-gray-50/50 dark:from-gray-900 dark:to-gray-800/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-3 text-xl font-semibold">
            <div className="p-2 rounded-xl bg-purple-100 dark:bg-purple-900/30">
              <Building2 className="h-5 w-5 text-purple-600 dark:text-purple-400" />
            </div>
            {t("properties.form.general.title")}
          </CardTitle>
          <CardDescription className="text-base text-gray-600 dark:text-gray-300">
            {t("properties.form.general.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="name">
                {t("properties.form.fields.name.label")}
              </Label>
              <Input
                id="name"
                placeholder={t("properties.form.fields.name.placeholder")}
                {...form.register("name")}
              />
              {form.formState.errors.name && (
                <p className="text-sm text-red-600">
                  {form.formState.errors.name.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="type">
                {t("properties.form.fields.type.label")}
              </Label>
              <Select
                value={watchedValues.type}
                onValueChange={(value) => setValue("type", value)}
              >
                <SelectTrigger>
                  <SelectValue
                    placeholder={t("properties.form.fields.type.placeholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  {propertyTypeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {resolveTypeLabel(
                        propertyTypeOptions,
                        option.value,
                        t,
                        "properties.type."
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{t("properties.form.fields.status.label")}</Label>
              <div className="flex min-h-10 items-center gap-3 rounded-md border bg-muted/40 px-3 py-2">
                <LockKeyhole className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">
                    {t("properties.statusManager.automatic.badge")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("properties.form.fields.status.automaticDescription")}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="yearBuilt">
                {t("properties.form.fields.yearBuilt.label")}
              </Label>
              <Input
                className="w-full"
                id="yearBuilt"
                type="number"
                min="1800"
                max={new Date().getFullYear() + 5}
                placeholder={t("properties.form.fields.yearBuilt.placeholder")}
                {...form.register("yearBuilt", {
                  // No `valueAsNumber` here: it takes precedence over
                  // `setValueAs` and turns an empty field into NaN, which the
                  // optional number schema rejects — blocking every create
                  // where the year is left blank.
                  setValueAs: (value) =>
                    value === "" || value === undefined
                      ? undefined
                      : Number(value),
                })}
              />
              {form.formState.errors.yearBuilt && (
                <p className="text-sm text-red-600">
                  {form.formState.errors.yearBuilt.message}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">
              {t("properties.form.fields.description.label")}
            </Label>
            <Textarea
              id="description"
              placeholder={t("properties.form.fields.description.placeholder")}
              rows={3}
              {...form.register("description")}
            />
          </div>

          {/* Address */}
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4" />
              <Label className="text-base font-medium">
                {t("properties.form.address.title")}
              </Label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Fills every field below and resolves the coordinates the
                  public map pages need. Renders nothing without a Maps key. */}
              <AddressAutocomplete
                value={form.watch("address.coordinates")}
                label={t("properties.form.fields.addressSearch.label")}
                placeholder={t(
                  "properties.form.fields.addressSearch.placeholder",
                )}
                hint={t("properties.form.fields.addressSearch.hint")}
                onAddressSelect={(resolved: ResolvedAddress) => {
                  // shouldDirty so the save button enables on an edit form
                  // where picking an address is the only change.
                  const apply = { shouldDirty: true, shouldValidate: true };
                  setValue("address.street", resolved.street, apply);
                  setValue("address.city", resolved.city, apply);
                  setValue("address.state", resolved.state, apply);
                  setValue("address.zipCode", resolved.zipCode, apply);
                  if (resolved.country) {
                    setValue("address.country", resolved.country, apply);
                  }
                  setValue("address.coordinates", resolved.coordinates, apply);
                  setValue("address.placeId", resolved.placeId, apply);
                  setValue(
                    "address.formattedAddress",
                    resolved.formattedAddress,
                    apply,
                  );
                }}
                onCoordinatesChange={(coordinates) => {
                  // A pin drag corrects the position only — the owner's typed
                  // address stays exactly as it is.
                  setValue("address.coordinates", coordinates, {
                    shouldDirty: true,
                  });
                }}
              />

              <div className="md:col-span-2 space-y-2">
                <Label htmlFor="street">
                  {t("properties.form.fields.street.label")}
                </Label>
                <Input
                  id="street"
                  placeholder={t("properties.form.fields.street.placeholder")}
                  {...form.register("address.street")}
                />
                {form.formState.errors.address?.street && (
                  <p className="text-sm text-red-600">
                    {form.formState.errors.address.street.message}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="city">
                  {t("properties.form.fields.city.label")}
                </Label>
                <Input
                  id="city"
                  placeholder={t("properties.form.fields.city.placeholder")}
                  {...form.register("address.city")}
                />
                {form.formState.errors.address?.city && (
                  <p className="text-sm text-red-600">
                    {form.formState.errors.address.city.message}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="state">
                  {t("properties.form.fields.state.label")}
                </Label>
                <Input
                  id="state"
                  placeholder={t("properties.form.fields.state.placeholder")}
                  {...form.register("address.state")}
                />
                {form.formState.errors.address?.state && (
                  <p className="text-sm text-red-600">
                    {form.formState.errors.address.state.message}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="zipCode">
                  {t("properties.form.fields.zipCode.label")}
                </Label>
                <Input
                  id="zipCode"
                  placeholder={t("properties.form.fields.zipCode.placeholder")}
                  {...form.register("address.zipCode")}
                />
                {form.formState.errors.address?.zipCode && (
                  <p className="text-sm text-red-600">
                    {form.formState.errors.address.zipCode.message}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="country">
                  {t("properties.form.fields.country.label")}
                </Label>
                <Input id="country" {...form.register("address.country")} />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Property Units - Unified Design */}
      <Card className="border-0 shadow-lg bg-gradient-to-br from-white to-gray-50/50 dark:from-gray-900 dark:to-gray-800/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-3 text-xl font-semibold">
            <div className="p-2 rounded-xl bg-blue-100 dark:bg-blue-900/30">
              <Home className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            </div>
            {t("properties.form.units.title")}
          </CardTitle>
          <CardDescription className="text-base text-gray-600 dark:text-gray-300">
            {t("properties.form.units.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Smart Unit Management Info */}
          <div className="text-sm text-gray-600 bg-blue-50 dark:bg-blue-950/20 rounded-lg p-3 border border-blue-200 dark:border-blue-800">
            <p className="font-medium text-blue-800 dark:text-blue-300 mb-1">
              Smart Unit Management
            </p>
            <p>
              Your property will automatically be configured as single or
              multi-unit based on the number of units you add. Start with one
              unit and add more using the &quot;Add New Unit&quot; button.
            </p>
          </div>
          {units.map((unit, index) => (
            <Card key={unit.id} className="p-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">
                    {t("properties.form.units.unitTitle", {
                      values: { index: index + 1 },
                    })}
                  </h3>
                  {units.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setUnits(units.filter((_, i) => i !== index));
                      }}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>
                      {t("properties.form.units.fields.unitNumber")}
                    </Label>
                    <Input
                      value={unit.unitNumber}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].unitNumber = e.target.value;
                        setUnits(newUnits);
                      }}
                      placeholder="Unit 101"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t("properties.form.units.fields.unitType")}</Label>
                    <Select
                      value={unit.unitType}
                      onValueChange={(value: any) => {
                        const newUnits = [...units];
                        newUnits[index].unitType = value;
                        setUnits(newUnits);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {/* Offered types plus this unit's stored type, so a
                            since-disabled type never forces a change */}
                        {(propertyConfig.unitTypes.some(
                          (option) => option.value === unit.unitType
                        )
                          ? propertyConfig.unitTypes
                          : [
                              ...propertyConfig.unitTypes,
                              {
                                value: unit.unitType,
                                label: formatVocabularyLabel(unit.unitType),
                                builtIn: false,
                                enabled: true,
                              },
                            ]
                        ).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {resolveTypeLabel(
                              propertyConfig.unitTypes,
                              option.value,
                              t,
                              "properties.unitType."
                            )}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{t("properties.form.units.fields.floor")}</Label>
                    <Input
                      type="number"
                      value={unit.floor || ""}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].floor =
                          parseInt(e.target.value) || undefined;
                        setUnits(newUnits);
                      }}
                      placeholder={t(
                        "properties.form.units.placeholders.floor"
                      )}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t("properties.form.units.fields.bedrooms")}</Label>
                    <Input
                      type="number"
                      value={unit.bedrooms}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].bedrooms =
                          parseInt(e.target.value) || 0;
                        setUnits(newUnits);
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t("properties.form.units.fields.bathrooms")}</Label>
                    <Input
                      type="number"
                      value={unit.bathrooms}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].bathrooms =
                          parseInt(e.target.value) || 0;
                        setUnits(newUnits);
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>
                      {t("properties.form.units.fields.squareFootage")}
                    </Label>
                    <Input
                      type="number"
                      value={unit.squareFootage}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].squareFootage =
                          parseInt(e.target.value) || 0;
                        setUnits(newUnits);
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>
                      {t("properties.form.units.fields.rentAmount")}
                    </Label>
                    <Input
                      type="number"
                      value={unit.rentAmount}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].rentAmount =
                          parseInt(e.target.value) || 0;
                        setUnits(newUnits);
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>
                      {t("properties.form.units.fields.securityDeposit")}
                    </Label>
                    <Input
                      type="number"
                      value={unit.securityDeposit}
                      onChange={(e) => {
                        const newUnits = [...units];
                        newUnits[index].securityDeposit =
                          parseInt(e.target.value) || 0;
                        setUnits(newUnits);
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t("properties.form.units.fields.status")}</Label>
                    {unit.status === PropertyStatus.OCCUPIED ? (
                      <div className="rounded-md border bg-muted/40 px-3 py-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <LockKeyhole className="h-4 w-4 text-muted-foreground" />
                          {t("properties.status.occupied")}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("properties.form.units.status.leaseManaged")}
                        </p>
                      </div>
                    ) : (
                      <Select
                        value={unit.status}
                        onValueChange={(value: PropertyStatus) => {
                          const newUnits = [...units];
                          newUnits[index].status = value;
                          setUnits(newUnits);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MANUALLY_ASSIGNABLE_UNIT_STATUSES.map((status) => (
                            <SelectItem key={status} value={status}>
                              {t(`properties.status.${status}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>

                {/* Unit Images */}
                <div className="space-y-2 pt-3 border-t">
                  <Label className="flex items-center gap-2 text-sm">
                    <ImageIcon className="h-4 w-4" />
                    {t("properties.form.units.fields.images")}
                  </Label>
                  <ImageUpload
                    onImagesUploaded={(newImages) => {
                      const newUnits = [...units];
                      newUnits[index].images = [
                        ...newUnits[index].images,
                        ...newImages,
                      ];
                      setUnits(newUnits);
                    }}
                    onImagesRemoved={(imagesToRemove) => {
                      const newUnits = [...units];
                      newUnits[index].images = newUnits[index].images.filter(
                        (img) =>
                          !imagesToRemove.some(
                            (remove) => remove.publicId === img.publicId
                          )
                      );
                      setUnits(newUnits);
                    }}
                    existingImages={unit.images}
                    maxFiles={15}
                    folder="PropertyPro/units"
                    quality="auto"
                    disabled={isLoading}
                    className="w-full"
                    compact
                    label={t("properties.form.units.uploadImages")}
                  />
                  {unit.images.length > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {unit.images.length}{" "}
                      {unit.images.length === 1 ? "image" : "images"} uploaded
                    </p>
                  )}
                </div>

                {/* Unit Video Tour — optional; a unit with none shows the
                    property's walkthrough on its public page. */}
                <div className="space-y-2 pt-3 border-t">
                  <Label
                    htmlFor={`unit-video-${unit.id}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Video className="h-4 w-4" />
                    {t("properties.form.units.fields.video")}
                  </Label>
                  <Input
                    id={`unit-video-${unit.id}`}
                    type="url"
                    inputMode="url"
                    placeholder={t("properties.form.video.placeholder")}
                    value={unit.videoUrl}
                    disabled={isLoading}
                    onChange={(event) => {
                      const newUnits = [...units];
                      newUnits[index] = {
                        ...newUnits[index],
                        videoUrl: event.target.value,
                      };
                      setUnits(newUnits);
                    }}
                  />
                  {/* Units validate on the server rather than through the form
                      resolver (they live in their own state), so the check has
                      to speak up here or a typo only surfaces on save. */}
                  {unit.videoUrl.trim() !== "" &&
                  !isPlayableVideoUrl(unit.videoUrl) ? (
                    <p className="text-sm text-red-600">
                      {t("properties.form.video.invalid")}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("properties.form.video.helper")}
                    </p>
                  )}
                </div>
              </div>
            </Card>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              // Pre-fill from the admin-configured new-unit defaults
              const defaults = propertyConfig.unitDefaults;
              const newUnit = {
                id: `unit-${Date.now()}`,
                unitNumber: `Unit ${units.length + 1}`,
                unitType: defaults.unitType,
                bedrooms: defaults.bedrooms,
                bathrooms: defaults.bathrooms,
                squareFootage: defaults.squareFootage,
                rentAmount: defaults.rentAmount,
                securityDeposit: defaults.securityDeposit,
                status: PropertyStatus.AVAILABLE,
                images: [] as UploadedImage[],
                videoUrl: "",
              };
              setUnits([...units, newUnit]);
            }}
            className="w-full"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Unit
          </Button>
        </CardContent>
      </Card>

      {/* Note: Unit information is now handled by IntegratedUnitManagement component above */}

      {/* Amenities & Features - Modern Bento Box Design */}
      <Card className="border-0 shadow-lg bg-linear-to-br from-white to-gray-50/50 dark:from-gray-900 dark:to-gray-800/50">
        <CardHeader className="pb-6">
          <CardTitle className="flex items-center gap-3 text-xl font-semibold">
            <div className="p-2 rounded-xl bg-blue-100 dark:bg-blue-900/30">
              <Star className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            </div>
            {t("properties.form.amenities.title")}
          </CardTitle>
          <CardDescription className="text-base text-gray-600 dark:text-gray-300">
            {t("properties.form.amenities.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-8">
          {/* Quick-pick amenities from the admin-configured catalog */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {propertyConfig.amenities.map(({ name: item }) => {
              const translationKey = getAmenityTranslationKey(item);
              const labelKey = `properties.amenities.items.${translationKey}`;
              return (
                <div
                  key={item}
                  className={`group relative p-4 rounded-xl border-2 cursor-pointer transition-all duration-200 hover:scale-[1.02] hover:shadow-md ${
                    selectedAmenities.includes(item)
                      ? "border-blue-500 bg-blue-50 text-blue-700 shadow-blue-100 dark:bg-blue-950/30 dark:border-blue-400 dark:text-blue-300"
                      : "border-gray-200 bg-white hover:border-blue-300 hover:bg-blue-50/50 dark:border-gray-700 dark:bg-gray-800/50 dark:hover:border-blue-600 dark:hover:bg-blue-950/20"
                  }`}
                  onClick={() => handleAmenityToggle(item)}
                >
                  <div className="flex items-center gap-3">
                    <Checkbox
                      checked={selectedAmenities.includes(item)}
                      onChange={() => {}} // Handled by parent click
                      className={`pointer-events-none transition-colors ${
                        selectedAmenities.includes(item)
                          ? "data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600"
                          : ""
                      }`}
                    />
                    <span className="flex-1 font-medium text-sm leading-tight">
                      {t(labelKey, { defaultValue: item })}
                    </span>
                  </div>
                  {/* Selection indicator */}
                  {selectedAmenities.includes(item) && (
                    <div className="absolute top-2 right-2 w-2 h-2 bg-blue-500 rounded-full"></div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Custom Amenity Input - Modern Design */}
          <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            <Label className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3 block">
              {t("properties.form.amenities.custom.label")}
            </Label>
            <div className="flex gap-3">
              <Input
                placeholder={t("properties.form.amenities.custom.placeholder")}
                value={customAmenity}
                onChange={(e) => setCustomAmenity(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomAmenity();
                  }
                }}
                className="flex-1 border-gray-300 focus:border-blue-500 focus:ring-blue-500 dark:border-gray-600 dark:focus:border-blue-400"
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleAddCustomAmenity}
                disabled={!customAmenity.trim()}
                className="px-4 border-blue-300 text-blue-600 hover:bg-blue-50 hover:border-blue-400 disabled:opacity-50 disabled:cursor-not-allowed dark:border-blue-600 dark:text-blue-400 dark:hover:bg-blue-950/20"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Selected Items Display - Enhanced */}
          {selectedAmenities.length > 0 && (
            <div className="bg-blue-50 dark:bg-blue-950/20 rounded-xl p-6 border border-blue-200 dark:border-blue-800">
              <Label className="text-sm font-semibold text-blue-800 dark:text-blue-300 mb-4 block">
                {t("properties.form.amenities.selected.label", {
                  values: { count: selectedAmenities.length },
                })}
              </Label>
              <div className="flex flex-wrap gap-2">
                {selectedAmenities.map((item) => (
                  <Badge
                    key={item}
                    variant="secondary"
                    className="flex items-center gap-2 px-3 py-1.5 bg-blue-100 border border-blue-300 text-blue-700 hover:bg-blue-200 transition-colors dark:bg-blue-900/50 dark:border-blue-700 dark:text-blue-300"
                  >
                    <span className="font-medium">{item}</span>
                    <button
                      type="button"
                      className="ml-1 p-0.5 rounded-full hover:bg-blue-200 dark:hover:bg-blue-800 transition-colors"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleRemoveAmenity(item);
                      }}
                      aria-label={t(
                        "properties.form.amenities.selected.remove",
                        {
                          values: { name: item },
                        }
                      )}
                    >
                      <X className="h-3.5 w-3.5 text-blue-600 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-100" />
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Property Images - Modern Design */}
      <Card className="border-0 shadow-lg bg-linear-to-br from-white to-gray-50/50 dark:from-gray-900 dark:to-gray-800/50">
        <CardHeader className="pb-6">
          <CardTitle className="flex items-center gap-3 text-xl font-semibold">
            <div className="p-2 rounded-xl bg-green-100 dark:bg-green-900/30">
              <ImageIcon className="h-5 w-5 text-green-600 dark:text-green-400" />
            </div>
            {t("properties.form.images.title")}
          </CardTitle>
          <CardDescription className="text-base text-gray-600 dark:text-gray-300">
            {t("properties.form.images.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <ImageUpload
            onImagesUploaded={handleImagesUploaded}
            // DISABLED: Delete functionality temporarily disabled
            onImagesRemoved={(images) => {
              // Handle batch removal if needed
              images.forEach(handleImageRemove);
            }}
            existingImages={propertyImages}
            maxFiles={20}
            folder="PropertyPro/properties"
            quality="auto"
            disabled={isLoading}
            className="w-full"
          />

          {/* Image count display */}
          {propertyImages.length > 0 && (
            <div className="text-sm text-gray-600 bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
              <span className="font-medium">{propertyImages.length}</span>{" "}
              {t("properties.form.images.count", {
                values: { count: propertyImages.length },
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Video Tour — one walkthrough for the whole building. Units fall back
          to it, so most properties only ever fill this one in. */}
      <Card className="border-0 shadow-lg bg-linear-to-br from-white to-gray-50/50 dark:from-gray-900 dark:to-gray-800/50">
        <CardHeader className="pb-6">
          <CardTitle className="flex items-center gap-3 text-xl font-semibold">
            <div className="p-2 rounded-xl bg-purple-100 dark:bg-purple-900/30">
              <Video className="h-5 w-5 text-purple-600 dark:text-purple-400" />
            </div>
            {t("properties.form.video.title")}
          </CardTitle>
          <CardDescription className="text-base text-gray-600 dark:text-gray-300">
            {t("properties.form.video.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <Label htmlFor="videoUrl">
              {t("properties.form.video.label")}
            </Label>
            <Input
              id="videoUrl"
              type="url"
              inputMode="url"
              placeholder={t("properties.form.video.placeholder")}
              disabled={isLoading}
              {...form.register("videoUrl")}
            />
            {form.formState.errors.videoUrl ? (
              <p className="text-sm text-red-600">
                {form.formState.errors.videoUrl.message}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t("properties.form.video.helper")}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Form Actions */}
      <div className="flex justify-end gap-4">
        <Button type="button" variant="outline">
          {t("common.cancel")}
        </Button>
        <Button
          type="submit"
          disabled={isLoading}
          className="inline-flex items-center gap-2 px-6 py-2 rounded-xl bg-primary text-primary-foreground shadow-lg hover:shadow-xl transition-all disabled:opacity-50 disabled:shadow-none text-base font-medium"
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("common.saving")}
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              {mode === "create"
                ? t("properties.form.actions.create")
                : t("properties.form.actions.update")}
            </>
          )}
        </Button>
      </div>

      {/* Enhanced Alert Dialog for Missing Units - Red Error Theme */}
      <AlertDialog open={showAlert} onOpenChange={setShowAlert}>
        <AlertDialogContent className="max-w-md border-red-200 dark:border-red-800">
          <AlertDialogHeader className="space-y-4">
            <div className="flex items-center justify-center w-14 h-14 mx-auto rounded-full bg-red-100 dark:bg-red-900/30 ring-4 ring-red-50 dark:ring-red-900/20">
              <Building2 className="h-7 w-7 text-red-600 dark:text-red-400" />
            </div>
            <AlertDialogTitle className="text-center text-xl font-semibold text-red-900 dark:text-red-100">
              {t("properties.form.alert.unitRequired.title")}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-center text-base space-y-3 text-muted-foreground">
                <p className="text-gray-700 dark:text-gray-200 font-medium">
                  {t("properties.form.alert.unitRequired.summary")}
                </p>
                <div className="bg-red-50 dark:bg-red-900/20 border-2 border-red-200 dark:border-red-800 rounded-lg p-4 text-sm text-left">
                  <p className="font-semibold text-red-900 dark:text-red-100 mb-2 flex items-center gap-2">
                    <span className="text-lg">⚠️</span>{" "}
                    {t("properties.form.alert.unitRequired.callout")}
                  </p>
                  <p className="text-red-800 dark:text-red-200 leading-relaxed">
                    {t("properties.form.alert.unitRequired.instructions")}
                  </p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-center">
            <AlertDialogAction
              onClick={() => setShowAlert(false)}
              className="bg-linear-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 text-white px-8 shadow-lg hover:shadow-xl transition-all"
            >
              {t("properties.form.alert.unitRequired.cta")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Unit video link the player cannot open. Named, because a property can
          have dozens of units and "invalid video URL" alone doesn't say which. */}
      <AlertDialog
        open={videoAlertUnit !== null}
        onOpenChange={(open) => !open && setVideoAlertUnit(null)}
      >
        <AlertDialogContent className="max-w-md border-red-200 dark:border-red-800">
          <AlertDialogHeader className="space-y-4">
            <div className="flex items-center justify-center w-14 h-14 mx-auto rounded-full bg-red-100 dark:bg-red-900/30 ring-4 ring-red-50 dark:ring-red-900/20">
              <Video className="h-7 w-7 text-red-600 dark:text-red-400" />
            </div>
            <AlertDialogTitle className="text-center text-xl font-semibold text-red-900 dark:text-red-100">
              {t("properties.form.units.fields.video")} — {videoAlertUnit}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-center text-base text-muted-foreground">
              {t("properties.form.video.invalid")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-center">
            <AlertDialogAction onClick={() => setVideoAlertUnit(null)}>
              {t("properties.form.video.alertCta")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
