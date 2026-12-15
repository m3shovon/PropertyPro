import { InvoiceType } from "@/types";

export interface InvoiceTypeOption {
  value: InvoiceType;
  label: string;
}

export interface InvoiceTypeGroup {
  label: string;
  options: InvoiceTypeOption[];
}

// Single source of truth for invoice category / line-item type choices.
// Used by both the create and edit flows so every InvoiceType round-trips
// through the UI without being coerced to "other".
export const INVOICE_CATEGORY_GROUPS: InvoiceTypeGroup[] = [
  {
    label: "Tenant Charges & Fees",
    options: [
      { value: InvoiceType.RENT, label: "Rent" },
      { value: InvoiceType.SECURITY_DEPOSIT, label: "Security Deposit" },
      { value: InvoiceType.LATE_FEE, label: "Late Fee" },
      { value: InvoiceType.APPLICATION_FEE, label: "Application Fee" },
      { value: InvoiceType.MOVE_IN_FEE, label: "Move-in Fee" },
      { value: InvoiceType.MOVE_OUT_FEE, label: "Move-out Fee" },
      { value: InvoiceType.PET_DEPOSIT, label: "Pet Deposit" },
      { value: InvoiceType.PET_RENT, label: "Pet Rent" },
      { value: InvoiceType.PARKING_FEE, label: "Parking Fee" },
      { value: InvoiceType.STORAGE_FEE, label: "Storage Fee" },
      { value: InvoiceType.LEASE_BREAK_FEE, label: "Lease Break Fee" },
      { value: InvoiceType.NSF_FEE, label: "NSF Fee" },
    ],
  },
  {
    label: "Utilities",
    options: [
      { value: InvoiceType.ELECTRICITY, label: "Electricity" },
      { value: InvoiceType.WATER_SEWER, label: "Water / Sewer" },
      { value: InvoiceType.GAS, label: "Gas" },
      { value: InvoiceType.TRASH, label: "Trash" },
      { value: InvoiceType.INTERNET, label: "Internet" },
      { value: InvoiceType.CABLE, label: "Cable" },
      { value: InvoiceType.UTILITY, label: "Utility (General)" },
    ],
  },
  {
    label: "Maintenance & Repairs",
    options: [
      { value: InvoiceType.MAINTENANCE, label: "Maintenance" },
      { value: InvoiceType.REPAIR, label: "Repair" },
      { value: InvoiceType.CLEANING, label: "Cleaning" },
      { value: InvoiceType.LANDSCAPING, label: "Landscaping" },
    ],
  },
  {
    label: "Other",
    options: [
      { value: InvoiceType.MANAGEMENT_FEE, label: "Management Fee" },
      { value: InvoiceType.LEGAL_FEE, label: "Legal Fee" },
      { value: InvoiceType.INSURANCE, label: "Insurance" },
      { value: InvoiceType.OTHER, label: "Other" },
    ],
  },
];
