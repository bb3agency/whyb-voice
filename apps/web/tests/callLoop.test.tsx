import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import CallLoopPage from "@/app/admin/ops/call-loop/page";
import { answerAddressConfirmation, type EngineSetup } from "@/lib/api/engineSetup";
import { ALL_LIVE_FAMILIES, familyOf } from "@/lib/live/topics";

import { CALL_LOOP_READY, CALL_LOOP_TO_DO, CARRIER_BALANCE, SETUP_VOICES } from "./fixtures/callLoop";
import { LOOP_PLACES } from "./fixtures/loopPlaces";
import { problem, renderAdminPage } from "./harness";

/**
 * What our call loop runs on. `tests/engine_setup_routes_test.py` owns what each write does; here:
 * whether it answers is said first, and the controls that finish a step are in the step.
 */

const BASE = "/v1/ops/engine-setup/pipecat";
/** Read by the steps on the page that this file is not about. */
const AROUND = {
  "/v1/admin/me": {
    admin_id: "a1",
    role: "superadmin",
    permissions: ["platform:config", "platform:secrets"],
    mfa_verified: true,
  },
  "/v1/ops/config": { fields: [], groups: [], version: 1, stale: false },
  "/v1/ops/secrets": { secrets: [] },
  [`${BASE}/voices`]: SETUP_VOICES,
  [`${BASE}/carrier-balance`]: CARRIER_BALANCE,
  "/v1/ops/loop-place": LOOP_PLACES,
};

const SHARED_SECRET = {
  key: "voice_worker_api_token",
  env_var: "VOICE_WORKER_API_TOKEN",
  installed: false,
  version: 0,
  versions: 0,
  last_four: null,
  kek_id: null,
  created_at: null,
  created_by: null,
  shadowed_by_env: false,
  testable: false,
  ours_also_goes: null,
  applies: "live",
  caveat: null,
};

const MODEL_PRICE = {
  model: "gemini-3.1-flash-lite",
  provider: "google",
  offerable: false,
  off_call_only: true,
  credential_installed: true,
  price_attested: false,
  reference_verified: false,
  withheld_reason: null,
  used_by: [],
  input_usd_per_mtok: null,
  output_usd_per_mtok: null,
  cached_input_usd_per_mtok: null,
  reference_input_usd_per_mtok: "0.25",
  reference_output_usd_per_mtok: "1.50",
  attested_at: null,
  attested_by: null,
  source_note: null,
  effective_from: null,
};

async function open(routes: Parameters<typeof renderAdminPage>[1]) {
  let page: ReturnType<typeof renderAdminPage> | undefined;
  await act(async () => {
    page = renderAdminPage(<CallLoopPage />, { ...AROUND, ...routes });
  });
  if (!page) throw new Error("the page did not render");
  return page;
}

const MODEL_STEP = {
  code: "language_model" as const,
  label: "Language model",
  ok: false,
  missing: "The price of Gemini 3.1 Flash-Lite is not recorded yet.",
  credentials: [],
  settings: ["in_call_model_default"],
  panel: "model_price" as const,
  model: "gemini-3.1-flash-lite",
  gives_address: false,
  optional: false,
};

