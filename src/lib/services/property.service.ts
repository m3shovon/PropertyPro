/**
 * PropertyPro - Property Service
 * Comprehensive API service for property CRUD operations
 */

import { PropertyType, PropertyStatus } from "@/types";
import type { PropertySubmissionData } from "@/components/properties/PropertyForm";

// ============================================================================
// TYPES
// ============================================================================

/**
 * Property write payload. Owned by the shared property form (create and edit
 * both submit it), so the client, the form and the API stay on one shape.
 * Owner/manager assignment is server-side and optional here.
 */
export type PropertyFormData = PropertySubmissionData & {
  ownerId?: string; // Optional, for property managers to specify owner
  managerId?: string; // Optional, for admins to assign manager
};

export interface PropertyQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  type?: PropertyType;
  status?: PropertyStatus;
  minRent?: number;
  maxRent?: number;
  bedrooms?: number;
  bathrooms?: number;
  city?: string;
  state?: string;
  unitType?: "apartment" | "house" | "studio" | "penthouse" | "loft" | "room";
  sortBy?: "name" | "rentAmount" | "createdAt" | "squareFootage";
  sortOrder?: "asc" | "desc";
  // Admin-only flag to include soft-deleted properties in results
  includeDeleted?: boolean;
}

export interface PropertyResponse {
  _id: string;
  name: string;
  description?: string;
  type: PropertyType;
  status: PropertyStatus;
  address: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
    // Geocoding metadata written by the address autocomplete / map pin. The
    // edit form reads it back, so it has to survive the round trip.
    coordinates?: { lat: number; lng: number };
    placeId?: string;
    formattedAddress?: string;
  };
  yearBuilt?: number;
  // Note: bedrooms, bathrooms, squareFootage, rentAmount, securityDeposit
  // are now stored only at the unit level in the units array

  // Enhanced fields for multi-unit support
  isMultiUnit: boolean;
  totalUnits: number;
  // Unified approach: units are embedded in the property document
  units: Array<{
    _id?: string;
    unitNumber: string;
    // Free string: offered unit types are admin-configured.
    unitType: string;
    floor?: number;
    bedrooms: number;
    bathrooms: number;
    squareFootage: number;
    rentAmount: number;
    securityDeposit: number;
    status: PropertyStatus;
    // Enhanced unit features
    balcony?: boolean;
    patio?: boolean;
    garden?: boolean;
    dishwasher?: boolean;
    inUnitLaundry?: boolean;
    hardwoodFloors?: boolean;
    fireplace?: boolean;
    walkInClosets?: boolean;
    centralAir?: boolean;
    ceilingFans?: boolean;
    appliances?: {
      refrigerator?: boolean;
      stove?: boolean;
      oven?: boolean;
      microwave?: boolean;
      dishwasher?: boolean;
      washer?: boolean;
      dryer?: boolean;
      washerDryerHookups?: boolean;
    };
    parking?: {
      included?: boolean;
      spaces?: number;
      type?: "garage" | "covered" | "open" | "street";
      gated?: boolean;
      assigned?: boolean;
    };
    utilities?: {
      electricity?: "included" | "tenant" | "shared";
      water?: "included" | "tenant" | "shared";
      gas?: "included" | "tenant" | "shared";
      internet?: "included" | "tenant" | "shared";
      cable?: "included" | "tenant" | "shared";
      heating?: "included" | "tenant" | "shared";
      cooling?: "included" | "tenant" | "shared";
      trash?: "included" | "tenant" | "shared";
      sewer?: "included" | "tenant" | "shared";
    };
    notes?: string;
    images?: string[];
    videoUrl?: string;
    availableFrom?: Date;
    lastRenovated?: Date;
    currentTenantId?: string;
    currentLeaseId?: string;
  }>;
  // Note: features are now consolidated into amenities
  basicAmenities?: {
    parking: string;
    laundry: string;
    airConditioning: string;
    heating: string;
    internet: boolean;
    cable: boolean;
    furnished: boolean;
    petsAllowed: boolean;
    smokingAllowed: boolean;
  };

  amenities: Array<{
    name: string;
    description?: string;
    category: string;
  }>;
  images: string[];
  videoUrl?: string;
  attachments?: Array<{
    fileName: string;
    fileUrl: string;
    fileSize: number;
    fileType: string;
    uploadedAt?: string | Date;
    uploadedBy?: string;
  }>;
  ownerId: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
  managerId?: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface PaginatedPropertiesResponse {
  data: PropertyResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

// Portfolio-wide counts from GET /api/properties/stats
export interface PropertyPortfolioStats {
  total: number;
  available: number;
  occupied: number;
  maintenance: number;
  unavailable: number;
  totalUnits: number;
  availableUnits: number;
  occupiedUnits: number;
  maintenanceUnits: number;
  unavailableUnits: number;
  totalRevenue: number;
  averageRent: number;
}

// Available Unit Response (flattened structure from aggregation)
export interface AvailableUnitResponse {
  _id: string;
  name: string;
  description?: string;
  type: PropertyType;
  status: PropertyStatus;
  address: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
  };
  images: string[];
  amenities: Array<{
    name: string;
    category: string;
    description?: string;
  }>;
  yearBuilt?: number;
  isMultiUnit: boolean;
  totalUnits: number;
  owner?: {
    firstName: string;
    lastName: string;
    email: string;
  };
  manager?: {
    firstName: string;
    lastName: string;
    email: string;
  };
  createdAt: string;
  updatedAt: string;

  // Unit-specific data (flattened from units array)
  unitId: string;
  unitNumber: string;
  unitType: "apartment" | "house" | "studio" | "penthouse" | "loft" | "room";
  floor?: number;
  bedrooms: number;
  bathrooms: number;
  squareFootage: number;
  rentAmount: number;
  securityDeposit: number;
  unitStatus: string;
  unitFeatures?: {
    balcony?: boolean;
    patio?: boolean;
    garden?: boolean;
    dishwasher?: boolean;
    inUnitLaundry?: boolean;
    hardwoodFloors?: boolean;
    fireplace?: boolean;
    walkInClosets?: boolean;
    centralAir?: boolean;
    ceilingFans?: boolean;
  };
  unitAppliances?: {
    refrigerator?: boolean;
    stove?: boolean;
    oven?: boolean;
    microwave?: boolean;
    dishwasher?: boolean;
    washer?: boolean;
    dryer?: boolean;
    washerDryerHookups?: boolean;
  };
  unitParking?: {
    included?: boolean;
    spaces?: number;
    type?: "garage" | "covered" | "open" | "street";
    gated?: boolean;
    assigned?: boolean;
  };
  unitUtilities?: {
    electricity?: "included" | "tenant" | "shared";
    water?: "included" | "tenant" | "shared";
    gas?: "included" | "tenant" | "shared";
    internet?: "included" | "tenant" | "shared";
    cable?: "included" | "tenant" | "shared";
    heating?: "included" | "tenant" | "shared";
    cooling?: "included" | "tenant" | "shared";
    trash?: "included" | "tenant" | "shared";
    sewer?: "included" | "tenant" | "shared";
  };
  unitNotes?: string;
  unitImages?: string[];
  availableFrom?: string;
  lastRenovated?: string;
  currentTenantId?: string;
  currentLeaseId?: string;
}

