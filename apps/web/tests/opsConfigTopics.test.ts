import { describe, expect, it } from "vitest";

import {
  configHref,
  differsFromDefault,
  fieldsIn,
  foundHref,
  groupFields,
  landingOf,
  matchesFilter,
  searchPage,
  servedGroups,
  topicsOf,
} from "@/app/admin/ops/config/configTopics";
import { displayValue, hourText, hoursOf, validateDraft, valueOf } from "@/app/admin/ops/config/configControl";
import { groupCredentials } from "@/app/admin/ops/credentialGroups";
import type { ConfigField, ConfigList } from "@/lib/api/opsConfig";

import { OPS_CONFIG_FIELDS, OPS_CONFIG_GROUPS, SELF_SERVE_PRICE_META, control, placed } from "./fixtures/opsConfig";

/**
 * The arithmetic behind the platform configuration screen, without a render: where a
 * setting is placed, and what search finds. How a value is shown and edited is
 * `opsConfigControl.test.ts`.
 */

function field(over: Partial<ConfigField> = {}): ConfigField {
  return {
    key: "self_serve_inr_per_min",
    env_var: "SELF_SERVE_INR_PER_MIN",
    value: "4.00",
    source: "default",
    default: "4.00",
    has_default: true,
    feature: null,
    kind: "decimal",
    options: [],
    editable: true,
    applies: "live",
    caveat: null,
    etag: '"0"',
    updated_by: null,
    updated_at: null,
    note: null,
    ...SELF_SERVE_PRICE_META,
    ...over,
  };
}

function list(fields: ConfigField[]): ConfigList {
  return {
    fields,
    groups: OPS_CONFIG_GROUPS,
    bootstrap: [],
    config_version: 1,
    stale: false,
    never_loaded: false,
    config_changed_at: null,
  };
}

describe("placement", () => {
  it("offers the keys alone when no list was read", () => {
    expect(topicsOf(undefined).map((topic) => topic.id)).toEqual(["keys"]);
  });

  it("adds Other only when a setting names a topic that was not served", () => {
    expect(servedGroups(list([field()])).some((group) => group.id === "unplaced")).toBe(false);
    const lost = field({ key: "x", ...placed("nowhere", "X") });
    const config = list([field(), lost]);
    const other = servedGroups(config).at(-1)!;
    expect(other.id).toBe("unplaced");
    expect(fieldsIn(other.topics[0]!, config).map((each) => each.key)).toEqual(["x"]);
  });

  it("leaves out a setting of the Client features page", () => {
    const config = list([field({ feature: "bookings" })]);
    expect(topicsOf(config).flatMap((topic) => fieldsIn(topic, config))).toEqual([]);
  });

  it("puts settings under their headings in the served order, with the fine tuning apart", () => {
    const { groups, fine } = groupFields([
      field({ key: "a", heading: "To you" }),
      field({ key: "b", heading: "To clients" }),
      field({ key: "c", heading: "To you" }),
      field({ key: "d", fine: true, heading: "To you" }),
    ]);
    expect(groups.map((group) => [group.heading, group.fields.map((each) => each.key)])).toEqual([
      ["To you", ["a", "c"]],
      ["To clients", ["b"]],
    ]);
    expect(fine.map((each) => each.key)).toEqual(["d"]);
  });
});

describe("search and the filters", () => {
  const filter = (query: string) => ({ query, changedOnly: false });

  it("compares values as the server serialised them", () => {
    expect(differsFromDefault(field())).toBe(false);
    expect(differsFromDefault(field({ value: "4.50" }))).toBe(true);
    expect(differsFromDefault(field({ has_default: false, default: null }))).toBe(false);
  });

  it("matches every word against the names, key, variable, words, topic and value", () => {
    const f = field({ was: "Old list price" });
    for (const query of ["self serve", "SELF_SERVE_INR", "money 4.00", "old list price"]) {
      expect(matchesFilter(f, filter(query), "Money")).toBe(true);
    }
    expect(matchesFilter(f, filter("price carrier"), "Money")).toBe(false);
  });

  it("finds every setting by its name, the name it had before and its key", () => {
    const config = list(OPS_CONFIG_FIELDS);
    const found = (query: string) =>
      searchPage(config, filter(query), null).flatMap((each) => each.fields.map((one) => one.key));
    for (const each of OPS_CONFIG_FIELDS) {
      for (const name of [each.label, each.was, each.key]) {
        if (name !== null) expect(found(name), name).toContain(each.key);
      }
    }
  });

  it("finds the ones with no value that the call service in use reads, and not another's", () => {
    const unset = { query: "", changedOnly: false, unsetOnly: true };
    expect(matchesFilter(field({ value: null }), unset, "Money")).toBe(true);
    expect(matchesFilter(field({ value: "" }), unset, "Money")).toBe(true);
    expect(matchesFilter(field(), unset, "Money")).toBe(false);
    expect(matchesFilter(field({ value: null, used_by_current_engine: false }), unset, "Money")).toBe(false);
  });
});

