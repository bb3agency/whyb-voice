import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VoicePreviewButton } from "@/components/voicePreviewButton";
import type { Session } from "@/lib/api/client";

const clip = { data: undefined as Blob | undefined, isFetching: false, isError: false, error: null, refetch: vi.fn() };
/** The clip of one voice, for the tests with two of them. */
const clips: Record<string, typeof clip> = {};
vi.mock("@/lib/api/voicePreview", () => ({
  useVoicePreview: (_session: unknown, _path: string, voiceId: string) => clips[voiceId] ?? clip,
}));

const session = { orgSlug: "acme" } as unknown as Session;

describe("a voice preview the browser will not start", () => {
  beforeEach(() => {
    clip.data = undefined;
    URL.createObjectURL = vi.fn(() => "blob:clip");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it("says the clip is ready and to tap again, rather than silently going back to Play", async () => {
    // The first press fetches the clip; play() then runs after the press, which a browser
    // that starts sound only from a tap refuses with NotAllowedError.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(
      new DOMException("play() needs a user gesture", "NotAllowedError"),
    );
    const { rerender } = render(
      <VoicePreviewButton session={session} path="/v1/voices/preview" voiceId="v1" label="Asha" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    clip.data = new Blob(["x"], { type: "audio/mpeg" });
    await act(async () => {
      rerender(<VoicePreviewButton session={session} path="/v1/voices/preview" voiceId="v1" label="Asha" />);
    });

    expect(await screen.findByText("Ready. Tap again to listen.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play the preview of Asha" })).toBeTruthy();

    // The next press starts it and the line goes.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    expect(screen.queryByText("Ready. Tap again to listen.")).toBeNull();
  });
});

describe("two voices, and one voice in another language", () => {
  const button = (voiceId: string, label: string) => (
    <VoicePreviewButton key={voiceId} session={session} path="/v1/voices/preview" voiceId={voiceId} label={label} />
  );
  let sounding: HTMLMediaElement[];
  beforeEach(() => {
    sounding = [];
    let made = 0;
    URL.createObjectURL = vi.fn(() => `blob:${++made}`);
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      sounding = [this];
      fireEvent.play(this);
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
      sounding = sounding.filter((one) => one !== this);
      fireEvent.pause(this);
    });
    clips.slow = { ...clip, data: undefined };
    clips.quick = { ...clip, data: undefined };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete clips.slow;
    delete clips.quick;
  });

  it("plays the one pressed last, though the other's clip comes after it", async () => {
    const both = () => (
      <>
        {button("slow", "Asha")}
        {button("quick", "Ravi")}
      </>
    );
    const { rerender } = render(both());
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Ravi" }));
    clips.quick!.data = new Blob(["r"]);
    await act(async () => rerender(both()));
    expect(screen.getByRole("button", { name: "Pause the preview of Ravi" })).toBeTruthy();
    clips.slow!.data = new Blob(["a"]);
    await act(async () => rerender(both()));
    expect(screen.getByRole("button", { name: "Pause the preview of Ravi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play the preview of Asha" })).toBeTruthy();
    // Its clip is here now, so the next press plays it at once.
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    expect(screen.getByRole("button", { name: "Pause the preview of Asha" })).toBeTruthy();
  });

  it("stops when its clip is changed for another language's, and plays again on a press", async () => {
    clips.slow!.data = new Blob(["telugu"]);
    const { rerender } = render(button("slow", "Asha"));
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    expect(sounding).toHaveLength(1);
    clips.slow!.data = new Blob(["hindi"]);
    await act(async () => rerender(button("slow", "Asha")));
    expect(sounding).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Play the preview of Asha" }));
    expect(sounding).toHaveLength(1);
  });
});
