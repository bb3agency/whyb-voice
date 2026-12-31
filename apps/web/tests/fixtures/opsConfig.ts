import type { ConfigControl, ConfigField, ConfigGroup } from "@/lib/api/opsConfig";

import PAGE from "../../../api/ops/config_page.json";

/** One setting's entry in the server's own arrangement of the page. */
interface PageSetting {
  key: string;
  label: string;
  description: string;
  details?: string;
  heading?: string;
  fine?: boolean;
  was?: string;
}

interface PageTopic {
  id: string;
  label: string;
  line: string;
  panels?: string[];
  switch?: string;
  shows?: string;
  warn?: { key: string; when: boolean; says: string };
  found_by?: string[];
  was?: string[];
  settings: PageSetting[];
}

const PAGE_GROUPS: { id: string; label: string; note?: string; topics: PageTopic[] }[] = PAGE.groups;

/** The groups `GET /v1/ops/config` serves, from the file it serves them from: the layout an admin sees. */
export const OPS_CONFIG_GROUPS: ConfigGroup[] = PAGE_GROUPS.map((group) => ({
  id: group.id,
  label: group.label,
  note: group.note ?? null,
  topics: group.topics.map((topic) => ({
    id: topic.id,
    label: topic.label,
    line: topic.line,
    panels: topic.panels ?? [],
    switch: topic.switch ?? null,
    shows: topic.shows ?? null,
    warning: topic.warn ?? null,
    found_by: topic.found_by ?? [],
    was: topic.was ?? [],
  })),
}));

/** Every setting of the page as the server serves it, a plain text box each, in the page's order. */
export const OPS_CONFIG_FIELDS: ConfigField[] = PAGE_GROUPS.flatMap((group) =>
  group.topics.flatMap((topic) =>
    topic.settings.map((setting) => {
      const flag = setting.key === topic.switch;
      return {
        key: setting.key,
        env_var: setting.key.toUpperCase(),
        label: setting.label,
        description: setting.description,
        details: setting.details ?? null,
        was: setting.was ?? null,
        topic: topic.id,
        heading: setting.heading ?? null,
        fine: setting.fine ?? false,
        feature: null,
        value: flag ? true : `value of ${setting.key}`,
        default: flag ? true : null,
        source: "default",
        has_default: true,
        kind: flag ? "boolean" : "string",
        options: [],
        nullable: true,
        control: control(flag ? "switch" : "text"),
        engine_scope: null,
        used_by_current_engine: true,
        editable: true,
        applies: "live",
        caveat: null,
        etag: '"0"',
        updated_by: null,
        updated_at: null,
        note: null,
      };
    }),
  ),
);

/** The served half of a field that is about placement and wording, for the default fixture. */
export const SELF_SERVE_PRICE_META: Pick<
  ConfigField,
  | "nullable"
  | "label"
  | "description"
  | "details"
  | "was"
  | "topic"
  | "heading"
  | "fine"
  | "engine_scope"
  | "used_by_current_engine"
  | "control"
> = {
  nullable: false,
  label: "Self-serve price per minute",
  description: "The self-serve list price per calling minute.",
  details: null,
  was: null,
  topic: "prices",
  heading: null,
  fine: false,
  engine_scope: null,
  used_by_current_engine: true,
  control: control("money_inr", {
    unit: "per minute",
    minimum: "0",
    minimum_exclusive: true,
    maximum: "10000",
    step: "0.01",
    risk: "high",
    risk_reason: "Every self-serve client is charged this price.",
  }),
};

/** Placement and wording for another key, in one call. */
export function placed(topic: string, label: string): Pick<ConfigField, "topic" | "label"> {
  return { topic, label };
}

/**
 * A served `control` (`apps/api/ops/config_controls.py`): the kind, and whatever a test
 * needs to differ from an unbounded, standard-risk control.
 */
export function control(kind: string, over: Partial<ConfigControl> = {}): ConfigControl {
  return {
    kind,
    unit: null,
    minimum: null,
    minimum_exclusive: false,
    maximum: null,
    step: null,
    min_length: null,
    max_length: null,
    pattern: null,
    placeholder: null,
    help: null,
    source: null,
    multiple: false,
    risk: "standard",
    risk_reason: null,
    ...over,
  };
}

/** One option as the server serves it, labelled. */
export function option(value: string, label: string = value, over: Partial<{ hint: string | null; provider: string | null; unavailable_reason: string | null }> = {}) {
  return { value, label, hint: null, provider: null, unavailable_reason: null, ...over };
}