describe("the Call loop page", () => {
  it("builds the confirmation the API expects", () => {
    expect(answerAddressConfirmation("pipecat")).toBe("show_answer_address:pipecat");
  });

  it("is read again when a setting, a key or a price is announced", () => {
    expect(ALL_LIVE_FAMILIES.has(familyOf(["admin", "ops", "engine-setup", "steps"])!)).toBe(true);
  });

  it("tells an admin who may not change it whom to ask", async () => {
    await open({
      [BASE]: CALL_LOOP_READY,
      "/v1/admin/me": { admin_id: "a1", role: "operator", permissions: ["ops:manage"], mfa_verified: true },
    });
    expect(await screen.findByText(/change the call loop/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "What the call loop runs on" })).toBeNull();
  });

  it("says that it answers, and nothing is left to do", async () => {
    await open({ [BASE]: CALL_LOOP_READY });
    expect(await screen.findByText("Takes every call. A change here reaches the next one.")).toBeTruthy();
    expect(screen.getByText("Answering")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Go to the next step" })).toBeNull();
  });

  it("says since when it has not answered, and leads to where calls run", async () => {
    const [carrier, ...others] = CALL_LOOP_READY.checks;
    const where = { ...carrier!, code: "stream_address" as const, label: "Where our call loop runs", settings: [], credentials: [] };
    await open({
      [BASE]: { ...CALL_LOOP_READY, checks: [where, ...others], held: true, held_since: "2026-12-02T10:00:00Z" },
    });
    expect(await screen.findByText(/Our own call loop is not answering since 2 Dec( 2026)?, 3:30/)).toBeTruthy();
    expect(screen.getByText("Not answering")).toBeTruthy();
    expect(screen.getByText("Outgoing calls wait and start again by themselves.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See where calls run" }));
    const step = screen.getByRole("heading", { name: "Where our call loop runs" }).closest("details")!;
    expect(step.open).toBe(true);
    expect(document.activeElement).toBe(step.querySelector("summary"));
  });

  it("shows the Plivo balance in rupees beside Plivo's own figure", async () => {
    await open({
      [BASE]: CALL_LOOP_TO_DO,
      [`${BASE}/carrier-balance`]: {
        ...CARRIER_BALANCE,
        balance: "5.15000",
        shown: "₹412 (5.15 credits)",
        standing: "critical",
        failures: 2,
        tried_at: "2026-12-11T05:00:00Z",
      },
    });
    const group = await screen.findByRole("group", { name: "Plivo balance" });
    expect(within(group).getByText("₹412 (5.15 credits)")).toBeTruthy();
    expect(within(group).getByText("Nearly gone")).toBeTruthy();
    expect(within(group).getByText(/last 2 readings failed/)).toBeTruthy();
    expect(within(group).getByText("Alarms below ₹2,000 and ₹500.")).toBeTruthy();
  });

  it("says a balance in an unconfirmed unit is not watched, and what to do", async () => {
    await open({
      [BASE]: CALL_LOOP_TO_DO,
      [`${BASE}/carrier-balance`]: {
        ...CARRIER_BALANCE,
        balance: "12.5",
        shown: "12.5 (unit not confirmed)",
        standing: "unconfirmed",
      },
    });
    const group = await screen.findByRole("group", { name: "Plivo balance" });
    expect(within(group).getByText("12.5 (unit not confirmed)")).toBeTruthy();
    expect(within(group).getByText("Not watched")).toBeTruthy();
    expect(within(group).getByText(/Compare it with the balance in Plivo's console/)).toBeTruthy();
    expect(within(group).queryByText(/₹/)).toBeNull();
  });

  it("says the balance is not read until the carrier keys are saved", async () => {
    await open({
      [BASE]: CALL_LOOP_TO_DO,
      [`${BASE}/carrier-balance`]: {
        ...CARRIER_BALANCE,
        configured: false,
        balance: null,
        shown: null,
        read_at: null,
        standing: "unread",
      },
    });
    const group = await screen.findByRole("group", { name: "Plivo balance" });
    expect(within(group).getByText(/once the keys above are saved/)).toBeTruthy();
    expect(within(group).getByText("Not read")).toBeTruthy();
  });

  it("asks where calls run as one question, and opens each value that choice needs filled in", async () => {
    const field = (key: string, label: string, value: string | null, more: object = {}) => ({
      key,
      label,
      value,
      env_var: key.toUpperCase(),
      source: "default",
      default: value,
      has_default: true,
      kind: "str",
      options: [],
      nullable: value === null,
      control: { kind: "text", minimum_exclusive: false, multiple: false, risk: "low", placeholder: null },
      description: `${label}.`,
      details: null,
      topic: "our-call-service",
      engine_scope: null,
      used_by_current_engine: true,
      editable: true,
      applies: "live",
      caveat: null,
      etag: '"0"',
      updated_by: null,
      updated_at: null,
      note: null,
      ...more,
    });
    const gateway = "wss://region.gateway.test";
    const where: EngineSetup = {
      ...CALL_LOOP_TO_DO,
      checks: [
        {
          ...CALL_LOOP_TO_DO.checks[0]!,
          code: "stream_address" as const,
          label: "Where our call loop runs",
          credentials: ["pipecat_cloud_private_key"],
          settings: [
            "voice_worker_runs_on",
            "voice_worker_stream_url",
            "voice_worker_service_host",
            "voice_worker_standby_url",
            "voice_worker_stand_in",
            "pipecat_cloud_env_set",
          ],
        },
      ],
    };
    await open({
      [BASE]: where,
      "/v1/ops/secrets": { secrets: [{ ...SHARED_SECRET, key: "pipecat_cloud_private_key" }] },
      "/v1/ops/config": {
        groups: [],
        version: 1,
        stale: false,
        fields: [
          field("voice_worker_runs_on", "Where the call loop runs", "own_server", {
            control: { kind: "segmented", minimum_exclusive: false, multiple: false, risk: "low" },
            options: [
              { value: "own_server", label: "Our own server", hint: null },
              { value: "pipecat_cloud", label: "Pipecat Cloud", hint: null },
            ],
          }),
          field("voice_worker_stream_url", "Address of our call loop", "wss://ours.test"),
          field("voice_worker_stand_in", "Pipecat Cloud stands in for our own server", "true"),
          field("voice_worker_standby_url", "Address of the call loop's other place", null, {
            control: { kind: "text", minimum_exclusive: false, multiple: false, risk: "low", placeholder: gateway },
          }),
          field("voice_worker_service_host", "Pipecat Cloud name of our call loop", null),
          field("pipecat_cloud_env_set", "Pipecat Cloud secret set of the call loop", "our-secrets"),
        ],
      },
    });
    const question = await screen.findByRole("group", { name: "What each place needs" });
    expect(within(question).getByRole("radio", { name: /Our own server/ })).toHaveProperty("checked", true);
    expect(screen.queryByText(new RegExp(gateway))).toBeNull();

    expect(screen.getByText("Pipecat Cloud stands in for our own server")).toBeTruthy();

    fireEvent.click(within(question).getByRole("radio", { name: /Pipecat Cloud/ }));
    expect(screen.getByText(`This choice needs ${gateway}. Change has it filled in.`)).toBeTruthy();
    // The look-alike of the cloud name waits behind a fold, so a value cannot land in it.
    const name = screen.getByText("Pipecat Cloud name of our call loop");
    const secretSet = screen.getByText("Pipecat Cloud secret set of the call loop");
    expect(name.closest("details")?.getAttribute("data-slot")).toBe("disclosure-row");
    expect(secretSet.closest("details")?.querySelector("summary")?.textContent).toContain("Advanced");

    fireEvent.click(screen.getByRole("button", { name: "Change Address of the call loop's other place" }));
    const drawer = await screen.findByRole("dialog", { name: "Address of the call loop's other place" });
    expect(within(drawer).getByDisplayValue(gateway)).toBeTruthy();
  });

  it("puts a voice on offer from the step that needs one", async () => {
    const { calls } = await open({
      [BASE]: CALL_LOOP_TO_DO,
      [`PUT ${BASE}/voices`]: { ...SETUP_VOICES, offered: 1 },
    });
    expect(await screen.findByText(/1 of 3 done/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("switch", { name: /Kavitha/ }));
    await waitFor(() => {
      const sent = calls.find((r) => r.method === "PUT" && r.path.endsWith("/voices"));
      expect(JSON.parse(sent?.body ?? "null")).toEqual({
        voice_id: SETUP_VOICES.voices[0]?.voice_id,
        offered: true,
      });
    });
  });

  it("answers a refused voice on that voice's row, and leaves the others alone", async () => {
    await open({
      [BASE]: CALL_LOOP_TO_DO,
      [`PUT ${BASE}/voices`]: problem(422, { title: "x", detail: "It has no sample yet." }),
    });
    fireEvent.click(await screen.findByRole("switch", { name: /Kavitha/ }));
    const said = await screen.findByText(/It has no sample yet/);
    const row = said.closest("li");
    expect(within(row as HTMLElement).getByRole("switch", { name: /Kavitha/ })).toHaveProperty("checked", false);
    expect(within(row as HTMLElement).queryByRole("switch", { name: /Priya/ })).toBeNull();
    expect(screen.getByRole("switch", { name: /Priya/ })).toHaveProperty("disabled", false);
  });

  it("shows both addresses an answering flow needs, only when asked", async () => {
    const step = { gives_address: true, ok: false, missing: "Make the flow." };
    const exotel: EngineSetup = {
      ...CALL_LOOP_TO_DO,
      checks: CALL_LOOP_TO_DO.checks.map((c, n) => (n === 0 ? { ...c, ...step } : c)),
    };
    await open({
      [BASE]: exotel,
      [`POST ${BASE}/answer-address`]: {
        address: "https://hooks.test/answer",
        hand_over_address: "https://hooks.test/hand-over",
      },
    });
    const ask = await screen.findByRole("button", { name: "Show our addresses" });
    expect(screen.queryByText("https://hooks.test/answer")).toBeNull();
    fireEvent.click(ask);
    expect(await screen.findByText("https://hooks.test/answer")).toBeTruthy();
    expect(screen.getByText("https://hooks.test/hand-over")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy our hand-over address/ })).toBeTruthy();
  });

  it("keeps a half-typed key when a later read fails, and stops saying that it answers", async () => {
    const step = CALL_LOOP_READY.checks[0]!;
    const answers: Parameters<typeof renderAdminPage>[1] = {
      [BASE]: { ...CALL_LOOP_READY, checks: [{ ...step, credentials: ["voice_worker_api_token"], settings: [] }] },
      "/v1/ops/secrets": { secrets: [SHARED_SECRET] },
    };
    let failing = false;
    const read = (path: string) => () => (failing ? problem(500, { title: "The server had a problem" }) : answers[path]);
    await open({ [BASE]: read(BASE), "/v1/ops/secrets": read("/v1/ops/secrets") });
    fireEvent.click(await screen.findByRole("button", { name: /Save Voice Worker API Token/ }));
    const reason = screen.getByRole("textbox", { name: "Why" });
    fireEvent.change(reason, { target: { value: "typed by hand" } });
    expect(screen.getByText("Answering")).toBeTruthy();
    failing = true;
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(screen.queryByText("Answering")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Why" })).toHaveProperty("value", "typed by hand");
  });

  it("goes on to the next step that needs something", async () => {
    await open({
      [BASE]: CALL_LOOP_TO_DO,
    });
    const done = (await screen.findByRole("heading", { name: "Our address for call results" })).closest(
      "details",
    );
    const next = (await screen.findByRole("heading", { name: "Phone carrier" })).closest("details");
    if (!done || !next) throw new Error("the steps did not render");
    next.open = false;
    fireEvent.click(within(done).getByText("Next: Phone carrier"));
    await waitFor(() => expect(document.activeElement).toBe(next.querySelector("summary")));
    expect(next.open).toBe(true);
  });

  it("takes the price of the model calls answer with", async () => {
    const { calls } = await open({
      [BASE]: { ...CALL_LOOP_TO_DO, checks: [MODEL_STEP] },
      "/v1/ops/model-prices": {
        as_of: "2026-12-02T10:00:00Z",
        prices: [MODEL_PRICE],
        tts_prices: [],
        embedding_prices: [],
      },
      "POST /v1/ops/model-prices/gemini-3.1-flash-lite": { ...MODEL_PRICE, price_attested: true },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Record: Gemini 3.1 Flash Lite price" }));
    fireEvent.change(screen.getByLabelText(/^Input price/), { target: { value: "0.25" } });
    fireEvent.change(screen.getByLabelText(/^Output price/), { target: { value: "1.50" } });
    fireEvent.change(screen.getByLabelText(/^Read from/), { target: { value: "Google invoice, Nov 2026" } });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "CONFIRM" } });
    fireEvent.click(screen.getByRole("button", { name: "Record the price" }));
    await waitFor(() =>
      expect(calls.some((r) => r.method === "POST" && r.path.includes("/model-prices/gemini"))).toBe(true),
    );
  });

  it("keeps a half-typed price when a later read of the prices fails", async () => {
    let failing = false;
    await open({
      [BASE]: { ...CALL_LOOP_TO_DO, checks: [MODEL_STEP] },
      "/v1/ops/model-prices": () =>
        failing
          ? problem(500, { title: "The server had a problem" })
          : { as_of: "2026-12-02T10:00:00Z", prices: [MODEL_PRICE], tts_prices: [], embedding_prices: [] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Record: Gemini 3.1 Flash Lite price" }));
    fireEvent.change(screen.getByLabelText(/^Input price/), { target: { value: "0.25" } });
    failing = true;
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(screen.getByLabelText(/^Input price/)).toHaveProperty("value", "0.25");
  });
});

describe("a step worth doing that holds nothing back", () => {
  it("is marked optional, is never what comes next, and holds what it needs", async () => {
    const loop: EngineSetup = {
      ...CALL_LOOP_READY,
      checks: [
        ...CALL_LOOP_READY.checks,
        {
          code: "meaning_search",
          label: "Agents find answers by meaning",
          ok: false,
          missing: "The price of Gemini embeddings is not recorded yet, so agents search by words alone.",
          credentials: [],
          settings: [],
          panel: "meaning_search",
          model: null,
          gives_address: false,
          optional: true,
        },
      ],
    };
    await open({
      [BASE]: loop,
      "/v1/ops/model-prices": {
        as_of: "2026-12-02T10:00:00Z",
        prices: [],
        tts_prices: [],
        embedding_prices: [],
      },
      "/v1/ops/dashboard-data-use": { providers: [] },
    });
    const step = (await screen.findByText("Agents find answers by meaning")).closest("details")!;
    expect(within(step).getByText("Optional")).toBeTruthy();
    expect(screen.queryByText("Next:", { exact: false })).toBeNull();
    fireEvent.click(step.querySelector("summary")!);
    expect(await within(step).findByText(/Calls work without this/)).toBeTruthy();
    expect(await within(step).findByText("Knowledge indexing prices")).toBeTruthy();
    // The rest of it is on the settings page, one press away.
    expect(within(step).getByRole("link", { name: "What AI companies do with our data" }).getAttribute("href")).toBe(
      "/admin/ops/config?panel=dashboard_data_use",
    );
  });
});
