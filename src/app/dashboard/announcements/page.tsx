import { redirect } from "next/navigation";

// See the notifications route: both lists are merged into /dashboard/updates,
// and this stub keeps existing announcement links working.
export default function AnnouncementsRedirectPage() {
  redirect("/dashboard/updates?tab=announcements");
}
