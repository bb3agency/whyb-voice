import type { ReactNode } from "react";
import {
  Activity,
  AudioLines,
  Bell,
  BookOpen,
  BrainCircuit,
  Ellipsis,
  Gauge,
  Globe,
  IndianRupee,
  KeyRound,
  Mic,
  Phone,
  Plug,
  Scale,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import { Wrong } from "@/app/admin/ops/ToolFold";
import type { FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { formatCount, formatCountOf, type NoticeTone } from "@/components/ui";
import type { ConfigField } from "@/lib/api/opsConfig";
import { lookup } from "@/lib/lookup";

import { displayValue } from "./configControl";
import { storedIsIgnored } from "./configField";
import { isUnset } from "./configSections";

type Fields = (key: string) => ConfigField | undefined;

/** How one section looks as a row. The section, its settings and its hint are the server's. */
type Look = {
  icon: LucideIcon;
  tone: FoldTone;
  /** What it holds now, from its own settings. Undefined where this deployment does not serve them. */
  says?: (field: Fields) => ReactNode;
};

/** A setting's value in the words its own row uses, or nothing when it is not served or not set. */
function words(field: ConfigField | undefined): string | undefined {
  return field === undefined || isUnset(field) ? undefined : displayValue(field, field.value);
}

/** The names of those that are set, in this order: "Standard, Plus, Pro". */
function named(field: Fields, names: readonly (readonly [key: string, name: string])[]): string | undefined {
  const known = names.filter(([key]) => field(key) !== undefined);
  if (known.length === 0) return undefined;
  const set = known.filter(([key]) => words(field(key)) !== undefined).map(([, name]) => name);
  return set.length === 0 ? "None set up" : set.join(", ");
}

const LOOKS: Record<string, Look> = {
  "voice-engine": { icon: AudioLines, tone: "script", says: (field) => words(field("engine")) },
  "public-lookups": { icon: Globe, tone: "people", says: (field) => words(field("public_lookup_enabled")) },
  telephony: { icon: Phone, tone: "people", says: (field) => words(field("number_provider")) },
  "calling-limits": {
    icon: Gauge,
    tone: "task",
    says: (field) => {
      const most = field("campaign_max_concurrency")?.value;
      return typeof most === "number" ? `${formatCountOf(most, "call")} at once per campaign` : undefined;
    },
  },
  "language-models": {
    icon: BrainCircuit,
    tone: "script",
    says: (field) =>
      named(field, [
        ["llm_tier_standard_model", "Standard"],
        ["llm_tier_plus_model", "Plus"],
        ["llm_tier_pro_model", "Pro"],
      ]),
  },
  speech: { icon: Mic, tone: "agent", says: (field) => words(field("default_agent_language")) },
  knowledge: { icon: BookOpen, tone: "results", says: (field) => words(field("retrieval_provider")) },
  billing: {
    icon: IndianRupee,
    tone: "compliance",
    says: (field) => {
      const provider = words(field("payment_provider"));
      return provider && `Payments: ${provider}`;
    },
  },
  compliance: {
    icon: Scale,
    tone: "test",
    says: (field) => {
      const provider = words(field("kyc_verification_provider"));
      return provider && `Identity checks: ${provider}`;
    },
  },
  integrations: {
    icon: Plug,
    tone: "add",
    says: (field) =>
      named(field, [
        ["google_oauth_client_id", "Google"],
        ["zoho_oauth_client_id", "Zoho"],
        ["hubspot_oauth_client_id", "HubSpot"],
        ["meta_app_id", "WhatsApp"],
      ]),
  },
  notifications: {
    icon: Bell,
    tone: "people",
    says: (field) => {
      const provider = words(field("email_provider"));
      return provider && `Email: ${provider}`;
    },
  },
  healer: {
    icon: Wrench,
    tone: "agent",
    says: (field) => {
      const on = field("healer_enabled")?.value;
      return on === false ? <Wrong>Switched off</Wrong> : on === true ? "On" : undefined;
    },
  },
  security: {
    icon: ShieldCheck,
    tone: "settings",
    says: (field) => {
      if (field("first_party_auth_enabled")?.value === false) return <Wrong>Sign-in is off</Wrong>;
      const open = field("self_serve_signup_enabled")?.value;
      return open === true ? "Sign-up is open" : open === false ? "Sign-up is closed" : undefined;
    },
  },
  infrastructure: { icon: Server, tone: "details" },
  observability: { icon: Activity, tone: "results" },
  // The whole of the settings, where they could not be read or may not be.
  settings: { icon: SlidersHorizontal, tone: "settings" },
  credentials: { icon: KeyRound, tone: "compliance" },
};

const OTHER_LOOK: Look = { icon: Ellipsis, tone: "details" };

export function sectionLook(id: string): Look {
  return lookup(LOOKS, id) ?? OTHER_LOOK;
}

export type RowFacts = { value: ReactNode; chip: string | null; tone: NoticeTone; done: boolean };

/**
 * What a section's folded row says: what it holds, then what is dead or missing in it. A saved choice
 * that no longer works comes first, because the default is running in its place. "Not set" is grey: a
 * setting without a value is often one this deployment does not need.
 */
export function rowFacts(id: string, fields: readonly ConfigField[]): RowFacts {
  const held = new Map(fields.map((field) => [field.key, field]));
  const dead = fields.filter(storedIsIgnored).length;
  const unset = fields.filter((field) => field.used_by_current_engine && isUnset(field)).length;
  return {
    value: sectionLook(id).says?.((key) => held.get(key)) ?? formatCountOf(fields.length, "setting"),
    chip: dead > 0 ? `${formatCount(dead)} to reset` : unset > 0 ? `${formatCount(unset)} not set` : null,
    tone: dead > 0 ? "warn" : "neutral",
    done: dead + unset === 0 && fields.length > 0,
  };
}
