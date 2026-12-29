import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { VoiceChoice } from "@/app/c/[slug]/agents/panels/delivery";
import { useAgent } from "@/lib/api/agents";
import { ENGINE_CATALOGUE_PATH, type EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { useClientSession } from "@/lib/api/session";
import { CLIENT_PREVIEW_PATH, previewUrl } from "@/lib/api/voicePreview";

import { OWNER_ME, agentRow, settledPending } from "./fixtures/sharedReads";
import { problem, renderClientPage, type Routes } from "./harness";

/*
 * The top of the agent's Voice row: what callers hear, with the voices in a drawer behind one
 * button (D-1330). What is wrong with the voice in use must be said while it is shut, and a voice is
 * never chosen without its price on the choice.
 */

const AGENT = "0192f0aa-8888-7000-8000-0000000000d4";
const PATH = `/v1/agents/${AGENT}`;

function voice(over: Partial<EngineCatalogueVoice> & Pick<EngineCatalogueVoice, "voice_id" | "label" | "rung">): EngineCatalogueVoice {
  return {
    vendor_label: null,
    language_note: "",
    tones: [],
    gender: null,
    languages: ["te-IN"],
    native_language: "te-IN",
    preview_available: false,
    is_custom: false,
    offerable: true,
    reason: null,
    standing: "offered",
    ...over,
  };
}

const ANJALI = voice({ voice_id: "engine:anjali", label: "Anjali", rung: "clear", gender: "female" });
const KIRAN = voice({ voice_id: "engine:kiran", label: "Kiran", rung: "clear", gender: "male" });
const MEERA = voice({ voice_id: "byok:meera", label: "Meera", rung: "studio", gender: "female" });
const CATALOGUE = { available: true, studio_available: true, note: "", voices: [ANJALI, KIRAN, MEERA], models: [] };

const LOTS = {
  lots: [{ clear_inr_per_min: "4.2500", studio_inr_per_min: "6.5000" }],
  tiers: [],
  overdraft_inr: "0.0000",
};

function Card() {
  const agent = useAgent(useClientSession(), AGENT);
  return agent.data ? <VoiceChoice agent={agent.data} state={settledPending()} creditHref="/c/acme/billing" /> : null;
}

const mount = (over: Routes = {}, held: string | null = "engine:anjali") =>
  renderClientPage(<Card />, {
    "/v1/me": OWNER_ME,
    [ENGINE_CATALOGUE_PATH]: CATALOGUE,
    [`GET ${PATH}`]: agentRow({ id: AGENT, engine_voice_id: held, language_primary: "te-IN" }),
    ...over,
  });

const openList = async (name = "Change the voice") => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name: "Choose a voice" });
};
const rung = (label: RegExp) =>
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Clear or Studio" })).getByRole("radio", { name: label }));

