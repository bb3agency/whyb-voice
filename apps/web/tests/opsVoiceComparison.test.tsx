import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import VoiceComparisonPage from "@/app/admin/ops/voice-comparison/page";
import {
  COMPARISON_ROUNDS_PATH,
  COMPARISON_SENTENCES_PATH,
  COMPARISON_SETUP_PATH,
  COMPARISON_VOICES_PATH,
  roundPath,
  trialPath,
  type ComparisonSummary,
} from "@/lib/api/opsVoiceComparison";

import {
  COMPARISON_ROUND,
  COMPARISON_ROUNDS,
  COMPARISON_ROUND_ID as ROUND_ID,
  COMPARISON_SENTENCES,
  COMPARISON_SETUP,
  COMPARISON_TRIAL_ID as TRIAL_ID,
  COMPARISON_VOICES,
} from "./fixtures/voiceComparison";
import { problem, renderAdminPage, stubDownloads } from "./harness";

/**
 * Ops > Voice comparison (D-946). What the screen must get right, worst failure first:
 *
 * 1. Before a round is finished nothing on screen names a voice or a provider.
 * 2. A rating sends both scores and the preference for the pair named.
 * 3. It fits a 375px phone and a session without ops:manage is told so.
 */

const SUPERADMIN: AdminMe = {
  user_id: "0192f0aa-7777-7000-8000-0000000000e1",
  realm: "admin",
  role: "superadmin",
  permissions: ["ops:manage"],
};

const OPERATOR: AdminMe = {
  ...SUPERADMIN,
  role: "operator",
  permissions: ["org:read"],
};

const SUMMARY: ComparisonSummary = {
  round_id: ROUND_ID,
  finished_at: "2026-11-01T07:00:00Z",
  pairs: 1,
  no_preference: 0,
  voices: [
    {
      provider: "cartesia",
      vendor_id: "car-1",
      label: "Priya Studio",
      heard: 1,
      mean_naturalness: 4,
      preferred: 1,
      not_preferred: 0,
      no_preference: 0,
      made_ms: 1234,
    },
    {
      provider: "sarvam",
      vendor_id: "anushka",
      label: "Anushka",
      heard: 1,
      mean_naturalness: 3,
      preferred: 0,
      not_preferred: 1,
      no_preference: 0,
      made_ms: null,
    },
  ],
  providers: [
    {
      provider: "cartesia",
      voices: 1,
      heard: 1,
      mean_naturalness: 4,
      preferred: 1,
      preferred_share: 1,
      characters: 17,
    },
    {
      provider: "sarvam",
      voices: 1,
      heard: 1,
      mean_naturalness: 3,
      preferred: 0,
      preferred_share: 0,
      characters: 17,
    },
  ],
  cost_note: "Each provider bills our own account per character spoken.",
};

function routes(extra: Record<string, unknown> = {}) {
  return {
    [ADMIN_ME_PATH]: SUPERADMIN,
    [COMPARISON_SETUP_PATH]: COMPARISON_SETUP,
    [COMPARISON_VOICES_PATH]: COMPARISON_VOICES,
    // The round's language is asked for by name; Telugu is the picker's first.
    [`${COMPARISON_SENTENCES_PATH}?language=te-IN`]: COMPARISON_SENTENCES,
    [COMPARISON_ROUNDS_PATH]: COMPARISON_ROUNDS,
    [`POST ${COMPARISON_ROUNDS_PATH}`]: COMPARISON_ROUND,
    [roundPath(ROUND_ID)]: COMPARISON_ROUND,
    [`PUT ${trialPath(TRIAL_ID)}`]: {
      ...COMPARISON_ROUND.trials[0],
      rating_a: 4,
      rating_b: 2,
      preference: "a",
      rated: true,
    },
    ...extra,
  };
}

let restore: (() => void) | null = null;
// A fold remembers how it was left, so each test starts from a browser that has none saved.
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  restore?.();
  restore = null;
});

