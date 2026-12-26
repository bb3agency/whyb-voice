import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentIdentity } from "@/app/c/[slug]/agents/AgentIdentity";
import { CLEAR_SAMPLE_NOTE, ClientEngineVoices } from "@/components/engineCatalogueList";
import { useAgent, type AgentLanguage } from "@/lib/api/agents";
import { ENGINE_CATALOGUE_PATH, type EngineCatalogue, type EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { useClientSession } from "@/lib/api/session";
import { ANY, matchesShelf, openingLanguage, shelfChoices, shelfFacts, shelfGroups } from "@/lib/voiceShelf";

import { OWNER_ME, agentRow } from "./fixtures/sharedReads";
import { agentPageReads } from "./fixtures/agentRows";
import { renderClientPage as renderPage } from "./harness";

/*
 * THE VOICE SHELF (W10.1, D-1053): the client filters the operator's voices by language,
 * gender and tone, sees which speak the agent's language natively and which speak it too,
 * hears a Studio voice say this agent's own opening before choosing it, and is told plainly
 * that a Clear voice plays a sample instead.
 */

const AGENT = "0192f0aa-8888-7000-8000-0000000000d4";
const AGENT_PATH = `/v1/agents/${AGENT}`;
const HEAR_PATH = `${AGENT_PATH}/first-words`;

/** Every case here is the owner's own session unless it says otherwise. */
const renderClientPage: typeof renderPage = (ui, routes, ...rest) => renderPage(ui, { "/v1/me": OWNER_ME, ...routes }, ...rest);

function voice(over: Partial<EngineCatalogueVoice>): EngineCatalogueVoice {
  return {
    voice_id: "engine:x",
    label: "X",
    vendor_label: null,
    rung: "clear",
    is_custom: false,
    language_note: "Speaks the agent's language.",
    preview_available: false,
    tones: [],
    gender: null,
    languages: ["te-IN", "hi-IN", "en-IN"],
    native_language: null,
    offerable: true,
    reason: null,
    standing: "offered",
    ...over,
  };
}

const ANJALI = voice({ voice_id: "engine:anjali", label: "Anjali", native_language: "te-IN", gender: "female", tones: ["warm"] });
const KIRAN = voice({ voice_id: "engine:kiran", label: "Kiran", native_language: "hi-IN", gender: "male", tones: ["calm"] });
const RAVI = voice({ voice_id: "engine:ravi", label: "Ravi", native_language: "en-IN" });
const MEERA = voice({
  voice_id: "byok:meera",
  label: "Meera",
  rung: "studio",
  languages: ["te-IN"],
  native_language: "te-IN",
  gender: "female",
  tones: ["calm", "warm"],
});

const CATALOGUE: EngineCatalogue = {
  available: true,
  studio_available: true,
  note: "4 of 4 voices can be chosen today.",
  voices: [ANJALI, KIRAN, RAVI, MEERA],
  models: [],
};

function Shelf() {
  return <ClientEngineVoices session={useClientSession()} agentId={AGENT} />;
}

function Identity() {
  const agent = useAgent(useClientSession(), AGENT);
  return agent.data ? <AgentIdentity agent={agent.data} /> : null;
}

const ARJUN = voice({ voice_id: "engine:arjun", label: "Arjun", languages: ["te-IN"], native_language: "te-IN" });
const NO_HINDI = "This voice does not speak Hindi, so calls use another voice. Choose one that speaks Hindi.";

describe("a voice that does not speak the agent's main language", () => {
  const reads = (language: AgentLanguage, held: string) => ({
    [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [ARJUN, KIRAN, MEERA] },
    [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: language, engine_voice_id: held }),
  });

  it("says so of the voice in use, which is not listed among those that speak it", async () => {
    await renderClientPage(<Shelf />, reads("hi-IN", "engine:arjun"));
    const clear = await screen.findByRole("group", { name: "Clear voices" });
    expect(await within(clear).findByText(NO_HINDI)).toBeTruthy();
    expect(within(clear).getByText("In use now")).toBeTruthy();
    expect(within(clear).queryByText("Speaks Hindi too")).toBeNull();
  });

  it("says so when one is picked, before it is saved", async () => {
    await renderClientPage(<Shelf />, reads("hi-IN", "engine:kiran"));
    await screen.findByRole("group", { name: "Clear voices" });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Language" })).getByRole("radio", { name: "Any language" }));
    expect(screen.queryByText(NO_HINDI)).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /Arjun/ }));
    expect(await screen.findByText(NO_HINDI)).toBeTruthy();
  });

  it("says nothing for English, which every voice speaks", async () => {
    await renderClientPage(<Shelf />, reads("en-IN", "engine:arjun"));
    await screen.findByRole("group", { name: "Clear voices" });
    expect(screen.queryByText(/does not speak/)).toBeNull();
  });

  it("says so where the agent's language is changed, before it is saved", async () => {
    await renderClientPage(<Identity />, {
      ...reads("te-IN", "engine:arjun"),
      ...agentPageReads(AGENT),
      "/v1/me": OWNER_ME,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change: Main language" }));
    const picker = await screen.findByRole("combobox", { name: "Main language" });
    await within(picker).findByRole("option", { name: /Hindi/ });
    expect(screen.queryByText(NO_HINDI)).toBeNull();
    fireEvent.change(picker, { target: { value: "hi-IN" } });
    expect(await screen.findByText(NO_HINDI)).toBeTruthy();
  });
});

