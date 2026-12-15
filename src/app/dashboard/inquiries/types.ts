/**
 * Client-side shapes for the inquiry screens — the JSON the API actually
 * returns, not the Mongoose document.
 */

import type { InquiryStatus, InquiryTopic } from "@/types";

export interface InquiryStaffRef {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  avatar?: string;
}

export interface InquiryReplyItem {
  _id?: string;
  /** Populated when the author still exists, otherwise the raw id. */
  userId: InquiryStaffRef | string;
  message: string;
  emailDelivered: boolean;
  createdAt: string;
}

export interface InquiryListItem {
  id: string;
  referenceNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  topic: InquiryTopic;
  propertyRef?: string;
  propertyLabel?: string;
  message: string;
  status: InquiryStatus;
  source: string;
  assignedUser?: InquiryStaffRef | null;
  replies: InquiryReplyItem[];
  readAt?: string | null;
  lastRepliedAt?: string;
  closedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InquiryStats {
  total: number;
  new: number;
  inProgress: number;
  replied: number;
  closed: number;
  spam: number;
}
