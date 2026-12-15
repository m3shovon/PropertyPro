import Lease from "@/models/Lease";
import { LeaseStatus } from "@/types";
import { leaseLifecycleDAL } from "@/lib/dal";

export const leaseExpirationService = {
  /**
   * Check for expired leases and update their status
   * This should be run by a daily cron job
   */
  checkAndExpireLeases: async () => {
    try {
      const now = new Date();
      const scheduledTerminations =
        await leaseLifecycleDAL.processDueTerminations(now);
      // endDate is inclusive throughout lease overlap and renewal logic. Expire
      // only leases whose final calendar day has completely elapsed.
      const startOfToday = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
      );
      
      const expiredLeases = await Lease.find({
        status: LeaseStatus.ACTIVE,
        endDate: { $lt: startOfToday },
      });

      console.log(`Found ${expiredLeases.length} leases to expire.`);

      const results = {
        processed: 0,
        errors: 0,
        details: [] as any[],
      };

      for (const lease of expiredLeases) {
        try {
          await leaseLifecycleDAL.expireLease(String(lease._id));

          results.processed++;
          results.details.push({
            leaseId: lease._id,
            status: "success",
            message: "Lease expired successfully",
          });
        } catch (error: any) {
          console.error(`Error expiring lease ${lease._id}:`, error);
          results.errors++;
          results.details.push({
            leaseId: lease._id,
            status: "error",
            message: error.message,
          });
        }
      }

      // Activate signed leases only after ended leases have been expired and
      // their unit back-references released. This keeps future signed leases
      // pending without displacing the current resident early.
      const scheduledActivations =
        await leaseLifecycleDAL.processDueActivations(now);

      return { ...results, scheduledTerminations, scheduledActivations };
    } catch (error) {
      console.error("Error in checkAndExpireLeases:", error);
      throw error;
    }
  },
};
