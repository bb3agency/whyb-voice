import type { ConfigField, ConfigGroup, ConfigList, ConfigTopic } from "@/lib/api/opsConfig";

import { displayValue } from "./configControl";
import { storedIsIgnored } from "./configField";

/**
 * Where each platform setting is shown, and how the page finds one.
 *
 * THE SERVER DECIDES THE ARRANGEMENT. `GET /v1/ops/config` serves the groups, their topics and the
 * settings in the page's own order (`apps/api/ops/config_page.json`), so a setting's topic, heading
 * and words have one definition. This module only finds things in what was served: it holds no
 * setting's key and no topic's name but the one below.
 */

/** The page's route; `configHref` is the one way any other screen links into it. */
export const CONFIG_ROUTE = "/admin/ops/config";

/** The page of what clients can use, where the settings of a feature are. */
export const FEATURES_ROUTE = "/admin/ops/features";

/** The panel that holds the keys our services sign in with, on a permission of its own. */
export const KEYS_PANEL = "keys";

/**
 * The one row offered when the settings could not be read, or may not be by this session: the keys
 * have their own permission and their own read, so they stay within reach.
 */
export const KEYS_ALONE: ConfigTopic = {
  id: "keys",
  label: "Keys",
  line: "What our services sign in with. A saved key is never shown",
  panels: [KEYS_PANEL],
  switch: null,
  shows: null,
  warning: null,
  found_by: [],
  was: ["credentials"],
};

/** Every topic, in the order the page shows them. */
export function topicsOf(config: ConfigList | undefined): ConfigTopic[] {
  return config ? servedGroups(config).flatMap((group) => group.topics) : [KEYS_ALONE];
}

/** Where a setting lands when the server named a topic it did not serve. */
const UNPLACED: ConfigGroup = {
  id: "unplaced",
  label: "Other",
  note: null,
  topics: [
    {
      id: "unplaced",
      label: "Not sorted yet",
      line: "Settings this page could not place",
      panels: [],
      switch: null,
      shows: null,
      warning: null,
      found_by: [],
      was: [],
    },
  ],
};

/** A setting of the Client features page alone: it has no topic here. */
const isElsewhere = (field: ConfigField) => Boolean(field.feature);

/** The served groups, plus "Other" when a setting's topic was not served, so none can be missing. */
export function servedGroups(config: ConfigList): ConfigGroup[] {
  const ids = new Set(config.groups.flatMap((group) => group.topics.map((topic) => topic.id)));
  const lost = config.fields.some((field) => !isElsewhere(field) && !ids.has(field.topic ?? ""));
  return lost ? [...config.groups, UNPLACED] : config.groups;
}

/** The settings of one topic, in the order the server sent them. */
export function fieldsIn(topic: Pick<ConfigTopic, "id">, config: ConfigList): ConfigField[] {
  const here = config.fields.filter((field) => !isElsewhere(field));
  if (topic.id !== UNPLACED.id) return here.filter((field) => field.topic === topic.id);
  const ids = new Set(config.groups.flatMap((group) => group.topics.map((each) => each.id)));
  return here.filter((field) => !ids.has(field.topic ?? ""));
}

/** Settings that stand under one small heading, or under none. */
export interface FieldGroup {
  heading: string | null;
  fields: ConfigField[];
}

/** One topic's settings under their headings, in the served order, with the fine tuning set apart. */
export function groupFields(fields: readonly ConfigField[]): { groups: FieldGroup[]; fine: ConfigField[] } {
  const groups: FieldGroup[] = [];
  for (const field of fields) {
    if (field.fine) continue;
    const here = groups.find((group) => group.heading === field.heading);
    if (here) here.fields.push(field);
    else groups.push({ heading: field.heading, fields: [field] });
  }
  return { groups, fine: fields.filter((field) => field.fine) };
}

/**
 * Does the value in force differ from the built-in default? A field with no default has
 * nothing to differ from. Compared as the server serialised both, so `"6.00"` is never
 * parsed into a float to be compared (hard rule 7).
 */
export function differsFromDefault(field: ConfigField): boolean {
  if (!field.has_default) return false;
  return JSON.stringify(field.value) !== JSON.stringify(field.default);
}

/** Nothing is stored and there is no default to fall back on, so the value in force is none. */
export function isUnset(field: ConfigField): boolean {
  return field.value === null || field.value === "";
}

