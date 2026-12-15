"use client";

/**
 * PropertyPro - /dashboard/public-site/properties
 *
 * Route shell only. The form lives in a component so the editor can be pulled
 * into a preview or a tabbed layout later without a route move, which is the
 * same split the rest of the module uses.
 */

import { PropertiesEditor } from "@/components/public-site/properties-editor";

export default function PublicSitePropertiesPage() {
  return <PropertiesEditor />;
}
