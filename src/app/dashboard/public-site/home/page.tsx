"use client";

/**
 * PropertyPro - /dashboard/public-site/home
 *
 * The form lives in components/public-site/home-editor.tsx: it is a client
 * component either way, and keeping the route file to the mount point is what
 * lets the editor be imported by anything else (a preview, a test) without
 * dragging Next's route conventions along with it. Access is already settled by
 * the module layout, so there is nothing to check here.
 */

import { PublicSiteHomeEditor } from "@/components/public-site/home-editor";

export default function PublicSiteHomePage() {
  return <PublicSiteHomeEditor />;
}
