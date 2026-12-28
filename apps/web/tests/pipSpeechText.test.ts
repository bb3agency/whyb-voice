import { describe, expect, it } from "vitest";

import { ApiProblem } from "@/lib/api/client";
import {
  PAUSE_MS,
  PAUSE_WANTED_FROM_S,
  PIECE_MAX_S,
  endsPiece,
  isQuiet,
  loudness,
  placeAfterEdit,
  speechProblem,
  withWords,
} from "@/lib/copilot/speech";

/** Speaking to Pip (D-1319): the rules that need no microphone. */

describe("where a recording is cut", () => {
  const talking = { quietMs: 0, heardAnything: true };

  it("ends a piece at a pause, once there is enough of it to be worth sending", () => {
    expect(endsPiece({ pieceS: PAUSE_WANTED_FROM_S - 1, quietMs: PAUSE_MS, heardAnything: true })).toBe(false);
    expect(endsPiece({ pieceS: PAUSE_WANTED_FROM_S, quietMs: PAUSE_MS - 1, heardAnything: true })).toBe(false);
    expect(endsPiece({ pieceS: PAUSE_WANTED_FROM_S, quietMs: PAUSE_MS, heardAnything: true })).toBe(true);
  });

  it("ends one before the 30 seconds the provider takes, for a person who never pauses", () => {
    expect(PIECE_MAX_S).toBeLessThan(30);
    expect(endsPiece({ pieceS: PIECE_MAX_S - 0.1, ...talking })).toBe(false);
    expect(endsPiece({ pieceS: PIECE_MAX_S, ...talking })).toBe(true);
  });

  it("does not take a browser that cannot say how loud it is for a long pause", () => {
    expect(endsPiece({ pieceS: 20, quietMs: 20_000, heardAnything: false })).toBe(false);
  });

  it("hears a pause in a noisy shop, against the voice in it", () => {
    expect(isQuiet(0.03, 0.2)).toBe(true);
    expect(isQuiet(0.08, 0.2)).toBe(false);
    expect(loudness(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(loudness(new Float32Array(0))).toBe(0);
  });
});

describe("putting the words in the box", () => {
  it.each([
    ["", 0, "how many calls", "how many calls", 14],
    ["Show me", 7, "today's calls", "Show me today's calls", 21],
    ["Show me ", 8, "today's calls", "Show me today's calls", 21],
    ["Show calls", 5, "missed", "Show missed calls", 11],
    ["Show calls", 4, "missed", "Show missed calls", 11],
    ["Is it ?", 6, "open", "Is it open?", 10],
    ["ఈ వారం", 6, "calls ఎన్ని", "ఈ వారం calls ఎన్ని", 18],
  ])("puts them in %j at %i", (text, at, words, result, end) => {
    expect(withWords(text, at, words)).toEqual({ text: result, at: end });
  });
});

describe("the place the next words go, while the person types", () => {
  it.each([
    ["typed before it", "calls today", "missed calls today", 5, 12],
    ["deleted before it", "show missed calls", "missed calls", 11, 6],
    ["typed after it", "calls today", "calls today please", 5, 5],
    ["typed at it", "calls", "calls, all", 5, 10],
    ["a word before it corrected", "shaw calls", "show calls", 10, 10],
    ["what follows it replaced", "calls today", "calls tomorrow", 6, 6],
    ["everything deleted", "calls today", "", 5, 0],
  ])("%s", (_what, was, now, at, moved) => {
    expect(placeAfterEdit(was, now, at)).toBe(moved);
  });
});

describe("what a failure says", () => {
  const refusal = (code: string, status: number, retryable: boolean) =>
    new ApiProblem(status, { type: `https://whybvoice.com/problems/${code}`, detail: "What it is.", remediation: "What to do.", retryable });

  it("offers the same recording again only where that can help", () => {
    expect(speechProblem(refusal("copilot_speech_busy", 503, true))).toEqual({ say: "What it is. What to do.", again: true, goOn: true });
    expect(speechProblem(refusal("copilot_speech_unreadable", 422, false))).toMatchObject({ again: false, goOn: true });
    expect(speechProblem(refusal("copilot_speech_daily_limit", 429, false))).toMatchObject({ again: false, goOn: false });
  });

  it("keeps what was said when nothing answered at all", () => {
    expect(speechProblem(new TypeError("Failed to fetch"))).toMatchObject({ again: true, goOn: true });
  });
});