/** How many of these have no value, of the ones the call service in use reads, and how many hold a dead choice. */
export function lacking(fields: readonly ConfigField[]): { unset: number; dead: number } {
  return {
    unset: fields.filter((field) => field.used_by_current_engine && isUnset(field)).length,
    dead: fields.filter(storedIsIgnored).length,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Links into the page
 * ──────────────────────────────────────────────────────────────────────────── */

/** What a link opens the page on. Where it stands there is the page's own business. */
export type ConfigPlace = { topic: string } | { panel: string } | { credential: string } | { setting: string };

/**
 * A link to one topic, panel, key or setting: the page opens the topic that holds it, scrolls to it
 * and outlines it. It names the thing and never where it is, so moving a setting breaks no link.
 */
export function configHref(place: ConfigPlace): string {
  return `${CONFIG_ROUTE}?${new URLSearchParams({ ...place }).toString()}`;
}

/** A link to one setting of the Client features page: its row, or the drawer that holds it. */
export function featureHref(key: string): string {
  return `${FEATURES_ROUTE}?${new URLSearchParams({ setting: key }).toString()}`;
}

/**
 * A link to one setting or key by its name alone, for a caller that was told which one is missing
 * and not which of the two it is. The page turns it into the place's own link once it has the list.
 */
export function configFindHref(key: string): string {
  return `${CONFIG_ROUTE}?${new URLSearchParams({ find: key }).toString()}`;
}

/** Where a name asked for by `configFindHref` is: its setting, or else its row under Keys. */
export function foundHref(key: string, config: ConfigList): string {
  const field = config.fields.find((each) => each.key === key);
  if (!field) return configHref({ credential: key });
  return isElsewhere(field) ? featureHref(key) : configHref({ setting: key });
}

type Params = { get(name: string): string | null };

/** The topic a link opens, and the place in it to go to; null where the link names nothing here. */
export interface Landing {
  topic: string;
  anchor: string | null;
}

/**
 * What a link asks for. `section` is the name such a link had before the topics, and a topic says
 * which of those names it answers to. The setting, panel or key is believed over the section beside
 * it, because the section it was in then may not be the topic it is in now.
 */
export function landingOf(params: Params, config: ConfigList | undefined): Landing | null {
  const topics = topicsOf(config);
  const holding = (panel: string) => topics.find((topic) => topic.panels.includes(panel));
  const credential = params.get("credential");
  if (credential) return landed(holding(KEYS_PANEL), credentialAnchor(credential));
  const panel = params.get("panel");
  if (panel) return landed(holding(panel), panelAnchor(panel));
  const setting = params.get("setting");
  if (setting && config) {
    const field = config.fields.find((each) => each.key === setting);
    const topic = field && topics.find((each) => fieldsIn(each, config).includes(field));
    return landed(topic, settingAnchor(setting));
  }
  const name = params.get("topic") ?? params.get("section");
  return landed(
    topics.find((topic) => topic.id === name || (name !== null && topic.was.includes(name))),
    null,
  );
}

function landed(topic: ConfigTopic | undefined, anchor: string | null): Landing | null {
  return topic ? { topic: topic.id, anchor } : null;
}

/** The DOM id of a served panel's wrapper. */
export function panelAnchor(panel: string): string {
  return `config-panel-${panel}`;
}

/** The DOM id of one key's row. */
export function credentialAnchor(key: string): string {
  return `credential-${key}`;
}

/** The DOM id of a topic's row on the page. */
export function topicAnchor(topic: string): string {
  return `config-topic-${topic}`;
}

/** The DOM id of one setting's row. */
export function settingAnchor(key: string): string {
  return `config-setting-${key}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Finding a setting, a topic or a key
 * ──────────────────────────────────────────────────────────────────────────── */

export interface ConfigFilter {
  query: string;
  changedOnly: boolean;
  /** Only the settings the call service in use reads that have no value in force. */
  unsetOnly?: boolean;
}

export function isFiltering(filter: ConfigFilter): boolean {
  return filter.query.trim() !== "" || filter.changedOnly || filter.unsetOnly === true;
}

const wordsIn = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

function holdsAll(words: readonly string[], parts: readonly (string | null)[]): boolean {
  const haystack = parts.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Every word of the query must appear in the setting's names, old and new, its key, words or value. */
export function matchesFilter(field: ConfigField, filter: ConfigFilter, place: string): boolean {
  if (filter.changedOnly && !differsFromDefault(field)) return false;
  if (filter.unsetOnly && !(isUnset(field) && field.used_by_current_engine)) return false;
  return holdsAll(wordsIn(filter.query), [
    field.label,
    field.was,
    field.key,
    field.key.replace(/_/g, " "),
    field.env_var,
    field.description,
    field.heading,
    place,
    displayValue(field, field.value),
    field.value === null ? "" : String(field.value),
  ]);
}

/** The settings of the Client features page that a search here matches. */
export function featuresFound(config: ConfigList, filter: ConfigFilter): ConfigField[] {
  return config.fields.filter((field) => isElsewhere(field) && matchesFilter(field, filter, "Client features"));
}

/** One topic that holds something the search found. */
export interface Found {
  topic: ConfigTopic;
  /** The name of the card it stands in. */
  group: string;
  fields: ConfigField[];
  /** Names of keys found, never their values. */
  keys: string[];
}

/**
 * What a search finds, topic by topic in the page's order. A topic is found by its name, its line,
 * the other words a person may use for it and what its panels list (`listed`: model names, say);
 * those have no value of their own, so a filter on values leaves them out. `keys` is null when this
 * session may not read the keys: the topic is still found, and no key's name is.
 */
export function searchPage(
  config: ConfigList,
  filter: ConfigFilter,
  keys: readonly string[] | null,
  listed: Readonly<Record<string, readonly string[]>> = {},
): Found[] {
  const words = wordsIn(filter.query);
  const byName = words.length > 0 && !filter.changedOnly && !filter.unsetOnly;
  return servedGroups(config).flatMap((group) =>
    group.topics.flatMap((topic): Found[] => {
      const place = `${topic.label} ${group.label}`;
      const fields = fieldsIn(topic, config).filter((field) => matchesFilter(field, filter, place));
      const held = byName && topic.panels.includes(KEYS_PANEL) ? (keys ?? []) : [];
      const found = held.filter((key) => holdsAll(words, [key, key.replace(/_/g, " ")]));
      const named =
        byName &&
        holdsAll(words, [
          place,
          topic.line,
          ...topic.found_by,
          ...topic.was.map((name) => name.replace(/-/g, " ")),
          ...topic.panels.flatMap((panel) => listed[panel] ?? []),
        ]);
      return named || fields.length + found.length > 0
        ? [{ topic, group: group.label, fields, keys: found }]
        : [];
    }),
  );
}
