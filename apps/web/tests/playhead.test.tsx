/** Playing a recording draws the line being spoken and leaves the rest of a long call alone. */

import { act, render, screen } from "@testing-library/react";
import { Profiler, useState } from "react";
import { expect, it, vi } from "vitest";

import { KeyMomentsCard } from "@/app/c/[slug]/calls/[callId]/KeyMomentsCard";
import { TranscriptCard } from "@/app/c/[slug]/calls/[callId]/TranscriptCard";
import type { CallDetail } from "@/lib/api/client";
import type { CallMoment } from "@/lib/callMoments";
import { createPlayhead, type Playhead } from "@/lib/playhead";

type Turn = NonNullable<CallDetail["transcript"]>[number];
const turns = Array.from({ length: 300 }, (_, i): Turn => ({
  idx: i,
  speaker: i % 2 ? "caller" : "agent",
  text: `Line ${i}`,
  start_ms: i * 5000,
  start_approximate: false,
  likely_cut_off: false,
  phone_company: false,
  redacted: false,
}));
const detail = { status: "completed", summary_state: "ready", translation_state: "not_needed", language: "en-IN", agent_name: "Asha", lead_name: "Ravi" } as const;
const access = { allowed: true, reason: null, unknown: false } as never;
const nothing = () => undefined;
const seek = vi.fn();

function Conversation({ playhead, marker }: { playhead: Playhead; marker: (turn: Turn) => null }) {
  return (
    <TranscriptCard
      detail={detail} turns={turns} view="original" onViewChange={nothing}
      english={{ access, onRetry: nothing, pending: false, error: null }}
      showingRaw={false} showRaw={false} rawError={null} rawPending={false} onRetryRaw={nothing} rawAccess={access}
      onToggleRaw={nothing} player={null} noRecording={false} audioLoaded playhead={playhead} onSeek={seek} marker={marker}
    />
  );
}

it("draws a line again when the light reaches or leaves it, and no other", () => {
  const playhead = createPlayhead();
  const drawn: number[] = [];
  const marker = (turn: Turn) => {
    drawn.push(turn.idx);
    return null;
  };
  const commits = vi.fn();
  render(<Profiler id="call" onRender={commits}><Conversation playhead={playhead} marker={marker} /></Profiler>);
  expect(new Set(drawn).size).toBe(300);
  const says = (seconds: number) => act(() => playhead.set(seconds));
  says(10);
  expect(screen.getByRole("button", { name: "Play from 0:10" }).getAttribute("aria-current")).toBe("true");
  drawn.length = 0;
  commits.mockClear();
  for (const at of [10.25, 10.5, 10.75, 11, 12, 14.9]) says(at);
  expect(commits).not.toHaveBeenCalled();
  says(15);
  expect([...new Set(drawn)].sort()).toEqual([2, 3]);
  expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
});

it("still lights the line that was pressed, and plays from it", () => {
  const playhead = createPlayhead();
  render(<Conversation playhead={playhead} marker={() => null} />);
  act(() => screen.getByRole("button", { name: "Play from 0:20" }).click());
  expect(seek).toHaveBeenCalledWith(20_000);
  act(() => playhead.set(20));
  expect(document.querySelector('[aria-current="true"]')?.getAttribute("data-turn")).toBe("4");
});

it("lights the key moment being played", () => {
  const playhead = createPlayhead();
  const moments = [10_000, 60_000].map((at_ms, i): CallMoment => ({
    turn_idx: i, kind: "field_captured", at_ms, label: `Moment ${i}`, category: "details", precision: "exact", source: "derived", importance: 1,
  }));
  const commits = vi.fn();
  function Card() {
    const [held] = useState(playhead);
    return <KeyMomentsCard moments={moments} playhead={held} onPlay={nothing} canPlay />;
  }
  render(<Profiler id="moments" onRender={commits}><Card /></Profiler>);
  expect(document.querySelector('[aria-current="true"]')).toBeNull();
  act(() => playhead.set(61));
  expect(document.querySelector('[aria-current="true"]')?.textContent).toContain("Moment 1");
  commits.mockClear();
  act(() => playhead.set(62));
  expect(commits).not.toHaveBeenCalled();
});
