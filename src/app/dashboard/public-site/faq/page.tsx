"use client";

/**
 * PropertyPro - /dashboard/public-site/faq
 *
 * The form itself lives in components/public-site so the route file stays a
 * routing concern, the same split the other editors in this module use.
 */

import { FaqEditor } from "@/components/public-site/faq-editor";

export default function PublicSiteFaqPage() {
  return <FaqEditor />;
}
