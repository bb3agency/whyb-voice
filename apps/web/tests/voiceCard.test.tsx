import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VoiceChoice } from "@/app/c/[slug]/agents/panels/delivery";
import { useAgent } from "@/lib/api/agents";
import { ENGINE_CATALOGUE_PATH, type EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { useClientSession } from "@/lib/api/session";

import { OWNER_ME, agentRow, settledPending } from "./fixtures/sharedReads";
import { renderClientPage, type Routes } from "./harness";

/*
 * The top of the agent's Voice row: what callers hear, with the voices behind one button. What is
 * wrong with the voice in use must be said while they are shut, and a voice is never chosen without
 * its price on the choice.
 */

const AGENT = "0192f0aa-8888-7000-8000-0000000000d4";
const PATH = `/v1/agents/${AGENT}`;

function voice(over: Partial<EngineCatalogueVoice> & Pick<EngineCatalogueVoice, "voice_id" | "label" | "rung">): EngineCatalogueVoice {
  return {
    language_note: null,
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
  } as EngineCatalogueVoice;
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

describe("the voice callers hear", () => {
  it("keeps the voices behind one button, one quality at a time", async () => {
    await mount();
    const change = await screen.findByRole("button", { name: "Change voice" });
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(change);
    const list = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(list).getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("group", { name: "Studio voices" })).toBeNull();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Clear or Studio" })).getByRole("radio", { name: /^Studio/ }));
    expect(within(screen.getByRole("group", { name: "Studio voices" })).getByRole("radio", { name: /Meera/ })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Clear voices" })).toBeNull();
  });

  it("narrows the voices with a sentence", async () => {
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Change voice" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Man or woman" }), { target: { value: "male" } });
    const list = screen.getByRole("group", { name: "Clear voices" });
    // The voice in use is never filtered away.
    expect(within(list).getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["engine:anjali", "engine:kiran"]);
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Clear or Studio" })).getByRole("radio", { name: /^Studio/ }));
    expect(screen.getByText(/No Studio voice matches/)).toBeTruthy();
  });

  it("puts each quality's price on its choice", async () => {
    await mount({ "/v1/billing/wallet/lots": LOTS });
    fireEvent.click(await screen.findByRole("button", { name: "Change voice" }));
    expect(await screen.findByRole("radio", { name: "Clear ₹4.25 a minute" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Studio ₹6.50 a minute" })).toBeTruthy();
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
    const change = await screen.findByRole("button", { name: "Change voice" });
    fireEvent.click(change);
    await waitFor(() => expect((screen.getByRole("radio", { name: /Kiran/ }) as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("radio", { name: /Kiran/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use this voice" }));
    await waitFor(() => expect(change.getAttribute("aria-expanded")).toBe("false"));
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}")).toEqual({ engine_voice_id: "engine:kiran" });
  });

  it("opens on the voices for an agent that has none, and says why it needs one", async () => {
    await mount({}, null);
    expect(await screen.findByText(/needs a voice before it can take or make calls/)).toBeTruthy();
    expect(await screen.findByRole("group", { name: "Clear voices" })).toBeTruthy();
  });

  it("says what is wrong with the voice in use while the list is shut", async () => {
    const english = { ...ANJALI, languages: ["en-IN"], native_language: "en-IN" };
    await mount({ [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [english, KIRAN] } });
    expect(await screen.findByText(/This voice does not speak Telugu/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change voice" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("lets a colleague see the voices and choose none", async () => {
    await mount({ "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["agents:read", "org:read"] } });
    fireEvent.click(await screen.findByRole("button", { name: "See the voices" }));
    const list = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(list).getAllByRole("radio").every((r) => (r as HTMLInputElement).disabled)).toBe(true);
  });
});
