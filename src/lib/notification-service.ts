/**
 * PropertyPro - Notification Service
 *
 * Delivers a single notification: the email for its type, plus the in-app
 * record (which also raises the web-push copy).
 *
 * Scheduling is NOT here. Recurring and future-dated notices are owned by
 * lib/services/notification-dispatch.service.ts, driven by
 * /api/cron/notifications and deduplicated through the communication log.
 */

import { emailService } from "./email-service";
import { Types } from "mongoose";
import Notification from "@/models/Notification";
import { publish } from "@/lib/realtime/bus";
import { sendPushToUsers } from "@/lib/push/send";

// Notification types
export enum NotificationType {
  PAYMENT_REMINDER = "payment_reminder",
  PAYMENT_OVERDUE = "payment_overdue",
  LEASE_EXPIRY = "lease_expiry",
  LEASE_RENEWAL = "lease_renewal",
  MAINTENANCE_UPDATE = "maintenance_update",
  MAINTENANCE_EMERGENCY = "maintenance_emergency",
  WELCOME = "welcome",
  ACCOUNT_ACTIVATION = "account_activation",
  PASSWORD_RESET = "password_reset",
  SYSTEM_ANNOUNCEMENT = "system_announcement",
  PROPERTY_UPDATE = "property_update",
  CONTACT_INQUIRY = "contact_inquiry",
  RENTAL_APPLICATION = "rental_application",
}

// Notification priority levels
export enum NotificationPriority {
  LOW = "low",
  NORMAL = "normal",
  HIGH = "high",
  CRITICAL = "critical",
}

/**
 * Channels a caller can switch off for one notification.
 *
 * Only the channels this service actually delivers are listed. SMS and push
 * were once fields here backed by stubs that returned a constant — push is
 * raised as part of the in-app record, and SMS has no provider — so a caller
 * setting them was configuring nothing.
 */
export interface NotificationPreferences {
  email: boolean;
  inApp: boolean;
}

// Notification data interface
export interface NotificationData {
  type: NotificationType;
  priority: NotificationPriority;
  userId: string;
  title: string;
  message: string;
  data?: Record<string, any>;
  preferences?: NotificationPreferences;
}

export class NotificationService {
  // Send immediate notification
  async sendNotification(data: NotificationData): Promise<boolean> {
    try {
      const preferences = data.preferences || { email: true, inApp: true };

      let success = true;

      // Send email notification
      if (preferences.email) {
        success = (await this.sendEmailNotification(data)) && success;
      }

      // Store the in-app record, which also raises the web-push copy.
      if (preferences.inApp) {
        success = (await this.storeInAppNotification(data)) && success;
      }

      return success;
    } catch (error) {
      console.error("Failed to send notification:", error);
      return false;
    }
  }

  // Send email notification based on type
  private async sendEmailNotification(
    data: NotificationData
  ): Promise<boolean> {
    try {
      switch (data.type) {
        case NotificationType.PAYMENT_REMINDER:
          return await this.sendPaymentReminderEmail(data);
        case NotificationType.PAYMENT_OVERDUE:
          return await this.sendPaymentOverdueEmail(data);
        case NotificationType.LEASE_EXPIRY:
          return await this.sendLeaseExpiryEmail(data);
        case NotificationType.MAINTENANCE_UPDATE:
          return await this.sendMaintenanceUpdateEmail(data);
        default:
          return await this.sendGenericEmail(data);
      }
    } catch (error) {
      console.error("Failed to send email notification:", error);
      return false;
    }
  }

  // Store the in-app notification record
  private async storeInAppNotification(
    data: NotificationData
  ): Promise<boolean> {
    try {
      let userId = data.userId as unknown as Types.ObjectId;

      if (typeof data.userId === "string") {
        if (!Types.ObjectId.isValid(data.userId)) {
          console.warn("Skipping in-app notification storage: invalid userId");
          return false;
        }
        userId = new Types.ObjectId(data.userId);
      }

      const title = this.resolveNotificationTitle(data);
      const message = this.resolveNotificationMessage(data);
      const actionUrl = data.data?.actionUrl;

      const created = await Notification.create({
        userId,
        title,
        message,
        type: data.type,
        priority: data.priority,
        actionUrl,
        metadata: data.data || {},
      });

      const userIdStr = String(userId);

      publish({
        type: "notification.created",
        userId: userIdStr,
        notification: {
          id: String(created._id),
          title,
          message,
          type: data.type,
          priority: data.priority,
          actionUrl,
          createdAt: created.createdAt ?? new Date(),
        },
      });

      void sendPushToUsers([userIdStr], {
        title,
        body: message.slice(0, 160),
        url: actionUrl || "/dashboard/updates?tab=notifications",
        tag: `notification-${String(created._id)}`,
      });

      return true;
    } catch (error) {
      console.error("Failed to store in-app notification:", error);
      return false;
    }
  }

