import { permanentRedirect } from "next/navigation";

export default function AppearanceSettingsRedirect() {
  permanentRedirect("/dashboard/settings/branding");
}
