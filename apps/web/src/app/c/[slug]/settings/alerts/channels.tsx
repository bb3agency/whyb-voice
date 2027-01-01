import { Bell, Mail, Monitor, Smartphone } from "lucide-react";

import type { CardIcon } from "@/components/console/lightCards";
import { ServiceLogo } from "@/components/console/serviceLogo";
import type { AlertKindRow, AlertPreferences } from "@/lib/api/alertPreferences";
import type { Place } from "@/lib/places";

/**
 * The places an alert arrives, as the server names them (`notifications/preferences.CHANNELS`), in
 * the order they stand here. Which alerts can reach each, and which are always on, is the server's
 * answer (`AlertKindRow.cells`) and never written here.
 */
export type Channel = "bell" | "email" | "whatsapp" | "phone" | "computer";

const WhatsAppMark: CardIcon = ({ className }) => <ServiceLogo service="whatsapp" className={className} />;

export const CHANNELS: Record<Channel, { label: string; icon: CardIcon; place: Place }> = {
  bell: { label: "Bell", icon: Bell, place: "evening" },
  email: { label: "Email", icon: Mail, place: "sea" },
  whatsapp: { label: "WhatsApp", icon: WhatsAppMark, place: "garden" },
  phone: { label: "Phone", icon: Smartphone, place: "rose" },
  computer: { label: "Computer", icon: Monitor, place: "festival" },
};

export const cellOf = (row: AlertKindRow, channel: Channel) => row.cells[channel] ?? "none";

/** The alerts that can be switched on and off for one place. */
export const switchable = (prefs: AlertPreferences, channel: Channel): AlertKindRow[] =>
  prefs.kinds.filter((row) => cellOf(row, channel) === "on" || cellOf(row, channel) === "off");