  // Email notification methods
  private async sendPaymentReminderEmail(
    data: NotificationData
  ): Promise<boolean> {
    const {
      userEmail,
      userName,
      propertyName,
      rentAmount,
      dueDate,
      daysOverdue,
    } = data.data || {};
    return await emailService.sendPaymentReminder(
      userEmail,
      userName,
      propertyName,
      rentAmount,
      new Date(dueDate),
      daysOverdue || 0
    );
  }

  private async sendPaymentOverdueEmail(
    data: NotificationData
  ): Promise<boolean> {
    const {
      userEmail,
      userName,
      propertyName,
      rentAmount,
      dueDate,
      daysOverdue,
    } = data.data || {};
    return await emailService.sendPaymentReminder(
      userEmail,
      userName,
      propertyName,
      rentAmount,
      new Date(dueDate),
      daysOverdue
    );
  }

  private async sendLeaseExpiryEmail(data: NotificationData): Promise<boolean> {
    const {
      userEmail,
      userName,
      propertyName,
      expiryDate,
      daysUntilExpiry,
      isLandlord,
      tenantName,
      leaseId,
    } = data.data || {};

    // Send landlord-specific email if this is for a property owner/manager
    if (isLandlord) {
      return await emailService.sendLeaseExpiryReminderToLandlord(
        userEmail,
        userName,
        propertyName,
        tenantName,
        new Date(expiryDate),
        daysUntilExpiry,
        leaseId
      );
    }

    // Send tenant-specific email
    return await emailService.sendLeaseExpiryReminder(
      userEmail,
      userName,
      propertyName,
      new Date(expiryDate),
      daysUntilExpiry
    );
  }

  private async sendMaintenanceUpdateEmail(
    data: NotificationData
  ): Promise<boolean> {
    const {
      userEmail,
      userName,
      requestId,
      propertyName,
      status,
      description,
      notes,
    } = data.data || {};
    return await emailService.sendMaintenanceUpdate(
      userEmail,
      userName,
      requestId,
      propertyName,
      status,
      description,
      notes
    );
  }

  private async sendGenericEmail(data: NotificationData): Promise<boolean> {
    const { userEmail, userName } = data.data || {};
    return await emailService.sendNotification(
      userEmail,
      userName,
      data.title,
      data.message
    );
  }

  private resolveNotificationTitle(data: NotificationData): string {
    if (data.title?.trim()) {
      return data.title;
    }

    const fallbackTitle =
      typeof data.data?.title === "string" && data.data.title.trim()
        ? data.data.title
        : null;

    if (fallbackTitle) {
      return fallbackTitle;
    }

    switch (data.type) {
      case NotificationType.PAYMENT_REMINDER:
        return "Upcoming payment reminder";
      case NotificationType.PAYMENT_OVERDUE:
        return "Payment is overdue";
      case NotificationType.LEASE_EXPIRY:
        return "Lease expiration notice";
      case NotificationType.MAINTENANCE_UPDATE:
        return "Maintenance request update";
      case NotificationType.MAINTENANCE_EMERGENCY:
        return "Emergency maintenance alert";
      case NotificationType.SYSTEM_ANNOUNCEMENT:
        return "System announcement";
      default:
        return "New notification";
    }
  }

  private resolveNotificationMessage(data: NotificationData): string {
    if (data.message?.trim()) {
      return data.message;
    }

    const fallbackMessage =
      typeof data.data?.message === "string" && data.data.message.trim()
        ? data.data.message
        : null;

    if (fallbackMessage) {
      return fallbackMessage;
    }

    switch (data.type) {
      case NotificationType.PAYMENT_REMINDER:
        return "You have an upcoming payment due soon.";
      case NotificationType.PAYMENT_OVERDUE:
        return "A payment is overdue. Please review and take action.";
      case NotificationType.LEASE_EXPIRY:
        return "A lease is approaching its expiration date.";
      case NotificationType.MAINTENANCE_UPDATE:
        return "There is an update on one of your maintenance requests.";
      case NotificationType.MAINTENANCE_EMERGENCY:
        return "An emergency maintenance request has been logged.";
      case NotificationType.SYSTEM_ANNOUNCEMENT:
        return "A new system announcement is available.";
      default:
        return "You have a new notification.";
    }
  }
}

// Create singleton instance
export const notificationService = new NotificationService();
