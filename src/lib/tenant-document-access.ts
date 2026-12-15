import { Document } from "@/models";
import { tenantDocumentIdFromLink } from "@/lib/tenant-document-links";

export async function tenantCanReferenceAllDocuments(
  userId: string,
  links: string[]
): Promise<boolean> {
  const ids = links.map(tenantDocumentIdFromLink);
  if (ids.some((id) => !id)) return false;
  const uniqueIds = Array.from(new Set(ids as string[]));
  const count = await Document.countDocuments({
    _id: { $in: uniqueIds },
    $or: [{ uploadedBy: userId }, { tenantId: userId }, { sharedWith: userId }],
    deletedAt: null,
  });
  return count === uniqueIds.length;
}
