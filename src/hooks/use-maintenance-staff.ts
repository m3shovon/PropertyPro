/**
 * PropertyPro - Maintenance Staff Hook
 * Hook for fetching available maintenance staff for assignment
 */

"use client";

import { useState, useEffect } from "react";
import { useSession } from "@/lib/auth-client";
import { useAuthorization } from "./useAuthorization";
import { fetchAllPages, usersSelector } from "@/lib/fetch-all-pages";

interface MaintenanceStaff {
  _id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  isActive: boolean;
}

interface UseMaintenanceStaffReturn {
  staff: MaintenanceStaff[];
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useMaintenanceStaff(): UseMaintenanceStaffReturn {
  const { data: session } = useSession();
  const { isCompanyStaff } = useAuthorization();
  const [staff, setStaff] = useState<MaintenanceStaff[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canFetchStaff = isCompanyStaff;

  const fetchStaff = async () => {
    // Don't fetch if user doesn't have permission
    if (!canFetchStaff) {
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      // `limit=100` is the API's hard maximum, so the assignment dropdown
      // silently stopped at the hundredth staff member — everyone after that
      // simply could not be assigned work. fetchAllPages walks the pages.
      const staffList = await fetchAllPages<MaintenanceStaff>(
        "/api/users",
        {
          excludeTenant: "true",
          companyStaffOnly: "true",
          isActive: "true",
        },
        usersSelector
      );

      setStaff(staffList.filter((user) => user.isActive !== false));
    } catch (err) {
      console.error("Error fetching maintenance staff:", err);
      setError(err instanceof Error ? err.message : "Failed to fetch staff");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (session && canFetchStaff) {
      fetchStaff();
    } else if (session && !canFetchStaff) {
      // For users without permission, set loading to false immediately
      setIsLoading(false);
    }
  }, [session, canFetchStaff]);

  return {
    staff,
    isLoading,
    error,
    refetch: fetchStaff,
  };
}