describe("the shelf's rules", () => {
  it("offers only what some voice has", () => {
    const choices = shelfChoices([ANJALI, KIRAN, RAVI]);
    expect(choices.genders).toEqual(["female", "male"]);
    expect(choices.tones).toEqual(["calm", "warm"]);
    expect(choices.languages).toEqual(["en-IN", "hi-IN", "te-IN"]);
  });

  it("opens on the agent's language only when a voice speaks it", () => {
    expect(openingLanguage([MEERA], "te-IN")).toBe("te-IN");
    expect(openingLanguage([MEERA], "hi-IN")).toBe("");
    expect(openingLanguage([MEERA], null)).toBe("");
  });

  it("never guesses a tag onto a voice nobody tagged", () => {
    expect(matchesShelf(RAVI, { ...ANY, tone: "calm" })).toBe(false);
    expect(matchesShelf(RAVI, { ...ANY, gender: "male" })).toBe(false);
    expect(matchesShelf(RAVI, ANY)).toBe(true);
  });

  it("splits a language into native and second-language speakers, natives first", () => {
    const groups = shelfGroups([KIRAN, ANJALI, RAVI], "te-IN");
    expect(groups.map((g) => g.title)).toEqual(["Speaks Telugu natively", "Speaks Telugu too"]);
    expect(groups[0]!.voices.map((v) => v.label)).toEqual(["Anjali"]);
    expect(groups[1]!.voices.map((v) => v.label)).toEqual(["Kiran", "Ravi"]);
    expect(shelfGroups([KIRAN], "")).toEqual([{ key: "all", title: null, voices: [KIRAN] }]);
  });

  it("says a voice's tags as a person would", () => {
    expect(shelfFacts(MEERA)).toBe("Woman · Calm, warm");
    expect(shelfFacts(RAVI)).toBe("");
  });
});