describe("Ops > Voice comparison", () => {
  it("opens on the new round while there is none to go on with", async () => {
    renderAdminPage(<VoiceComparisonPage />, routes({ [COMPARISON_ROUNDS_PATH]: { ...COMPARISON_ROUNDS, rounds: [] } }));
    expect(await screen.findByText("No rounds yet.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Start the round" })).toBeTruthy();
    // Already open, so the header does not offer to open it, and there is nothing to cancel back to.
    expect(screen.queryByRole("button", { name: "New round" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("links to the key of a provider that is not ready", async () => {
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [COMPARISON_SETUP_PATH]: { ...COMPARISON_SETUP, gnani_ready: false } }),
    );
    // Two of the three can be compared, so the row stays folded and names the third.
    await waitFor(() => expect(screen.getByRole("button", { name: "Set-up" }).closest("section")!.textContent).toContain("Sarvam, Cartesia readyGnani not ready"));
    expect(screen.queryByRole("link", { name: "Open the Gnani key" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set-up" }));
    const link = await screen.findByRole("link", { name: "Open the Gnani key" });
    expect(link.getAttribute("href")).toContain("gnani_api_key");
    expect(screen.queryByRole("link", { name: "Open the Sarvam key" })).toBeNull();
  });

  it("opens Sarvam's voice key, the one a round speaks with", async () => {
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [COMPARISON_SETUP_PATH]: { ...COMPARISON_SETUP, sarvam_ready: false, gnani_ready: false } }),
    );
    const link = await screen.findByRole("link", { name: "Open the Sarvam key" });
    expect(link.getAttribute("href")).toContain("credential=sarvam_voice_api_key");
  });

  it("opens the set-up by itself while there are too few voices to compare", async () => {
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [COMPARISON_SETUP_PATH]: { ...COMPARISON_SETUP, sarvam_ready: true, cartesia_ready: false, gnani_ready: false } }),
    );
    expect(await screen.findByRole("link", { name: "Open the Cartesia key" })).toBeTruthy();
  });

  it("stands the reader on the new round's title once it starts", async () => {
    renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    fireEvent.click(await screen.findByLabelText(/Priya Studio/));
    fireEvent.click(screen.getByLabelText(/Anushka/));
    fireEvent.click(screen.getByRole("button", { name: "Start the round" }));
    await screen.findByRole("region", { name: "Pair 1 of 1" });
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Telugu test"));
  });

  it("goes on to the next pair not rated yet, with the keyboard on its first voice", async () => {
    const [first] = COMPARISON_ROUND.trials;
    const trials = [1, 2, 3].map((position) => ({
      ...first!,
      id: position === 1 ? TRIAL_ID : `0192f0aa-0000-7000-8000-00000000b00${position}`,
      position,
      rated: position === 2,
    }));
    // As the server does: the round read again after the save already counts this pair as rated.
    let saved = false;
    const rated = () => trials.map((trial) => (saved && trial.id === TRIAL_ID ? { ...trial, rated: true } : trial));
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({
        [roundPath(ROUND_ID)]: () => ({ ...COMPARISON_ROUND, pairs: 3, rated: saved ? 2 : 1, trials: rated() }),
        // The save waits for the list of rounds to be read again, and that read takes time.
        [COMPARISON_ROUNDS_PATH]: () =>
          saved
            ? new Promise((resolve) => setTimeout(() => resolve(new Response(JSON.stringify(COMPARISON_ROUNDS), { status: 200, headers: { "content-type": "application/json" } })), 150))
            : COMPARISON_ROUNDS,
        [`PUT ${trialPath(TRIAL_ID)}`]: () => {
          saved = true;
          return { ...trials[0]!, rated: true, rating_a: 4, rating_b: 2, preference: "a" };
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 3" });
    for (const [group, score] of [["Voice A: how natural?", "4"], ["Voice B: how natural?", "2"]] as const) {
      fireEvent.click(within(within(pair).getByRole("group", { name: group })).getByLabelText(score));
    }
    fireEvent.click(within(pair).getByLabelText("Voice A"));
    fireEvent.click(within(pair).getByRole("button", { name: "Save and next" }));
    const next = await screen.findByRole("region", { name: "Pair 3 of 3" });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(next).getByRole("button", { name: "Play Voice A" })),
    );
  });

  it("makes finishing the main button only once every pair is rated", async () => {
    const [trial] = COMPARISON_ROUND.trials;
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [roundPath(ROUND_ID)]: { ...COMPARISON_ROUND, rated: 1, trials: [{ ...trial!, rated: true }] } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    expect(await screen.findByRole("button", { name: "Save this pair" })).toBeTruthy();
    expect(screen.queryByText("Rate every pair first.")).toBeNull();
    expect(screen.getByRole("button", { name: "Pair 1, rated" })).toBeTruthy();
  });

  it("opens the round its address names, and leads back to all of them", async () => {
    window.history.replaceState(null, "", `?round=${ROUND_ID}`);
    renderAdminPage(<VoiceComparisonPage />, routes());
    expect(await screen.findByRole("region", { name: "Pair 1 of 1" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All rounds" }).getAttribute("href")).toBe("/admin/ops/voice-comparison");
  });

  it("keeps the scores of a pair while another one is looked at", async () => {
    const [first] = COMPARISON_ROUND.trials;
    const trials = [1, 2].map((position) => ({ ...first!, id: `0192f0aa-0000-7000-8000-00000000c00${position}`, position }));
    renderAdminPage(<VoiceComparisonPage />, routes({ [roundPath(ROUND_ID)]: { ...COMPARISON_ROUND, pairs: 2, trials } }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const score = (pair: HTMLElement) =>
      within(within(pair).getByRole("group", { name: "Voice A: how natural?" })).getByLabelText("4") as HTMLInputElement;
    fireEvent.click(score(await screen.findByRole("region", { name: "Pair 1 of 2" })));
    fireEvent.click(screen.getByRole("button", { name: "Pair 2" }));
    expect(score(await screen.findByRole("region", { name: "Pair 2 of 2" })).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Pair 1" }));
    expect(score(await screen.findByRole("region", { name: "Pair 1 of 2" })).checked).toBe(true);
  });

  it("keeps the name and the voices chosen when the language changes", async () => {
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [`${COMPARISON_SENTENCES_PATH}?language=hi-IN`]: { ...COMPARISON_SENTENCES, sentences: ["Second language line."] } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    fireEvent.click(await screen.findByLabelText(/Priya Studio/));
    fireEvent.change(screen.getByLabelText("Name (optional)"), { target: { value: "Which one" } });
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "hi-IN" } });
    expect(await screen.findByDisplayValue("Second language line.")).toBeTruthy();
    expect((screen.getByLabelText(/Priya Studio/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByDisplayValue("Which one")).toBeTruthy();
  });

  it("names no voice and no provider on a pair before the round is finished", async () => {
    renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 1" });
    expect(
      within(pair).getByRole("button", { name: "Play Voice A" }),
    ).toBeTruthy();
    expect(
      within(pair).getByRole("button", { name: "Play Voice B" }),
    ).toBeTruthy();
    for (const hidden of [
      "Cartesia",
      "Sarvam",
      "Priya Studio",
      "Anushka",
      "car-1",
      "anushka",
    ]) {
      expect(pair.textContent).not.toContain(hidden);
    }
    expect(screen.queryByText("Priya Studio")).toBeNull();
  });

  it("rates a pair with both scores and the preference", async () => {
    const page = renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 1" });
    fireEvent.click(
      within(
        within(pair).getByRole("group", { name: "Voice A: how natural?" }),
      ).getByLabelText("4"),
    );
    fireEvent.click(
      within(
        within(pair).getByRole("group", { name: "Voice B: how natural?" }),
      ).getByLabelText("2"),
    );
    fireEvent.click(within(pair).getByLabelText("Voice A"));
    fireEvent.click(
      within(pair).getByRole("button", { name: "Save and next" }),
    );
    await waitFor(() =>
      expect(page.calls.some((c) => c.method === "PUT")).toBe(true),
    );
    const put = page.calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe(trialPath(TRIAL_ID));
    expect(JSON.parse(put?.body ?? "{}")).toEqual({
      rating_a: 4,
      rating_b: 2,
      preference: "a",
    });
  });

  it("loads a clip again when it is pressed after a failed load", async () => {
    // jsdom has no media playback; this file is isolated, so the stubs need no undoing.
    stubDownloads();
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    let attempts = 0;
    const page = renderAdminPage(
      <VoiceComparisonPage />,
      routes({
        [`${trialPath(TRIAL_ID)}/audio?side=a`]: () => {
          attempts += 1;
          return attempts === 1
            ? problem(503, { title: "Unavailable", status: 503 })
            : // Bytes, not a jsdom Blob: Node's Response cannot read one and throws,
              // which the client reports as a failed load.
              new Response(new TextEncoder().encode("RIFF"), {
                status: 200,
                headers: { "content-type": "audio/wav" },
              });
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 1" });
    const button = within(pair).getByRole("button", { name: "Play Voice A" });
    fireEvent.click(button);
    await within(pair).findByText(/Voice A did not load/);
    await waitFor(() => expect(button.matches(":disabled")).toBe(false));
    fireEvent.click(button);
    await waitFor(() =>
      expect(
        page.calls.filter((c) => c.path.endsWith("/audio?side=a")),
      ).toHaveLength(2),
      { timeout: 5000 },
    );
    await waitFor(() =>
      expect(within(pair).queryByText(/Voice A did not load/)).toBeNull(),
      { timeout: 5000 },
    );
  });

  it("lists the voices of the round's own language first, and tells two of one name apart", async () => {
    const voice = (vendor_id: string, label: string, language: string) => ({ vendor_id, label, language, gender: "male" });
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({
        [COMPARISON_VOICES_PATH]: {
          ...COMPARISON_VOICES,
          sarvam: [
            voice("shubh_hi_ads", "Shubh (ads)", "hi-IN"),
            voice("shubh_en_ads", "Shubh (ads)", "en-IN"),
            voice("shubh_enhi_ads", "Shubh (ads)", "hi-IN"),
            voice("vijay_te", "Vijay (sales)", "te-IN"),
          ],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    const names = within(await screen.findByRole("group", { name: "Sarvam voices" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(names).toEqual([
      "Vijay (sales) · Telugu · Male",
      "Shubh (ads) · Hindi · Maleshubh_hi_ads",
      "Shubh (ads) · English (India) · Male",
      "Shubh (ads) · Hindi · Maleshubh_enhi_ads",
    ]);
  });

  it("offers no voice of a company whose key is not saved: its clips would never play", async () => {
    renderAdminPage(<VoiceComparisonPage />, routes({ [COMPARISON_SETUP_PATH]: { ...COMPARISON_SETUP, gnani_ready: false } }));
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    const gnani = await screen.findByRole("group", { name: "Gnani voices" });
    await waitFor(() => expect(gnani.textContent).toContain("Its key is not saved yet"));
    expect(within(gnani).queryByRole("checkbox")).toBeNull();
    expect(screen.getByLabelText(/Anushka/)).toBeTruthy();
  });

  it("starts a round with the picked voices and the default sentences", async () => {
    const page = renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    fireEvent.click(await screen.findByLabelText(/Priya Studio/));
    fireEvent.click(screen.getByLabelText(/Anushka/));
    await screen.findByText("2 pairs to rate.");
    fireEvent.click(screen.getByRole("button", { name: "Start the round" }));
    await waitFor(() =>
      expect(
        page.calls.some(
          (c) => c.method === "POST" && c.path === COMPARISON_ROUNDS_PATH,
        ),
      ).toBe(true),
    );
    const post = page.calls.find(
      (c) => c.method === "POST" && c.path === COMPARISON_ROUNDS_PATH,
    );
    expect(JSON.parse(post?.body ?? "{}")).toEqual({
      title: "",
      language: "te-IN",
      cartesia_voice_ids: ["car-1"],
      sarvam_voice_ids: ["anushka"],
      gnani_voice_ids: [],
      sentences: ["నమస్కారం అండి", "వన్ ట్వంటీ రూపీస్"],
    });
  });

  it("holds a round whose sentences the API would refuse, and says which limit", async () => {
    const page = renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "New round" }));
    fireEvent.click(await screen.findByLabelText(/Priya Studio/));
    fireEvent.click(screen.getByLabelText(/Anushka/));
    const box = screen.getByLabelText(/Sentences, one per line/);

    fireEvent.change(box, { target: { value: Array.from({ length: 21 }, (_, i) => `Line ${i}`).join("\n") } });
    expect(await screen.findByText("Keep to 20 sentences: there are 21.")).toBeTruthy();
    fireEvent.change(box, { target: { value: "x".repeat(201) } });
    expect(await screen.findByText("1 sentence is over 200 characters.")).toBeTruthy();
    fireEvent.change(box, { target: { value: `${"x".repeat(201)}\n${"y".repeat(201)}` } });
    expect(await screen.findByText("2 sentences are over 200 characters.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start the round" }));
    expect(page.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("reveals the providers once the round is finished, with the CSV", async () => {
    const finished = {
      ...COMPARISON_ROUND,
      finished_at: "2026-11-01T07:00:00Z",
      rated: 1,
    };
    renderAdminPage(
      <VoiceComparisonPage />,
      routes({
        [roundPath(ROUND_ID)]: finished,
        [`${roundPath(ROUND_ID)}/summary`]: SUMMARY,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const table = await screen.findByRole("table", {
      name: "Each voice, revealed",
    });
    expect(within(table).getByText("Priya Studio")).toBeTruthy();
    expect(within(table).getByText("Sarvam")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeTruthy();
  });

  it("holds Save and next, with its reason, until both scores and a choice are in", async () => {
    const page = renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 1" });
    const save = within(pair).getByRole("button", { name: "Save and next" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    within(pair).getByText("Score both voices and choose one first.");
    fireEvent.click(save);
    expect(page.calls.some((c) => c.method === "PUT")).toBe(false);

    fireEvent.click(
      within(
        within(pair).getByRole("group", { name: "Voice A: how natural?" }),
      ).getByLabelText("4"),
    );
    fireEvent.click(
      within(
        within(pair).getByRole("group", { name: "Voice B: how natural?" }),
      ).getByLabelText("2"),
    );
    fireEvent.click(within(pair).getByLabelText("Voice A"));
    expect(save.getAttribute("aria-disabled")).toBeNull();
    expect(within(pair).queryByText("Score both voices and choose one first.")).toBeNull();
  });

  it("shows the CSV download working, and releases it with the refusal when it fails", async () => {
    stubDownloads();
    const finished = { ...COMPARISON_ROUND, finished_at: "2026-11-01T07:00:00Z", rated: 1 };
    const page = renderAdminPage(
      <VoiceComparisonPage />,
      routes({
        [roundPath(ROUND_ID)]: finished,
        [`${roundPath(ROUND_ID)}/summary`]: SUMMARY,
        [`${roundPath(ROUND_ID)}/export`]: problem(503, { title: "Export unavailable", status: 503 }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const download = await screen.findByRole("button", { name: "Export CSV" });
    fireEvent.click(download);
    expect(download.getAttribute("aria-busy")).toBe("true");
    // A second press while the first is out sends nothing.
    fireEvent.click(download);
    await screen.findByText("Export unavailable");
    expect(page.calls.filter((c) => c.path.endsWith("/export"))).toHaveLength(1);
    expect(download.getAttribute("aria-busy")).toBeNull();
    expect(download.getAttribute("aria-disabled")).toBeNull();
  });

  it("fits a 375px phone: the two voices stack and every choice row wraps", async () => {
    const width = window.innerWidth;
    window.innerWidth = 375;
    restore = () => {
      window.innerWidth = width;
    };
    renderAdminPage(<VoiceComparisonPage />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Open Telugu test" }));
    const pair = await screen.findByRole("region", { name: "Pair 1 of 1" });
    const sides = within(pair)
      .getByRole("button", { name: "Play Voice A" })
      .closest(".flex-col");
    expect(sides?.className).toContain("sm:flex-row");
    for (const group of within(pair).getAllByRole("group")) {
      const row = group.querySelector("div");
      expect(row?.className).toContain("flex-wrap");
    }
    // Nothing on the screen asks for a fixed width wider than the phone.
    expect(document.body.innerHTML).not.toMatch(
      /\b(min-)?w-\[(3[5-9]\d|[4-9]\d\d)px\]/,
    );
  });

  it("tells a session without ops:manage that it may not run the comparison", async () => {
    const page = renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [ADMIN_ME_PATH]: OPERATOR }),
    );
    expect(
      await screen.findByText(/run the blind voice comparison/),
    ).toBeTruthy();
    expect(
      page.calls.some((c) => c.path.startsWith("/v1/ops/voice-comparison")),
    ).toBe(false);
  });

  it("compares any two providers, and counts the pairs between all three", async () => {
    const page = renderAdminPage(
      <VoiceComparisonPage />,
      routes({ [COMPARISON_ROUNDS_PATH]: { ...COMPARISON_ROUNDS, rounds: [] } }),
    );
    fireEvent.click(await screen.findByLabelText(/Lakshmi/));
    expect(screen.getByText("0 pairs to rate.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Anushka/));
    expect(screen.getByText("2 pairs to rate.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Priya Studio/));
    expect(screen.getByText("6 pairs to rate.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Priya Studio/));
    fireEvent.click(screen.getByRole("button", { name: "Start the round" }));
    await waitFor(() =>
      expect(JSON.parse(page.calls.find((call) => call.method === "POST")?.body ?? "{}")).toMatchObject({
        cartesia_voice_ids: [],
        sarvam_voice_ids: ["anushka"],
        gnani_voice_ids: ["gnani-v3-lakshmi"],
      }),
    );
  });
});
