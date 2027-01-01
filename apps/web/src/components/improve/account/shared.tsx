"use client";

/** What the sections of the account's Improve page share. */

import type { ReactNode } from "react";

import { formatCount } from "@/components/ui";
import { clockRange } from "@/lib/clock";

export function SectionHead({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-heading text-ink">{children}</h2>
      {end}
    </div>
  );
}

/** "12 of 30": a count next to what it is out of, never a share of a few calls. */
export function outOf(part: number, whole: number): string {
  return `${formatCount(part)} of ${formatCount(whole)}`;
}

/** The server writes hours as "10:00-13:00"; the console says "10am to 1pm". Other words pass as they are. */
export function hoursWords(value: string): string {
  const [start, end, more] = value.split("-");
  return start && end && more === undefined ? clockRange(start, end) : value;
}

/** "1 campaign or line" / "3 campaigns and lines", for a count of holders. */
export function holdersWord(n: number): string {
  return n === 1 ? "1 campaign or line" : `${n} campaigns and lines`;
}

/** "Ramesh, Lakshmi and 4 more": the names there are, out of `all`. */
export function namesWords(names: readonly string[], all: number): string {
  const rest = all - names.length;
  const said = rest > 0 ? [...names, `${formatCount(rest)} more`] : [...names];
  const last = said.pop();
  return said.length > 0 ? `${said.join(", ")} and ${last}` : (last ?? "");
}

/** The muted one-liner of a part with nothing in it. */
export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-body text-ink-muted">{children}</p>;
}
