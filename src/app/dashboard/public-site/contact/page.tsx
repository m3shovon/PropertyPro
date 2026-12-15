"use client";

/**
 * PropertyPro - /dashboard/public-site/contact
 *
 * Route shell only; the form lives in the editor component. Access is already
 * settled by the module layout, so there is nothing to guard here.
 */

import { ContactEditor } from "@/components/public-site/contact-editor";

export default function PublicSiteContactPage() {
  return <ContactEditor />;
}
