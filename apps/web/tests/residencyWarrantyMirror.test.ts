import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import openapi from "../src/lib/api/openapi.json";
import { DPA } from "../src/lib/legal/dpa";
import { PRIVACY_POLICY } from "../src/lib/legal/privacy";
import { SUBPROCESSORS } from "../src/lib/legal/subprocessors";
import { TERMS_OF_SERVICE } from "../src/lib/legal/terms";

/**
 * WHAT OUR LEGAL PAGES PROMISE ABOUT THE LANGUAGE MODEL, HELD AGAINST THE CODE (D-1410, D-1411).
 *
 * One provider, declared in the source; no setting, console control or environment variable that
 * could change it; the model ours to choose; no model adding a charge. A contract sentence has no
 * compiler, so each one is found on its page word for word and then looked for in the tree: change
 * either side alone and this fails. `scripts/check_model_residency.py` and its tests own whether
 * the guard is CORRECT; this owns that what it guards is what we told a client.
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = (path: string): string => readFileSync(resolve(REPO_ROOT, path), "utf8");

const CONTRACT = source("packages/shared/src/whyb_shared/engine.py");
const CONFIG = source("packages/shared/src/whyb_shared/config.py");

/** Every setting this platform has, with its type: the names an operator could be given a box for. */
const SETTINGS = [...CONFIG.slice(CONFIG.indexOf("class Settings(")).matchAll(/^ {4}([a-z][a-z0-9_]*): ([^=\n]+)/gm)].map(
  ([, name, type]) => ({ name, type: type.trim() }),
);

function warranty(): string {
  const section = DPA.sections.find((s) => s.id === "transfers");
  const callout = section?.blocks?.find(
    (b) => b.kind === "callout" && b.title === "What we warrant about the language model, and what we do not",
  );
  expect(callout, "the DPA no longer warrants anything about the language model").toBeDefined();
  return JSON.stringify(callout);
}

describe("the DPA's warranty about the language model, and the mechanism it describes", () => {
  it("declares one provider, and one address to reach it at", () => {
    expect(warranty()).toContain("cannot send a language-model request to a provider our source code does not declare");
    expect(CONTRACT).toMatch(/^LlmProvider = Literal\["[a-z_]+"\]$/m);
    expect(CONTRACT).toMatch(/^DECLARED_LEGS: Final = \([A-Z_]+,\)$/m);
  });

  it("is a change a build refuses, and the decision log records", () => {
    expect(warranty()).toContain("without a reviewed change to that code, which we record in our decision log");
    expect(source(".github/workflows/ci.yml")).toMatch(/^\s+(?:- )?run: .*scripts\.check_model_residency\s*$/m);
    const posture = /^DECLARED_POSTURE_NAME: Final = "([a-z-]+)"$/m.exec(CONTRACT)?.[1];
    expect(posture, "the contract names no posture").toBeTruthy();
    expect(source("docs/ROADMAP.md"), "no decision row names the declared posture").toContain(`\`${posture}\``);
  });

  it("holds the choice in no setting", () => {
    expect(warranty()).toContain("No setting, console control or environment variable holds that choice.");
    expect(SETTINGS.length, "the settings were not read").toBeGreaterThan(200);
    expect(SETTINGS.map((s) => s.name)).toContain("copilot_fast_model");

    const choosesProvider = SETTINGS.filter(({ name }) =>
      /openai|azure|anthropic|(?:llm|language_model|model|copilot|gemini)_(?:\w+_)?(?:provider|url|endpoint|host|region|location|resource)$/.test(name),
    );
    expect(choosesProvider.map((s) => s.name)).toEqual([]);

    // A setting may choose between our one provider's own models, and its type says so.
    const models = SETTINGS.filter(({ name }) => /^(?:copilot_|in_call_|own_loop_|platform_|llm_).*model/.test(name) && !name.includes("voice"));
    expect(models.length).toBeGreaterThan(3);
    for (const { name, type } of models) expect(type, name).toMatch(/^GoogleDirectModel(?: \| None)?$/);
  });

  it("promises no place the model runs in", () => {
    expect(warranty()).toContain("We do not warrant that the model runs in India or in any one country");
    expect(CONTRACT, "the address names a region, so the page may say more than it does").toMatch(
      /permitted_host="generativelanguage\.googleapis\.com"/,
    );
  });
});

describe("what the other pages say about the model", () => {
  it("fixes the one provider in the source", () => {
    expect(JSON.stringify(PRIVACY_POLICY)).toContain("The one provider our code may reach for it is fixed in the source");
    expect(JSON.stringify(SUBPROCESSORS)).toContain("The one provider our code may reach for the language model is fixed in the");
  });

  it("gives a client no model to choose, and no charge for one", () => {
    expect(JSON.stringify(TERMS_OF_SERVICE)).toContain("no model adds a charge");

    const paths = Object.keys(openapi.paths);
    expect(paths).toContain("/v1/agents/{agent_id}");
    expect(paths.filter((path) => /llm|language-model|model-tier/.test(path) && !/^\/v1\/(?:admin|ops)\//.test(path))).toEqual([]);
    const schemas = openapi.components.schemas as Record<string, { properties?: Record<string, unknown> }>;
    expect(Object.keys(schemas.AgentUpdateIn.properties ?? {}).filter((field) => /llm|tier/.test(field))).toEqual([]);

    // Only a model a client chose was ever charged for, and every call is stamped as ours.
    expect(source("apps/workers/pipeline.py")).toContain('"llm_model_source": PLATFORM_LLM_SOURCE,');
    const chosen = /^CLIENT_CHOSEN_LLM_SOURCES: .*frozenset\(\{(.*)\}\)$/m.exec(source("apps/api/billing/rates.py"))?.[1];
    expect(chosen).toBe('"agent", "organization"');
    expect(source("apps/api/billing/rates.py")).toMatch(/^PLATFORM_LLM_SOURCE: Final = "platform"$/m);
  });
});
