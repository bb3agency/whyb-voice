import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { beatAt, callClock, layOut, wordsOf } from "@/components/marketing/home/mockups/callTimeline";
import { HeroCall } from "@/components/marketing/home/mockups/heroCall";
import heroCalls from "@/components/marketing/home/mockups/heroCalls.json";

const reader = vi.hoisted(() => ({ reduced: false }));
vi.mock("@/components/marketing/motion", () => ({ useMotion: () => reader }));

type Turn = { who: "Agent" | "Caller"; lang: string; says: string; heard?: readonly { from: number; to: number; value: string }[] };
const CALLS = heroCalls.calls.map((call) => ({ ...call, turns: call.turns as readonly Turn[], time: layOut(call.turns as readonly Turn[]) }));
const [FIRST, SECOND] = [CALLS[0]!, CALLS[1]!];
const detailsOf = ({ turns }: { turns: readonly Turn[] }) => turns.flatMap(({ heard = [] }) => heard.map(({ value }) => value)).join(", ");

describe.each(CALLS)("the timeline of the $example's call", ({ turns: CALL_TURNS, time: CALL }) => {
  it("says every word once, in order, inside the call", () => {
    const words = CALL_TURNS.map(({ says }) => wordsOf(says));
    const spoken = CALL.beats.filter(({ phase, words: n }) => phase === "live" && n > 0);
    expect(spoken.map(({ turn, words: n }) => words[turn]![n - 1])).toEqual(words.flat());
    expect(words.map((line) => line.join(" "))).toEqual(CALL_TURNS.map(({ says }) => says));
    const times = CALL.beats.map(({ at }) => at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(CALL.total).toBeGreaterThan(CALL.hungUp);
  });

  it("makes sound only while somebody is speaking, in that speaker's voice", () => {
    expect(CALL.sounds.some(({ who }) => who === "Agent")).toBe(true);
    expect(CALL.sounds.some(({ who }) => who === "Caller")).toBe(true);
    for (const { who, level } of CALL.sounds) expect(level > 0).toBe(who !== null);
  });

  it("counts from the moment the call is answered and stops when it ends", () => {
    expect(callClock(CALL, 0)).toBe("0:00");
    expect(callClock(CALL, CALL.answered + 7200)).toBe("0:07");
    expect(callClock(CALL, CALL.total)).toBe(callClock(CALL, CALL.hungUp));
    expect(beatAt(CALL.beats, CALL.total)).toBe(CALL.beats.length - 1);
  });

  it("marks only words the line really has", () => {
    const marks = CALL_TURNS.flatMap(({ says, heard = [] }) => heard.map((run) => ({ ...run, last: wordsOf(says).length - 1 })));
    expect(marks.length).toBeGreaterThan(0);
    for (const { from, to, last } of marks) {
      expect(from).toBeLessThanOrEqual(to);
      expect(to).toBeLessThanOrEqual(last);
    }
  });
});

describe("the hero's calls together", () => {
  it("are heard in every language an agent speaks, so the site reads as made for all of them", () => {
    expect(new Set(CALLS.flatMap(({ turns }) => turns.map(({ lang }) => lang)))).toEqual(new Set(["hi", "te", "en"]));
  });
});

describe("the hero's call", () => {
  let clock: { currentTime: number; play: () => void; pause: () => void; cancel: () => void };
  beforeEach(() => {
    reader.reduced = false;
    vi.useFakeTimers();
    clock = { currentTime: 0, play: vi.fn(), pause: vi.fn(), cancel: vi.fn() };
    Object.assign(Element.prototype, { animate: vi.fn(() => clock) });
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private tell: (entries: { isIntersecting: boolean }[]) => void) {}
        observe() {
          this.tell([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (Element.prototype as { animate?: unknown }).animate;
  });

  /** The animation's clock and the timers, moved on together as a browser moves them. */
  const pass = (ms: number) => {
    for (let gone = 0; gone < ms; gone += 50) {
      act(() => {
        clock.currentTime += 50;
        vi.advanceTimersByTime(50);
      });
    }
  };

  const savedLead = () => screen.getByText("New lead saved").nextElementSibling?.textContent;
  const pressed = () => screen.getAllByRole("button", { pressed: true }).map((button) => button.textContent);

  it("fills the lead as the caller is heard, saves it, then another business rings", () => {
    render(<HeroCall />);
    expect(screen.getByText("Listening")).toBeTruthy();
    expect(pressed()).toEqual([FIRST.trade]);
    pass(FIRST.time.hungUp - clock.currentTime + 100);
    expect(savedLead()).toBe(detailsOf(FIRST));
    pass(FIRST.time.total - FIRST.time.hungUp);
    expect(screen.getByText("Incoming call")).toBeTruthy();
    expect(pressed()).toEqual([SECOND.trade]);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(SECOND.label);
  });

  it("comes back to the first business after the last", () => {
    render(<HeroCall />);
    const last = CALLS.at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: last.trade }));
    clock.currentTime = 0;
    pass(last.time.total + 50);
    expect(pressed()).toEqual([FIRST.trade]);
  });

  it("says of every call that it is an example, and of which kind of business", () => {
    render(<HeroCall />);
    for (const { trade, example, label } of CALLS) {
      fireEvent.click(screen.getByRole("button", { name: trade }));
      expect(screen.getByRole("img").textContent).toContain(`Example: ${example}`);
      expect(label).toMatch(/^Example: /);
    }
  });

  it("plays the business a visitor picks, even while paused", () => {
    render(<HeroCall />);
    fireEvent.click(screen.getByRole("button", { name: "Pause the example call" }));
    fireEvent.click(screen.getByRole("button", { name: SECOND.trade }));
    clock.currentTime = 0;
    pass(SECOND.time.hungUp + 100);
    expect(savedLead()).toBe(detailsOf(SECOND));
  });

  it("stops where it is when paused", () => {
    render(<HeroCall />);
    fireEvent.click(screen.getByRole("button", { name: "Pause the example call" }));
    expect(clock.pause).toHaveBeenCalled();
    pass(FIRST.time.total);
    expect(screen.queryByText("New lead saved")).toBeNull();
    expect(screen.getByRole("button", { name: "Play the example call" })).toBeTruthy();
  });

  it("shows a reader who asked for less motion the finished call, still", () => {
    reader.reduced = true;
    render(<HeroCall />);
    expect(savedLead()).toBe(detailsOf(FIRST));
    fireEvent.click(screen.getByRole("button", { name: SECOND.trade }));
    expect(savedLead()).toBe(detailsOf(SECOND));
    expect(clock.play).not.toHaveBeenCalled();
  });
});