describe("the voice callers hear", () => {
  it("keeps the voices in a drawer, one quality at a time", async () => {
    await mount();
    await screen.findByRole("button", { name: "Change the voice" });
    expect(screen.queryByRole("radio")).toBeNull();
    await openList();
    const list = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(list).getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("group", { name: "Studio voices" })).toBeNull();
    rung(/^Studio/);
    expect(within(screen.getByRole("group", { name: "Studio voices" })).getByRole("radio", { name: /Meera/ })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Clear voices" })).toBeNull();
  });

  it("narrows by women or men only where a kind has both, and never hides the voice in use", async () => {
    await mount();
    await openList();
    fireEvent.click(within(await screen.findByRole("radiogroup", { name: "Women or men" })).getByRole("radio", { name: "Men" }));
    const list = screen.getByRole("group", { name: "Clear voices" });
    expect(within(list).getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["engine:anjali", "engine:kiran"]);
    // Studio has women only: nothing to choose there, so nothing is hidden by the choice made on Clear.
    rung(/^Studio/);
    expect(screen.queryByRole("radiogroup", { name: "Women or men" })).toBeNull();
    expect(screen.getByRole("radio", { name: /Meera/ })).toBeTruthy();
  });

  it("says when nothing matches, and puts every voice back on one tap", async () => {
    const hindi = { ...MEERA, languages: ["hi-IN" as const], native_language: "hi-IN" as const };
    await mount({ [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [ANJALI, KIRAN, hindi] } });
    await openList();
    rung(/^Studio/);
    expect(await screen.findByText(/No Studio voice matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show every voice" }));
    expect(await screen.findByRole("radio", { name: /Meera/ })).toBeTruthy();
  });

  it("puts each quality's price on its choice, and on the button's own line once one is picked", async () => {
    await mount({ "/v1/billing/wallet/lots": LOTS });
    await openList();
    expect(await screen.findByRole("radio", { name: "Clear ₹4.25 a minute" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Studio ₹6.50 a minute" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Anjali is in use" }) as HTMLButtonElement).disabled).toBe(true);
    rung(/^Studio/);
    fireEvent.click(screen.getByRole("radio", { name: /Meera/ }));
    expect(screen.getByRole("button", { name: "Use Meera" })).toBeTruthy();
    expect(screen.getByText("From the next call, at ₹6.50 a minute")).toBeTruthy();
  });

  it("saves the voice picked, then shuts the list", async () => {
    let held = "engine:anjali";
    const { calls } = await mount({
      [`GET ${PATH}`]: () => agentRow({ id: AGENT, engine_voice_id: held, language_primary: "te-IN" }),
      [`PATCH ${PATH}`]: () => {
        held = "engine:kiran";
        return agentRow({ id: AGENT, engine_voice_id: held });
      },
    });
    await openList();
    await waitFor(() => expect((screen.getByRole("radio", { name: /Kiran/ }) as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("radio", { name: /Kiran/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Kiran" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}")).toEqual({ engine_voice_id: "engine:kiran" });
  });

  it("keeps the list and says why when the voice is refused", async () => {
    await mount({
      [`PATCH ${PATH}`]: problem(422, { title: "Not on offer", detail: "This voice is not on offer any more.", kind: "business_rule" }),
    });
    await openList();
    fireEvent.click(await screen.findByRole("radio", { name: /Kiran/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Kiran" }));
    expect(await screen.findByText(/not on offer any more/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Anjali/ }));
    await waitFor(() => expect(screen.queryByText(/not on offer any more/)).toBeNull());
  });

  it("closes on a pick nobody confirmed without asking, and changes nothing", async () => {
    const { calls } = await mount();
    const drawer = await openList();
    fireEvent.click(await screen.findByRole("radio", { name: /Kiran/ }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("plays the sample kept for the agent's language", async () => {
    const play = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:clip"), revokeObjectURL: vi.fn() });
    const clip = previewUrl(CLIENT_PREVIEW_PATH, "byok:meera", "te-IN");
    const { calls } = await mount({
      [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [ANJALI, { ...MEERA, preview_available: true }] },
      [clip]: () => new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "audio/mpeg" } }),
    });
    await openList();
    rung(/^Studio/);
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Meera" }));
    await waitFor(() => expect(play).toHaveBeenCalled());
    expect(calls.filter((c) => c.path === clip)).toHaveLength(1);
    // A voice we hold no sample of says so instead of offering a dead button.
    rung(/^Clear/);
    expect(screen.queryByRole("button", { name: /preview of Anjali/ })).toBeNull();
    expect(screen.getByText("No sample to play yet.")).toBeTruthy();
  });

  it("says why an agent with no voice needs one, and offers the choice", async () => {
    await mount({}, null);
    expect(await screen.findByText(/needs a voice before it can take or make calls/)).toBeTruthy();
    await openList("Choose the voice");
    expect(await screen.findByRole("group", { name: "Clear voices" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Pick a voice" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the agent's own voice selected though it is off the list (D-880)", async () => {
    const reason = "This voice is no longer available. Choose another voice for this agent now.";
    const gone = { ...KIRAN, voice_id: "engine:gone", label: "Ravi", offerable: false, standing: "unavailable" as const, reason };
    await mount({ [`${ENGINE_CATALOGUE_PATH}?agent_id=${AGENT}`]: { ...CATALOGUE, voices: [...CATALOGUE.voices, gone] } }, "engine:gone");
    expect(await screen.findByText(reason)).toBeTruthy();
    const drawer = await openList();
    const own = (await within(drawer).findByRole("radio", { name: /Ravi/ })) as HTMLInputElement;
    expect(own.checked && own.disabled).toBe(true);
    expect(within(drawer).getByText(reason)).toBeTruthy();
  });

  it("gives the reason a voice on the list cannot be chosen", async () => {
    const reason = "Not available yet: this voice has not been priced.";
    await mount({ [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [ANJALI, { ...KIRAN, offerable: false, reason }] } });
    await openList();
    expect(((await screen.findByRole("radio", { name: /Kiran/ })) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Not available yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "About why Kiran cannot be chosen" })).toBeTruthy();
  });

  it("says what is wrong with the voice in use while the list is shut", async () => {
    const english = { ...ANJALI, languages: ["en-IN"], native_language: "en-IN" };
    await mount({ [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [english, KIRAN] } });
    expect(await screen.findByText(/This voice does not speak Telugu/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets a colleague see and hear the voices and choose none", async () => {
    await mount({ "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["agents:read", "org:read"] } });
    const drawer = await openList("See voices");
    const list = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(list).getAllByRole("radio").every((r) => (r as HTMLInputElement).disabled)).toBe(true);
    expect(within(drawer).queryByRole("button", { name: /is in use|^Use / })).toBeNull();
  });
});
