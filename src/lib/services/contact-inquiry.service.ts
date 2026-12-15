/**
 * PropertyPro - Contact Inquiry Service
 *
 * Owns everything that happens around a public contact-form submission:
 * storing it, telling staff about it, acknowledging it to the sender, and
 * sending staff replies back out by email.
 *
 * Route handlers stay thin on purpose — the fan-out below is the part that
 * must behave identically no matter which entry point triggers it.
 */

import { Types } from "mongoose";
import { ContactInquiry, User } from "@/models";
import { InquiryStatus, InquiryTopic, UserRole } from "@/types";
import type { IContactInquiry } from "@/types";
import { emailService } from "@/lib/email-service";
import {
  notificationService,
  NotificationType,
  NotificationPriority,
} from "@/lib/notification-service";

/**
 * Inquiries are prospect-facing work, so the grant follows the people who
 * already handle prospects: system staff, plus custom roles carrying any of
 * the lead-handling permissions. Tenants never qualify.
 */
export const INQUIRY_ACCESS = {
  roles: [UserRole.ADMIN, UserRole.MANAGER],
  permissions: [
    "application_processing",
    "tenant_management",
    "public_site_management",
  ],
  match: "any" as const,
};

export const INQUIRY_TOPIC_LABELS: Record<InquiryTopic, string> = {
  [InquiryTopic.GENERAL]: "General inquiry",
  [InquiryTopic.TOUR]: "Booking a tour",
  [InquiryTopic.APPLICATION]: "Application help",
  [InquiryTopic.MAINTENANCE]: "Maintenance question",
  [InquiryTopic.PARTNERSHIP]: "Partnership",
};

export function inquiryTopicLabel(topic: string): string {
  return (
    INQUIRY_TOPIC_LABELS[topic as InquiryTopic] ??
    INQUIRY_TOPIC_LABELS[InquiryTopic.GENERAL]
  );
}

export function inquiryFullName(inquiry: {
  firstName: string;
  lastName: string;
}): string {
  return `${inquiry.firstName} ${inquiry.lastName}`.trim();
}

export interface ContactInquiryInput {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  topic: InquiryTopic;
  propertyRef?: string;
  propertyLabel?: string;
  message: string;
}

export interface ContactInquiryMeta {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Staff who should hear about a new inquiry: every active admin and manager.
 * Custom roles are matched on their base role, which is what the rest of the
 * dashboard treats as "company staff".
 */
async function findNotifiableStaff() {
  return User.find({
    role: { $in: [UserRole.ADMIN, UserRole.MANAGER] },
    isActive: true,
    deletedAt: null,
  })
    .select("_id firstName lastName email")
    .lean();
}

/**
 * Notify staff in-app (which also raises push + the realtime bell update) and
 * by email. Delivery failures are logged, never thrown: an SMTP outage must
 * not cost us the submission itself.
 */
async function notifyStaffOfInquiry(inquiry: IContactInquiry): Promise<void> {
  const staff = await findNotifiableStaff();
  if (staff.length === 0) {
    return;
  }

  const senderName = inquiryFullName(inquiry);
  const topicLabel = inquiryTopicLabel(inquiry.topic);
  const inquiryId = inquiry._id.toString();
  const preview =
    inquiry.message.length > 160
      ? `${inquiry.message.slice(0, 157)}...`
      : inquiry.message;

  await Promise.all(
    staff.map(async (member: any) => {
      const memberName =
        `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim() || "there";

      try {
        await notificationService.sendNotification({
          type: NotificationType.CONTACT_INQUIRY,
          priority: NotificationPriority.HIGH,
          userId: String(member._id),
          title: `New inquiry from ${senderName}`,
          message: `${topicLabel} — ${preview}`,
          // The email below carries the full message; the generic notification
          // email would only repeat a worse version of it.
          preferences: { email: false, inApp: true },
          data: {
            actionUrl: `/dashboard/inquiries/${inquiryId}`,
            inquiryId,
            referenceNumber: inquiry.referenceNumber,
          },
        });
      } catch (error) {
        console.error("Failed to raise inquiry notification:", error);
      }

      if (!member.email) {
        return;
      }

      try {
        await emailService.sendContactInquiryAlert({
          to: member.email,
          staffName: memberName,
          referenceNumber: inquiry.referenceNumber,
          inquiryId,
          senderName,
          senderEmail: inquiry.email,
          senderPhone: inquiry.phone,
          topicLabel,
          message: inquiry.message,
          propertyLabel: inquiry.propertyLabel,
        });
      } catch (error) {
        console.error("Failed to email inquiry alert:", error);
      }
    })
  );
}

async function acknowledgeSender(inquiry: IContactInquiry): Promise<void> {
  try {
    await emailService.sendContactInquiryAcknowledgement({
      to: inquiry.email,
      firstName: inquiry.firstName,
      referenceNumber: inquiry.referenceNumber,
      topicLabel: inquiryTopicLabel(inquiry.topic),
      message: inquiry.message,
      propertyLabel: inquiry.propertyLabel,
    });
  } catch (error) {
    console.error("Failed to send inquiry acknowledgement:", error);
  }
}

/**
 * Store a public submission and run the notification fan-out.
 *
 * The record is saved first and the emails are awaited afterwards, so a
 * failed send can never roll back an inquiry a prospect believes they sent.
 */
export async function createContactInquiry(
  input: ContactInquiryInput,
  meta: ContactInquiryMeta = {}
): Promise<IContactInquiry> {
  const inquiry = await ContactInquiry.create({
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone || undefined,
    topic: input.topic,
    propertyRef: input.propertyRef || undefined,
    propertyLabel: input.propertyLabel || undefined,
    message: input.message,
    status: InquiryStatus.NEW,
    source: "contact_form",
    meta: {
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent?.slice(0, 500),
    },
  });

  await Promise.all([acknowledgeSender(inquiry), notifyStaffOfInquiry(inquiry)]);

  return inquiry;
}

export interface InquiryReplyResult {
  inquiry: IContactInquiry;
  emailDelivered: boolean;
}

/**
 * Append a staff reply and email it to the sender.
 *
 * The reply is recorded whether or not the email leaves the building — the
 * caller surfaces `emailDelivered` so staff know to follow up by hand.
 */
export async function replyToContactInquiry(params: {
  inquiry: IContactInquiry;
  message: string;
  staff: { id: string; name: string; email?: string };
}): Promise<InquiryReplyResult> {
  const { inquiry, message, staff } = params;

  let emailDelivered = false;
  try {
    emailDelivered = await emailService.sendContactInquiryReply({
      to: inquiry.email,
      firstName: inquiry.firstName,
      referenceNumber: inquiry.referenceNumber,
      replyMessage: message,
      originalMessage: inquiry.message,
      staffName: staff.name,
      staffEmail: staff.email,
    });
  } catch (error) {
    console.error("Failed to email inquiry reply:", error);
  }

  inquiry.replies.push({
    userId: new Types.ObjectId(staff.id),
    message,
    emailDelivered,
  });
  inquiry.lastRepliedAt = new Date();

  // A closed inquiry that gets another reply is active again; spam stays spam.
  if (inquiry.status !== InquiryStatus.SPAM) {
    inquiry.status = InquiryStatus.REPLIED;
  }
  if (!inquiry.readAt) {
    inquiry.readAt = new Date();
  }

  await inquiry.save();

  return { inquiry, emailDelivered };
}