describe("the shelf on the agent's Voice section", () => {
  const play = vi.fn(() => Promise.resolve());

  beforeEach(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: vi.fn() });
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:part"), revokeObjectURL: vi.fn() });
    play.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says what a Clear voice plays only where one has a sample to play", async () => {
    await renderClientPage(<Shelf />, {
      [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [{ ...ANJALI, preview_available: true }, KIRAN, RAVI, MEERA] },
      [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: "te-IN", engine_voice_id: "engine:ravi" }),
    });
    const clear = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(clear).getByText(CLEAR_SAMPLE_NOTE)).toBeTruthy();
  });

  it("opens on the agent's language, natives first, and filters by tone and gender", async () => {
    await renderClientPage(<Shelf />, {
      [ENGINE_CATALOGUE_PATH]: CATALOGUE,
      [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: "te-IN", engine_voice_id: "engine:ravi" }),
    });
    const clear = await screen.findByRole("group", { name: "Clear voices" });
    expect(within(clear).getByText("Speaks Telugu natively")).toBeTruthy();
    expect(within(clear).getByText("Speaks Telugu too")).toBeTruthy();
    // None of these Clear voices has a sample, so none is promised.
    expect(within(clear).queryByText(CLEAR_SAMPLE_NOTE)).toBeNull();

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Tone" })).getByRole("radio", { name: "Calm" }));
    await waitFor(() => expect(within(clear).queryByRole("radio", { name: /Anjali/ })).toBeNull());
    expect(within(clear).getByRole("radio", { name: /Kiran/ })).toBeTruthy();
    // The voice in use is never filtered away.
    expect(within(clear).getByRole("radio", { name: /Ravi/ })).toBeTruthy();

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Man or woman" })).getByRole("radio", { name: "Woman" }));
    await waitFor(() => expect(within(clear).queryByRole("radio", { name: /Kiran/ })).toBeNull());
    expect(within(screen.getByRole("group", { name: "Studio voices" })).getByRole("radio", { name: /Meera/ })).toBeTruthy();
  });

  it("says when nothing on a rung matches, and puts every voice back on one tap", async () => {
    await renderClientPage(<Shelf />, {
      [ENGINE_CATALOGUE_PATH]: { ...CATALOGUE, voices: [ANJALI, MEERA] },
      [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: "te-IN", engine_voice_id: null }),
    });
    await screen.findByRole("group", { name: "Clear voices" });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Tone" })).getByRole("radio", { name: "Calm" }));
    await screen.findByText("No Clear voice matches.");
    fireEvent.click(screen.getByRole("button", { name: "Show every voice" }));
    await screen.findByRole("radio", { name: /Anjali/ });
  });

  it("speaks the agent's opening in a Studio voice it has not chosen, and saves nothing", async () => {
    const { calls } = await renderClientPage(<Shelf />, {
      [ENGINE_CATALOGUE_PATH]: CATALOGUE,
      [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: "te-IN", engine_voice_id: "engine:anjali" }),
      [`POST ${HEAR_PATH}`]: {
        text: "Namaskaram.",
        language: "te-IN",
        playable: true,
        unavailable_rule: null,
        unavailable_reason: null,
        parts: [{ text: "Namaskaram.", content_type: "audio/mpeg", audio: btoa("a") }],
      },
    });
    const button = await screen.findByRole("button", { name: "Hear Meera saying your opening" });
    // Clear voices have no opening to hear.
    expect(screen.queryByRole("button", { name: /Anjali saying your opening/ })).toBeNull();
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(play).toHaveBeenCalled());
    const heard = calls.find((c) => c.path === HEAR_PATH && c.method === "POST")!;
    expect(JSON.parse(heard.body!)).toEqual({ voice_id: "byok:meera" });
    expect(calls.some((c) => c.path === AGENT_PATH && c.method === "PATCH")).toBe(false);
  });

  it("says the server's reason when the opening cannot be heard", async () => {
    await renderClientPage(<Shelf />, {
      [ENGINE_CATALOGUE_PATH]: CATALOGUE,
      [`GET ${AGENT_PATH}`]: agentRow({ id: AGENT, language_primary: "te-IN" }),
      [`POST ${HEAR_PATH}`]: {
        text: null,
        language: "te-IN",
        playable: false,
        unavailable_rule: "first_words_not_written",
        unavailable_reason: "It has nothing to say yet. Its script is still being written.",
        parts: [],
      },
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Hear Meera saying your opening" }));
    });
    await screen.findByText("It has nothing to say yet. Its script is still being written.");
    expect(play).not.toHaveBeenCalled();
  });
});
