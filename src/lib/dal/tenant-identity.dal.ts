import mongoose, { ClientSession, Types } from "mongoose";
import { Lease, Tenant, User } from "@/models";
import { LeaseStatus } from "@/types";
import { isTenantAccessRole } from "@/lib/model-access";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import {
  deriveTenantResidency,
  mergeTenantIdentity,
  splitTenantUpdate,
} from "@/lib/tenants/identity-algorithms";
import { getEndedLeaseCutoff } from "@/lib/leases/lifecycle-algorithms";
import {
  isDuplicateEmailError,
  releaseSoftDeletedEmail,
} from "@/lib/users/email-reuse";

export interface TenantDALResult<T> {
  data: T;
  transactional: boolean;
  fallbackUsed: boolean;
}

function objectId(value: string, label = "tenant ID"): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) throw new Error(`Invalid ${label}`);
  return new Types.ObjectId(value);
}

function querySession<T extends { session: (value: ClientSession | null) => T }>(
  query: T,
  session?: ClientSession
): T {
  return query.session(session ?? null);
}

export class TenantIdentityDAL {
  async resolveTenantUserId(
    referenceId: string | null | undefined,
    session?: ClientSession
  ): Promise<Types.ObjectId | null> {
    if (!referenceId || !Types.ObjectId.isValid(referenceId)) return null;
    const id = new Types.ObjectId(referenceId);
    const user = await querySession(User.findById(id).select("role deletedAt"), session);
    if (user && !user.deletedAt && (await isTenantAccessRole(user.role))) {
      return user._id;
    }

    const profile = await querySession(
      Tenant.findById(id).select("userId"),
      session
    );
    return profile?.userId ?? null;
  }

  async getTenantView(userId: string, session?: ClientSession) {
    const id = objectId(userId);
    const user = await querySession(User.findById(id), session);
    if (!user || user.deletedAt || !(await isTenantAccessRole(user.role))) {
      return null;
    }

    const [profile, activeLeaseCount] = await Promise.all([
      querySession(Tenant.findOne({ userId: id }), session),
      querySession(
        Lease.countDocuments({
          tenantId: id,
          status: LeaseStatus.ACTIVE,
          deletedAt: null,
        }),
        session
      ),
    ]);

    return mergeTenantIdentity(
      user.toObject(),
      profile?.toObject() ?? null,
      {
        hasActiveLease: activeLeaseCount > 0,
        activeLeaseCount,
      }
    );
  }

  async updateTenant(
    userId: string,
    input: Record<string, unknown>
  ): Promise<TenantDALResult<Record<string, unknown>>> {
    let fallbackUsed = false;
    const data = await withOptionalTransaction(
      async (session) => {
        const id = objectId(userId);
        const existing = await querySession(User.findById(id), session);
        if (
          !existing ||
          existing.deletedAt ||
          !(await isTenantAccessRole(existing.role))
        ) {
          throw new Error("Tenant not found");
        }

        const { user, profile } = splitTenantUpdate(input);

        // Six of the seven profile fields (dateOfBirth, ssn, employmentInfo,
        // emergencyContacts, documents, creditScore) also exist on User as a
        // legacy duplicate, and mergeTenantIdentity() reads User as the base
        // with the profile overriding only non-null values. Writing the profile
        // alone therefore let a stale User copy shadow the update: clearing a
        // field returned 200 and changed nothing the caller could see. Mirror
        // profile writes onto User so the two copies can never disagree.
        const userWrite: Record<string, unknown> = { ...user };
        for (const [field, value] of Object.entries(profile)) {
          if (User.schema.path(field)) userWrite[field] = value;
        }

        if (Object.keys(userWrite).length > 0) {
          await User.updateOne(
            { _id: id },
            { $set: userWrite },
            { session, runValidators: true }
          );
        }
        if (Object.keys(profile).length > 0) {
          await Tenant.updateOne(
            { userId: id },
            {
              $set: { ...profile, deletedAt: null },
              $setOnInsert: {
                userId: id,
                applicationDate: existing.applicationDate ?? new Date(),
              },
            },
            { upsert: true, session, runValidators: true }
          );
        }

        const view = await this.getTenantView(userId, session);
        if (!view) throw new Error("Tenant not found after update");
        return view;
      },
      { onFallback: () => { fallbackUsed = true; } }
    );

    return { data, transactional: !fallbackUsed, fallbackUsed };
  }