export interface PaginatedAvailableUnitsResponse {
  data: AvailableUnitResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalProperties?: number;
    totalPages?: number;
    pages: number;
    hasNext: boolean;
    hasPrev: boolean;
    statusCounts?: {
      available: number;
      occupied: number;
      maintenance: number;
      unavailable: number;
    };
  };
}

// ============================================================================
// API SERVICE
// ============================================================================

/**
 * Turn a failed property create/update response into one message. Create and
 * update hit the same validation and permission paths, so they read errors the
 * same way instead of each page inventing its own parsing.
 */
async function readPropertyWriteError(
  response: Response,
  fallback: string
): Promise<string> {
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    return fallback;
  }

  // Some routes report field errors under `details` (string or string[]).
  const details = Array.isArray(payload?.details)
    ? payload.details.join(", ")
    : typeof payload?.details === "string"
    ? payload.details
    : undefined;
  const message = details || payload?.error || payload?.message || fallback;

  if (message.includes("Invalid owner role")) {
    return "You need to specify a valid property owner. Property managers cannot be owners.";
  }
  if (message.includes("must specify an owner")) {
    return "Please select a property owner from the dropdown.";
  }
  if (message.includes("permission")) {
    return "You don't have permission to save this property. Please contact your administrator.";
  }

  return message;
}

