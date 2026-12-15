import { Types } from "mongoose";
import { Property, User } from "@/models";

function escapedRegex(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

/** Build a database-level search clause so filtering happens before pagination. */
export async function buildLeaseSearchClause(search: string): Promise<any> {
  const term = search.trim();
  const regex = escapedRegex(term);
  const nameParts = term.split(/\s+/).filter(Boolean);
  const tenantConditions: any[] = [
    { firstName: regex },
    { lastName: regex },
    { email: regex },
    { phone: regex },
  ];
  if (nameParts.length > 1) {
    tenantConditions.push({
      $and: nameParts.map((part) => {
        const partRegex = escapedRegex(part);
        return { $or: [{ firstName: partRegex }, { lastName: partRegex }] };
      }),
    });
  }
  const [tenantMatches, propertyMatches, unitPropertyMatches] = await Promise.all([
    User.find({ $or: tenantConditions })
      .select("_id")
      .lean(),
    Property.find({
      $or: [
        { name: regex },
        { "address.street": regex },
        { "address.city": regex },
        { "address.state": regex },
        { "address.zipCode": regex },
      ],
    })
      .select("_id")
      .lean(),
    Property.find({ "units.unitNumber": regex })
      .select("units._id units.unitNumber")
      .lean(),
  ]);

  const unitIds = unitPropertyMatches.flatMap((property: any) =>
    (property.units ?? [])
      .filter((unit: any) => regex.test(String(unit.unitNumber ?? "")))
      .map((unit: any) => unit._id)
  );
  const conditions: any[] = [
    { leaseNumber: regex },
    { notes: regex },
    { tenantId: { $in: tenantMatches.map((tenant) => tenant._id) } },
    { propertyId: { $in: propertyMatches.map((property) => property._id) } },
    { unitId: { $in: unitIds } },
  ];
  if (Types.ObjectId.isValid(term)) {
    conditions.push({ _id: new Types.ObjectId(term) });
  }

  return { $or: conditions };
}