  async createTenant(
    input: Record<string, any>
  ): Promise<TenantDALResult<Record<string, unknown>>> {
    try {
      return await this.#createTenantOnce(input);
    } catch (error) {
      // Databases still on the legacy `email_1` index reserve a soft-deleted
      // tenant's address forever, so recreating a deleted tenant fails here even
      // though every app-level check passed. Free the dead address and retry
      // once. Migrated databases use the partial index and never reach this.
      if (
        isDuplicateEmailError(error) &&
        (await releaseSoftDeletedEmail(String(input.email ?? "")))
      ) {
        return await this.#createTenantOnce(input);
      }
      throw error;
    }
  }

  async #createTenantOnce(
    input: Record<string, any>
  ): Promise<TenantDALResult<Record<string, unknown>>> {
    let fallbackUsed = false;
    const data = await withOptionalTransaction(
      async (session) => {
        const { profile } = splitTenantUpdate(input);
        const userInput = { ...input };
        for (const field of Object.keys(profile)) delete userInput[field];
        // Residency cannot be seeded from a profile form; it is activated by a
        // lease lifecycle transition.
        delete userInput.moveInDate;
        delete userInput.moveOutDate;
        delete userInput.currentLeaseId;
        delete userInput.leaseHistory;

        let user: InstanceType<typeof User> | null = null;
        try {
          user = new User(userInput);
          user.$session(session ?? null);
          await user.save({ session });

          if (Object.keys(profile).length > 0) {
            const tenantProfile = new Tenant({
              ...profile,
              userId: user._id,
              applicationDate: user.applicationDate ?? new Date(),
            });
            tenantProfile.$session(session ?? null);
            await tenantProfile.save({ session });
          }

          const view = await this.getTenantView(String(user._id), session);
          if (!view) throw new Error("Tenant not found after creation");
          return view;
        } catch (error) {
          // Standalone fallback has no rollback. Compensate a failed profile
          // creation so it cannot leave a half-created identity behind.
          if (!session && user?._id) {
            await Tenant.deleteOne({ userId: user._id }).catch(() => undefined);
            await User.deleteOne({ _id: user._id }).catch(() => undefined);
          }
          throw error;
        }
      },
      { onFallback: () => { fallbackUsed = true; } }
    );

    return { data, transactional: !fallbackUsed, fallbackUsed };
  }

  async softDeleteTenant(userId: string): Promise<TenantDALResult<{ id: string }>> {
    let fallbackUsed = false;
    const data = await withOptionalTransaction(
      async (session) => {
        const id = objectId(userId);
        const user = await querySession(User.findById(id), session);
        if (!user || user.deletedAt || !(await isTenantAccessRole(user.role))) {
          throw new Error("Tenant not found");
        }
        const activeLease = await querySession(
          Lease.exists({
            tenantId: id,
            status: LeaseStatus.ACTIVE,
            deletedAt: null,
          }),
          session
        );
        if (activeLease) {
          throw new Error("Cannot delete tenant with active leases");
        }

        const deletedAt = new Date();
        await User.updateOne(
          { _id: id },
          { $set: { deletedAt, isActive: false } },
          { session }
        );
        await Tenant.updateOne(
          { userId: id },
          { $set: { deletedAt } },
          { session }
        );
        return { id: String(id) };
      },
      { onFallback: () => { fallbackUsed = true; } }
    );

    return { data, transactional: !fallbackUsed, fallbackUsed };
  }

  async addProfileDocument(userId: string, documentUrl: string) {
    const id = objectId(userId);
    const user = await User.findById(id).select("role applicationDate deletedAt");
    if (!user || user.deletedAt || !(await isTenantAccessRole(user.role))) {
      throw new Error("Tenant not found");
    }
    await Tenant.updateOne(
      { userId: id },
      {
        $addToSet: { documents: documentUrl },
        $set: { deletedAt: null },
        $setOnInsert: { userId: id, applicationDate: user.applicationDate },
      },
      { upsert: true, runValidators: true }
    );
    return this.getTenantView(userId);
  }

  async removeProfileDocument(userId: string, documentUrl: string) {
    const id = objectId(userId);
    await Tenant.updateOne(
      { userId: id },
      { $pull: { documents: documentUrl } },
      { runValidators: true }
    );
    return this.getTenantView(userId);
  }

  async addEmergencyContact(userId: string, contact: Record<string, unknown>) {
    const id = objectId(userId);
    const user = await User.findById(id).select("role applicationDate deletedAt");
    if (!user || user.deletedAt || !(await isTenantAccessRole(user.role))) {
      throw new Error("Tenant not found");
    }
    await Tenant.updateOne(
      { userId: id },
      {
        $push: { emergencyContacts: contact },
        $set: { deletedAt: null },
        $setOnInsert: { userId: id, applicationDate: user.applicationDate },
      },
      { upsert: true, runValidators: true }
    );
    return this.getTenantView(userId);
  }

  async removeEmergencyContact(userId: string, index: number) {
    const id = objectId(userId);
    if (!Number.isInteger(index) || index < 0) {
      throw new Error("Invalid emergency contact index");
    }
    await Tenant.updateOne(
      { userId: id, [`emergencyContacts.${index}`]: { $exists: true } },
      [
        {
          $set: {
            emergencyContacts: {
              $concatArrays: [
                { $slice: ["$emergencyContacts", index] },
                {
                  $slice: [
                    "$emergencyContacts",
                    index + 1,
                    { $size: "$emergencyContacts" },
                  ],
                },
              ],
            },
          },
        },
      ]
    );
    return this.getTenantView(userId);
  }

  async recordLeaseActivated(
    lease: {
      _id: unknown;
      tenantId: unknown;
      startDate?: Date | null;
    },
    session?: ClientSession
  ): Promise<void> {
    const now = new Date();
    const moveInDate = lease.startDate ?? now;
    const UserModel = mongoose.model("User");
    const TenantModel = mongoose.model("Tenant");
    const LeaseModel = mongoose.model("Lease");
    const primaryActive = (await LeaseModel.findOne({
      tenantId: lease.tenantId,
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .sort({ startDate: -1, _id: 1 })
      .select("_id startDate")
      .session(session ?? null)
      .lean()) as { _id: unknown; startDate?: Date } | null;
    const primaryLeaseId = primaryActive?._id ?? lease._id;
    const primaryMoveInDate = primaryActive?.startDate ?? moveInDate;

    await UserModel.updateOne(
      { _id: lease.tenantId },
      {
        $set: {
          tenantStatus: "active",
          moveInDate: primaryMoveInDate,
          currentLeaseId: primaryLeaseId,
        },
        $unset: { moveOutDate: "" },
      },
      { session }
    );
    await UserModel.updateOne(
      { _id: lease.tenantId, "leaseHistory.leaseId": { $ne: lease._id } },
      {
        $push: {
          leaseHistory: {
            leaseId: lease._id,
            startDate: moveInDate,
            status: "active",
          },
        },
      },
      { session }
    );
    await UserModel.updateOne(
      { _id: lease.tenantId, "leaseHistory.leaseId": lease._id },
      {
        $set: {
          "leaseHistory.$[entry].startDate": moveInDate,
          "leaseHistory.$[entry].status": "active",
        },
        $unset: { "leaseHistory.$[entry].endDate": "" },
      },
      { arrayFilters: [{ "entry.leaseId": lease._id }], session }
    );
    await TenantModel.updateOne(
      { userId: lease.tenantId },
      {
        $set: { moveInDate: primaryMoveInDate, deletedAt: null },
        $unset: { moveOutDate: "" },
        $setOnInsert: { userId: lease.tenantId, applicationDate: now },
      },
      { upsert: true, session }
    );
  }

  async recordLeaseEnded(
    lease: {
      _id: unknown;
      tenantId: unknown;
      startDate?: Date | null;
      endDate?: Date | null;
      terminatedDate?: Date | null;
      status: LeaseStatus;
    },
    session?: ClientSession
  ): Promise<void> {
    const now = new Date();
    const cutoff = getEndedLeaseCutoff(
      lease.status,
      lease.terminatedDate,
      lease.endDate,
      now
    );
    const historyStatus =
      lease.status === LeaseStatus.EXPIRED ? "completed" : "terminated";
    const UserModel = mongoose.model("User");
    const TenantModel = mongoose.model("Tenant");
    const LeaseModel = mongoose.model("Lease");

    await UserModel.updateOne(
      { _id: lease.tenantId, "leaseHistory.leaseId": { $ne: lease._id } },
      {
        $push: {
          leaseHistory: {
            leaseId: lease._id,
            startDate: lease.startDate ?? cutoff,
            endDate: cutoff,
            status: historyStatus,
          },
        },
      },
      { session }
    );
    await UserModel.updateOne(
      { _id: lease.tenantId, "leaseHistory.leaseId": lease._id },
      {
        $set: {
          "leaseHistory.$[entry].endDate": cutoff,
          "leaseHistory.$[entry].status": historyStatus,
        },
      },
      { arrayFilters: [{ "entry.leaseId": lease._id }], session }
    );

    const otherActive = (await LeaseModel.findOne({
      tenantId: lease.tenantId,
      _id: { $ne: lease._id },
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .sort({ startDate: -1, _id: 1 })
      .select("_id startDate")
      .session(session ?? null)
      .lean()) as { _id: unknown; startDate?: Date } | null;

    if (otherActive) {
      const moveInDate = otherActive.startDate ?? now;
      await UserModel.updateOne(
        { _id: lease.tenantId },
        {
          $set: {
            tenantStatus: "active",
            currentLeaseId: otherActive._id,
            moveInDate,
          },
          $unset: { moveOutDate: "" },
        },
        { session }
      );
      await TenantModel.updateOne(
        { userId: lease.tenantId },
        {
          $set: { moveInDate, deletedAt: null },
          $unset: { moveOutDate: "" },
          $setOnInsert: { userId: lease.tenantId, applicationDate: now },
        },
        { upsert: true, session }
      );
      return;
    }

    await UserModel.updateOne(
      { _id: lease.tenantId },
      {
        $set: {
          tenantStatus:
            lease.status === LeaseStatus.EXPIRED ? "moved_out" : "terminated",
          moveOutDate: cutoff,
        },
        $unset: { currentLeaseId: "" },
      },
      { session }
    );
    await TenantModel.updateOne(
      { userId: lease.tenantId },
      {
        $set: { moveOutDate: cutoff, deletedAt: null },
        $setOnInsert: { userId: lease.tenantId, applicationDate: now },
      },
      { upsert: true, session }
    );
  }

  async deriveResidency(userId: string, session?: ClientSession) {
    const id = objectId(userId);
    const leases = await querySession(
      Lease.find({ tenantId: id, deletedAt: null })
        .select("_id status startDate endDate terminatedDate")
        .lean(),
      session
    );
    return deriveTenantResidency(leases);
  }
}

export const tenantIdentityDAL = new TenantIdentityDAL();
