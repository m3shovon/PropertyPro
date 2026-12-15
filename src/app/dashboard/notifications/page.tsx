import { redirect } from "next/navigation";

// Notifications and announcements now live side by side under /dashboard/updates.
// This route stays so older links — emails, push payloads, stored actionUrls —
// still land on the right tab.
export default function NotificationsRedirectPage() {
  redirect("/dashboard/updates?tab=notifications");
}
