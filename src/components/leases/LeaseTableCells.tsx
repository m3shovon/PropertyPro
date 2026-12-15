import Link from "next/link";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { LeaseResponse } from "@/lib/services/lease.service";

interface LeasePropertyCellProps {
  property?: LeaseResponse["propertyId"] | null;
  propertyNotAvailable: string;
  addressNotAvailable: string;
}

interface LeaseUnitCellProps {
  unit?: LeaseResponse["unit"] | null;
}

interface LeaseNumberCellProps {
  leaseId: string;
  leaseNumber?: string | null;
}

interface LeaseTenantCellProps {
  tenant?: LeaseResponse["tenantId"] | null;
  unknownTenant: string;
  noEmail: string;
}

const truncateWords = (text: string, maxWords = 3) => {
  const words = text.trim().split(/\s+/);
  return words.length > maxWords
    ? `${words.slice(0, maxWords).join(" ")}...`
    : text;
};

export function LeasePropertyCell({
  property,
  propertyNotAvailable,
  addressNotAvailable,
}: LeasePropertyCellProps) {
  const propertyAddress = [
    property?.address?.street,
    property?.address?.city,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div>
      {property?._id ? (
        <Link
          href={`/dashboard/properties/${property._id}`}
          className="font-medium text-foreground transition-colors hover:text-blue-600 hover:underline dark:hover:text-blue-400"
          title={property.name || undefined}
        >
          {property.name ? truncateWords(property.name) : propertyNotAvailable}
        </Link>
      ) : (
        <div className="font-medium" title={property?.name || undefined}>
          {property?.name ? truncateWords(property.name) : propertyNotAvailable}
        </div>
      )}
      <div
        className="text-sm text-muted-foreground"
        title={propertyAddress || undefined}
      >
        {propertyAddress ? (
          truncateWords(propertyAddress)
        ) : (
          <span className="text-gray-400 italic">{addressNotAvailable}</span>
        )}
      </div>
    </div>
  );
}

export function LeaseTenantCell({
  tenant,
  unknownTenant,
  noEmail,
}: LeaseTenantCellProps) {
  const tenantName =
    tenant?.firstName && tenant?.lastName
      ? `${tenant.firstName} ${tenant.lastName}`
      : unknownTenant;

  return (
    <div className="flex items-center space-x-3">
      <Avatar className="h-8 w-8">
        <AvatarImage src={tenant?.avatar} alt={tenantName} />
        <AvatarFallback>
          {tenant?.firstName?.[0] || "T"}
          {tenant?.lastName?.[0] || ""}
        </AvatarFallback>
      </Avatar>
      <div>
        {tenant?._id ? (
          <Link
            href={`/dashboard/tenants/${tenant._id}`}
            className="font-medium text-foreground transition-colors hover:text-blue-600 hover:underline dark:hover:text-blue-400"
          >
            {tenantName}
          </Link>
        ) : (
          <div className="font-medium">{tenantName}</div>
        )}
        <div className="text-sm text-muted-foreground">
          {tenant?.email || noEmail}
        </div>
      </div>
    </div>
  );
}

export function LeaseUnitCell({ unit }: LeaseUnitCellProps) {
  return unit ? (
    <span className="whitespace-nowrap text-sm text-foreground">
      {unit.unitNumber}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

export function LeaseNumberCell({
  leaseId,
  leaseNumber,
}: LeaseNumberCellProps) {
  return leaseNumber ? (
    <Link
      href={`/dashboard/leases/${leaseId}`}
      className="whitespace-nowrap font-mono text-xs font-semibold text-primary hover:underline"
    >
      {leaseNumber}
    </Link>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}
