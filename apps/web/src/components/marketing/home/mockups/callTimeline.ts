/**
 * One call, laid out in time: when each word is said, and how loud the line is at each moment.
 * Everything the hero's call shows (its words, its clock, its sound, its lead) is read from this,
 * so none of it can fall out of step. Pure and fixed, so the server and the browser agree.
 */

export type Speaker = "Agent" | "Caller";

/** One turn of a call, in the language it is said in. */
export type SpokenTurn = { readonly who: Speaker; readonly says: string };

export type Phase = "ringing" | "live" | "ended" | "clearing";

/** The picture from `at` until the next beat: turns before `turn` are said, and `words` of it. */
export type Beat = { at: number; phase: Phase; turn: number; words: number };

/** `level` 0 is a silent line. */
export type Sound = { level: number; who: Speaker | null };

export type Timeline = {
  beats: readonly Beat[];
  sounds: readonly Sound[];
  /** When the call is picked up, when it ends, and when the picture starts over. */
  answered: number;
  hungUp: number;
  total: number;
};

const RING = 1500;
const PICK_UP = 700;
const BREATH = 650;
const HOLD = 3200;
const CLEAR = 450;
/** One bar of the sound strip. */
export const BAR_MS = 110;

/** A dash standing on its own is a pause in the word before it, not a word. */
export function wordsOf(line: string): string[] {
  return line.split(/ (?!—)/);
}

function spokenFor(word: string): number {
  const length = Math.min(560, 110 + word.length * 34);
  return /[.,?।—]$/.test(word) ? length + 160 : length;
}

/** A fixed scatter in 0..1: the same bar is the same height on every draw. */
function scatter(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

export function layOut(turns: readonly SpokenTurn[]): Timeline {
  const beats: Beat[] = [{ at: 0, phase: "ringing", turn: 0, words: 0 }];
  const spoken: { from: number; to: number; who: Speaker }[] = [];
  let at = RING;
  beats.push({ at, phase: "live", turn: 0, words: 0 });
  at += PICK_UP;
  turns.forEach((turn, t) => {
    if (t > 0) at += BREATH;
    wordsOf(turn.says).forEach((word, w) => {
      beats.push({ at, phase: "live", turn: t, words: w + 1 });
      const length = spokenFor(word);
      const pause = /[.,?।—]$/.test(word) ? 160 : 0;
      spoken.push({ from: at, to: at + length - pause, who: turn.who });
      at += length;
    });
  });
  const hungUp = at + 400;
  const last = turns.length - 1;
  const all = wordsOf(turns[last]!.says).length;
  beats.push({ at: hungUp, phase: "ended", turn: last, words: all });
  beats.push({ at: hungUp + HOLD, phase: "clearing", turn: last, words: all });

  const sounds: Sound[] = [];
  let s = 0;
  for (let i = 0; i * BAR_MS < hungUp; i++) {
    const now = i * BAR_MS;
    while (s < spoken.length && spoken[s]!.to < now) s++;
    const word = spoken[s];
    if (!word || now < word.from) {
      sounds.push({ level: 0, who: null });
      continue;
    }
    // A word swells and falls; the scatter keeps two words from drawing the same hill.
    const through = (now - word.from) / (word.to - word.from);
    const hill = 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, Math.max(0, through)));
    sounds.push({ level: hill * (0.35 + 0.65 * scatter(i + 1)), who: word.who });
  }
  return { beats, sounds, answered: RING, hungUp, total: hungUp + HOLD + CLEAR };
}

/** The beat showing at `now`. */
export function beatAt(beats: readonly Beat[], now: number): number {
  let i = 0;
  while (i + 1 < beats.length && beats[i + 1]!.at <= now) i++;
  return i;
}

/** The call's own clock, "0:07", from the moment it was picked up. */
export function callClock({ answered, hungUp }: Timeline, at: number): string {
  const seconds = Math.floor(Math.max(0, Math.min(at, hungUp) - answered) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