describe("search beyond the settings", () => {
  const KEYS = ["sarvam_api_key", "cartesia_api_key", "gemini_api_key"];
  const MODELS = { model_pricing: ["gpt-4o-mini", "sarvam-105b", "Sarvam 105B"] };
  const find = (query: string, keys: string[] | null = KEYS) =>
    searchPage(list([field()]), { query, changedOnly: false }, keys, MODELS);
  const topics = (query: string, keys: string[] | null = KEYS) => find(query, keys).map(({ topic }) => topic.id);

  it("finds both the Sarvam key and the Sarvam 105B price for 'sarvam'", () => {
    expect(topics("sarvam")).toEqual(["ai-prices", "keys"]);
    expect(find("sarvam").at(-1)?.keys).toEqual(["sarvam_api_key"]);
  });

  it("finds no key's name for a session that may not read them, and still finds the topic", () => {
    expect(topics("sarvam", null)).toEqual(["ai-prices"]);
    expect(topics("credentials", null)).toEqual(["keys"]);
  });

  it("finds each panel by the name it had and the words people use for it", () => {
    for (const [query, topic] of [
      ["rate card", "price-list"],
      ["exchange rate", "published-rate"],
      ["usd", "published-rate"],
      ["minute price", "minute-cost"],
      ["koyal", "minute-cost"],
      ["phone number price", "number-rent"],
      ["plan fee", "voice-plan"],
      ["model prices", "ai-prices"],
      ["dashboard ai data use", "pip-data-use"],
      ["in-call data use", "call-data-use"],
      ["live information on calls", "web-facts"],
      ["digilocker", "digilocker"],
      ["server-only keys", "server-only"],
      ["telephony", "plivo"],
    ]) {
      expect(topics(query!), query).toContain(topic);
    }
  });

  it("finds nothing for a word that is nowhere", () => {
    expect(find("zzzz")).toEqual([]);
  });
});

describe("credential groups", () => {
  it("lists every credential once, one it does not know under Other keys", () => {
    const held = ["cartesia_api_key", "a_key_made_next_year", "plivo_auth_token"].map((key) => ({ key }));
    const groups = groupCredentials(held);
    expect(groups.map((group) => group.title)).toEqual([
      "Phone and call loop",
      "Speech and models",
      "Other keys",
    ]);
    expect(groups.flatMap((group) => group.held)).toHaveLength(held.length);
  });
});

describe("an hour of the day", () => {
  it("is read and chosen by its clock name, and sent as the number it is", () => {
    const hour = field({ kind: "integer", value: 16, control: control("hour", { minimum: "12", maximum: "16" }) });
    expect(displayValue(hour, 16)).toBe("4 pm");
    expect(hoursOf(hour).map(hourText)).toEqual(["12 noon", "1 pm", "2 pm", "3 pm", "4 pm"]);
    expect(valueOf(hour, "13")).toBe(13);
    expect(validateDraft(hour, "17")).toBe("Choose one of the hours.");
    expect(validateDraft(hour, "12")).toBeNull();
  });
});

describe("a link into the page", () => {
  const config = list([...OPS_CONFIG_FIELDS, field({ key: "appointment_tries", topic: null, feature: "bookings" })]);
  const land = (query: string) => landingOf(new URLSearchParams(query), config);

  it("that names only a key goes to its setting, or its row under Keys", () => {
    expect(foundHref("razorpay_key_id", config)).toBe("/admin/ops/config?setting=razorpay_key_id");
    expect(foundHref("razorpay_webhook_secret", config)).toBe("/admin/ops/config?credential=razorpay_webhook_secret");
    expect(foundHref("appointment_tries", config)).toBe("/admin/ops/features?setting=appointment_tries");
  });

  it("opens the topic that holds the setting, whatever section an older link names beside it", () => {
    const link = configHref({ setting: "plivo_auth_id" }).split("?")[1]!;
    const there = { topic: "plivo", anchor: "config-setting-plivo_auth_id" };
    expect(land(link)).toEqual(there);
    expect(land("section=voice-engine&setting=plivo_auth_id")).toEqual(there);
  });

  it("opens the topic of a panel or a key", () => {
    expect(land("section=billing&panel=rate_card")).toEqual({ topic: "price-list", anchor: "config-panel-rate_card" });
    expect(land("credential=sarvam_api_key")).toEqual({ topic: "keys", anchor: "credential-sarvam_api_key" });
    // The keys have a read of their own, so a link to one works while the settings do not.
    expect(landingOf(new URLSearchParams("section=credentials"), undefined)).toEqual({ topic: "keys", anchor: null });
  });

  it("opens a topic for every section a link could name before", () => {
    const before =
      "voice-engine public-lookups telephony calling-limits language-models speech knowledge billing compliance " +
      "integrations notifications healer security infrastructure observability credentials";
    for (const section of before.split(" ")) expect(land(`section=${section}`), section).not.toBeNull();
    expect(land("section=nowhere")).toBeNull();
  });
});
