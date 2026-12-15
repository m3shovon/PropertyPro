"use client";

/**
 * PropertyPro - /dashboard/public-site/navigation
 *
 * The form itself lives in components/public-site so the route file stays a
 * routing concern, the same split the other editors in this module use.
 */

import { NavigationEditor } from "@/components/public-site/navigation-editor";

export default function PublicSiteNavigationPage() {
  return <NavigationEditor />;
}
