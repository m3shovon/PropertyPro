import connectDB from "@/lib/mongodb";
import {
  encryptSensitiveValue,
  isEncryptedSensitiveValue,
} from "@/lib/sensitive-data";
import { Application, Tenant, User } from "@/models";

async function encryptCollectionField(
  model: any,
  field: "ssn" | "personalInfo.ssn"
): Promise<number> {
  const documents = await model.collection
    .find({ [field]: { $type: "string" } })
    .project({ [field]: 1 })
    .toArray();
  let modified = 0;

  for (const document of documents) {
    const value = field
      .split(".")
      .reduce((current: any, key) => current?.[key], document);
    if (typeof value !== "string" || isEncryptedSensitiveValue(value)) continue;
    const encrypted = encryptSensitiveValue(value);
    if (!encrypted) continue;
    await model.collection.updateOne(
      { _id: document._id, [field]: value },
      { $set: { [field]: encrypted } }
    );
    modified += 1;
  }
  return modified;
}

async function main() {
  await connectDB();
  const [users, tenants, applications] = await Promise.all([
    encryptCollectionField(User, "ssn"),
    encryptCollectionField(Tenant, "ssn"),
    encryptCollectionField(Application, "personalInfo.ssn"),
  ]);
  console.log(
    `Encrypted SSNs: users=${users}, tenants=${tenants}, applications=${applications}`
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
