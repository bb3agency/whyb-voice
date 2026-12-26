import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VoiceNow } from "@/app/c/[slug]/agents/panels/publishing";
import type { PendingState } from "@/lib/api/publishing";

import { settledPending } from "./fixtures/sharedReads";

/** A voice as a client is told it: its number, and no name of the platform's (D-1241). */
const anika = { voice_id: "engine:anika", name: "Clear 2", vendor_label: null, provider: null, voice_tier: "clear", catalog: null };

function engineVoiceState(published: boolean): PendingState {
  return settledPending({
    published,
    voice: {
      configured: anika,
      live: published ? anika : null,
      republish_required: false,
      unnamed_note: null,
      headline: published
        ? "Callers hear Clear 2."
        : "This agent is not on the voice platform yet; publishing it will use Clear 2.",
    },
  });
}

describe("VoiceNow with a voice the calling platform supplies", () => {
  it("names the voice in the title, through the server's headline, and prices its rung", () => {
    render(<VoiceNow state={engineVoiceState(true)} published />);

    expect(screen.queryByText("Chosen")).toBeNull();
    expect(screen.getByRole("heading", { name: "Callers hear Clear 2" })).toBeTruthy();
    expect(screen.getByText(/Clear voice, ₹2\.50 a minute/)).toBeTruthy();
  });

  it("says it is used once switched on before the agent is published, with no rate yet", () => {
    render(<VoiceNow state={engineVoiceState(false)} published={false} />);

    expect(screen.getByText("Chosen, used once switched on")).toBeTruthy();
    expect(
      screen.getByText("This agent is not on the voice platform yet; publishing it will use Clear 2."),
    ).toBeTruthy();
    // The rate priced is the LIVE voice's, and nothing is live yet.
    expect(screen.queryByText(/a minute/)).toBeNull();
  });
});