class PropertyService {
  private baseUrl = "/api/properties";

  /**
   * Get all properties with pagination and filtering
   */
  async getProperties(
    params?: PropertyQueryParams
  ): Promise<PaginatedPropertiesResponse> {
    const searchParams = new URLSearchParams();

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          searchParams.append(key, value.toString());
        }
      });
    }

    const url = `${this.baseUrl}${
      searchParams.toString() ? `?${searchParams.toString()}` : ""
    }`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include", // Include cookies for authentication
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to fetch properties"
      );
    }

    return response.json();
  }

  /**
   * Get available units with pagination and filtering
   * Uses the main properties endpoint with hasAvailableUnits filter
   */
  async getAvailableProperties(
    params?: PropertyQueryParams
  ): Promise<PaginatedAvailableUnitsResponse> {
    const searchParams = new URLSearchParams();

    // Add the hasAvailableUnits filter to get only properties with available units
    searchParams.append("hasAvailableUnits", "true");

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          searchParams.append(key, value.toString());
        }
      });
    }

    const url = `${this.baseUrl}${
      searchParams.toString() ? `?${searchParams.toString()}` : ""
    }`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include", // Include cookies for authentication
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to fetch available units"
      );
    }

    const data = await response.json();

    // Transform the response to extract available units from properties
    const availableUnits: AvailableUnitResponse[] = [];

    if (Array.isArray(data?.data)) {
      data.data.forEach((property: any) => {
        if (Array.isArray(property?.units)) {
          property.units.forEach((unit: any) => {
            if (unit.status === "available") {
              availableUnits.push({
                _id: property._id,
                name: property.name,
                type: property.type,
                address: property.address,
                images: property.images || [],
                unitId: unit._id,
                unitNumber: unit.unitNumber,
                unitType: unit.unitType || "apartment",
                bedrooms: unit.bedrooms,
                bathrooms: unit.bathrooms,
                squareFootage: unit.squareFootage,
                rentAmount: unit.rentAmount,
                securityDeposit: unit.securityDeposit || 0,
                floor: unit.floor,
                description: unit.description || property.description,
                unitStatus: unit.status,
                amenities: property.amenities || [],
                yearBuilt: property.yearBuilt,
                isMultiUnit: property.isMultiUnit,
                totalUnits: property.totalUnits || 1,
                createdAt: property.createdAt,
                updatedAt: property.updatedAt,
              } as AvailableUnitResponse);
            }
          });
        }
      });
    }

    return {
      data: availableUnits,
      pagination: data.pagination || {
        page: 1,
        limit: params?.limit || 12,
        total: availableUnits.length,
        pages: 1,
        hasNext: false,
        hasPrev: false,
      },
    };
  }

  /**
   * Get a single property by ID
   */
  async getProperty(id: string): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to fetch property"
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Create a new property
   */
  async createProperty(data: PropertyFormData): Promise<PropertyResponse> {
    const response = await fetch(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      throw new Error(
        await readPropertyWriteError(response, "Failed to create property")
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Update an existing property
   */
  async updateProperty(
    id: string,
    data: Partial<PropertyFormData>
  ): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      throw new Error(
        await readPropertyWriteError(response, "Failed to update property")
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Delete a property (soft delete)
   */
  async deleteProperty(id: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();

      // Handle specific error cases
      let errorMessage =
        error.error || error.message || "Failed to delete property";

      if (response.status === 410) {
        errorMessage = "This property has already been deleted";
      } else if (response.status === 409) {
        errorMessage =
          "Cannot delete property with active leases. Please terminate all leases first.";
      } else if (response.status === 404) {
        errorMessage = "Property not found";
      }

      throw new Error(errorMessage);
    }
  }

  /**
   * Bulk update properties (admin only)
   */
  async bulkUpdateProperties(
    propertyIds: string[],
    updates: Partial<PropertyFormData>
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    const response = await fetch(this.baseUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({ propertyIds, updates }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to bulk update properties"
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Bulk delete properties (admin only)
   */
  async bulkDeleteProperties(
    propertyIds: string[]
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    const response = await fetch(
      `${this.baseUrl}?ids=${propertyIds.join(",")}`,
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      }
    );

    if (!response.ok) {
      const error = await response.json();

      // Handle specific error cases
      let errorMessage =
        error.error || error.message || "Failed to bulk delete properties";

      if (response.status === 400 && errorMessage.includes("already deleted")) {
        errorMessage =
          "Some or all of the selected properties have already been deleted";
      }

      throw new Error(errorMessage);
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Add images to property
   */
  async addPropertyImages(
    id: string,
    images: string[]
  ): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({
        action: "addImages",
        images,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || error.message || "Failed to add images");
    }

    const result = await response.json();

    // Safe access to result data with validation
    if (!result || !result.data) {
      throw new Error("Invalid response format from server");
    }

    return result.data;
  }

  /**
   * Remove images from property
   */
  async removePropertyImages(
    id: string,
    images: string[]
  ): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({
        action: "removeImages",
        images,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to remove images"
      );
    }

    const result = await response.json();

    // Safe access to result data with validation
    if (!result || !result.data) {
      throw new Error("Invalid response format from server");
    }

    return result.data;
  }

  /**
   * Add amenities to property
   */
  async addPropertyAmenities(
    id: string,
    amenities: Array<{ name: string; description?: string; category: string }>
  ): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({
        action: "addAmenities",
        amenities,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to add amenities"
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Remove amenities from property
   */
  async removePropertyAmenities(
    id: string,
    amenityNames: string[]
  ): Promise<PropertyResponse> {
    const response = await fetch(`${this.baseUrl}/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({
        action: "removeAmenities",
        amenityNames,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        error.error || error.message || "Failed to remove amenities"
      );
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Upload property attachments
   */
  async uploadAttachments(files: File[]): Promise<
    Array<{
      fileName: string;
      fileUrl: string;
      fileSize: number;
      fileType: string;
      uploadedAt: Date;
      uploadedBy?: string;
    }>
  > {
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));

    const response = await fetch("/api/upload/attachments", {
      method: "POST",
      credentials: "include",
      body: formData,
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || "Failed to upload attachments");
    }

    const result = await response.json();
    return result.data.attachments;
  }

  /**
   * Get portfolio-wide property statistics (server-computed — the paginated
   * list only holds one page and must not be used for these numbers)
   */
  async getPropertyStats(): Promise<PropertyPortfolioStats> {
    const response = await fetch(`${this.baseUrl}/stats`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || "Failed to get property statistics");
    }

    const result = await response.json();
    return result.data;
  }

  /**
   * Enhanced bulk operations
   */
  async enhancedBulkOperation(
    action: string,
    propertyIds: string[],
    data?: any
  ): Promise<{ modifiedCount: number; matchedCount: number }> {
    const response = await fetch(`${this.baseUrl}/bulk`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({ action, propertyIds, data }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || "Failed to perform bulk operation");
    }

    const result = await response.json();
    return result.data;
  }

  async getAllUnits(
    params?: PropertyQueryParams
  ): Promise<PaginatedAvailableUnitsResponse> {
    const searchParams = new URLSearchParams();

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          searchParams.append(key, value.toString());
        }
      });
    }

    const url = `/api/units${
      searchParams.toString() ? `?${searchParams.toString()}` : ""
    }`;

    const response = await fetch(url, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || error.message || "Failed to fetch units");
    }

    const result = await response.json();

    return {
      data: (result.data || []) as AvailableUnitResponse[],
      pagination: result.pagination || {
        page: params?.page || 1,
        limit: params?.limit || 12,
        total: (result.data || []).length,
        pages: 1,
        hasNext: false,
        hasPrev: false,
      },
    };
  }
}

// Export singleton instance
export const propertyService = new PropertyService();
export default propertyService;
