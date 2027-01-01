import { Globe, Inbox, Webhook, type LucideIcon } from "lucide-react";

import { formatIST } from "@/components/ui";
import type { LeadSource } from "@/lib/api/leadSources";
import { wordsFor } from "@/lib/plainWords";

/** What a client calls each `inbound_webhooks.source`. The API's enum is the contract;
 *  this is the only place it is turned into English. */
const SOURCE_LABELS: Record<string, string> = {
  website_form: "Website form",
  google_form: "Google Form",
  meta_lead_ads: "Meta Lead Ads (Facebook / Instagram)",
  zoho: "Zoho",
  sheets: "Google Sheets",
  custom: "Something else",
  indiamart: "IndiaMART",
  "99acres": "99acres",
  magicbricks: "MagicBricks",
  housing: "Housing.com",
  leadsquared: "LeadSquared",
};

/** The order the picker offers them in: the two most clients use, then the rest. */
export const CREATABLE_SOURCES = [
  "website_form",
  "meta_lead_ads",
  "zoho",
  "sheets",
  "custom",
] as const;

/**
 * Senders that post to an address and cannot add our header (D-942). Their secret rides
 * in the address itself, which is shown once; `ingest/portals.py` holds each one's preset
 * field names, so the add form asks nothing about fields for them.
 */
export const PUSH_SOURCES = ["indiamart", "99acres", "magicbricks", "housing", "leadsquared"] as const;
export type PushSource = (typeof PUSH_SOURCES)[number];

export const isPushSource = (source: string): source is PushSource =>
  (PUSH_SOURCES as readonly string[]).includes(source);

/** The secret is inside the address this source is given, so a new one is a new address to paste. */
export const secretInAddress = (source: Pick<LeadSource, "source" | "entry_kind">): boolean =>
  isPushSource(source.source) || source.entry_kind === "address";

/** A Google Form is read from its sheet: it has no address and no secret. */
export const readFromSheet = (source: Pick<LeadSource, "entry_kind">): boolean => source.entry_kind === "sheet";

/** Portals whose push an account manager switches on, rather than a screen the client uses. */
export const ACCOUNT_MANAGER_PORTALS: readonly string[] = ["99acres", "magicbricks", "housing"];

/**
 * Senders whose payload shape is the vendor's own documented, fixed one: the preset reads it
 * and there are no field names to change. The account-manager portals are not among them —
 * their preset is the list we publish and ask the manager to send (OPERATIONS gate A-14), so
 * a manager who sends other names is the case their editor stays for.
 */
export const FIXED_FIELD_SOURCES: readonly string[] = ["indiamart", "leadsquared"];

export const hasFixedFields = (source: string): boolean => FIXED_FIELD_SOURCES.includes(source);

/** The row menu's words for the drawer that holds the field names (and what the form is). */
export function fieldsMenuLabel(source: string): string {
  if (hasFixedFields(source)) return "Who they are";
  if (ACCOUNT_MANAGER_PORTALS.includes(source)) {
    return "Adjust field names (if your manager sends others)";
  }
  return "Change field names";
}

export const sourceLabel = (source: string) => wordsFor(SOURCE_LABELS, source);

/** The one kind with its own receiver, its own secret and its own setup. */
export const META_SOURCE = "meta_lead_ads" as const;

/**
 * A Meta source nobody has told which question asks permission to call. Filling in an ad's form is
 * not agreeing to a call, so the server saves every lead of it and calls none
 * (`ingest_lead(require_form_consent=True)`), whatever else is switched on.
 */
export function savesWithoutCalling(source: Pick<LeadSource, "source" | "mapping">): boolean {
  return source.source === META_SOURCE && !source.mapping?.consent_field;
}

/** Every other header-authenticated kind posts to the shared-secret webhook receiver. */
export type WebhookKind = Exclude<(typeof CREATABLE_SOURCES)[number], typeof META_SOURCE>;
export const WEBHOOK_KINDS = CREATABLE_SOURCES.filter((kind): kind is WebhookKind => kind !== META_SOURCE);

/** The service whose logo stands beside a lead source's name, or null for a generic icon. */
export function sourceLogo(source: string): string | null {
  switch (source) {
    case META_SOURCE:
    case "meta":
      return "meta_cloud";
    case "zoho":
      return "zoho_crm";
    case "sheets":
      return "google_sheets";
    default:
      return null;
  }
}

/** The line icon for a source with no logo of its own, one per kind so the kinds tell apart. */
export function sourceIcon(source: string): LucideIcon {
  if (source === "website_form" || source === "google_form" || source === "webhook") return Globe;
  return isPushSource(source) || source === "push" ? Inbox : Webhook;
}

/**
 * "added 12 Dec, 2:30 pm" for a source whose kind the business has twice, by its id: three rows that
 * all read "Website form" say nothing. Nothing for a kind there is one of.
 */
export function addedWords(sources: readonly LeadSource[] | undefined): (id: string) => string | null {
  return (id) => {
    const source = sources?.find((item) => item.id === id);
    if (!source || !sources?.some((other) => other.id !== id && other.source === source.source)) return null;
    return `added ${formatIST(source.created_at)}`;
  };
}
