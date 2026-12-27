"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { say } from "@/lib/words/say";

/** Missing in browsers from before 2024, where a name's first code point has to do. */
const letters = "Segmenter" in Intl ? new Intl.Segmenter("und", { granularity: "grapheme" }) : null;
const firstLetter = (word: string) => (letters ? [...letters.segment(word)][0].segment : [...word][0]);

/**
 * Two initials for a name in Latin letters, one whole letter for any other. An Indian letter is
 * several code points, and the first of each of two words put side by side can spell a word of
 * its own: a Telugu business called Sri Venkateswara read "corpse".
 */
export function initialsOf(name: string): string {
  const firsts = name
    .split(/\s+/)
    .filter(Boolean)
    .map(firstLetter);
  const latin = firsts.slice(0, 2).every((letter) => /^[\p{Script=Latin}\p{N}\p{P}]/u.test(letter));
  return firsts.slice(0, latin ? 2 : 1).join("").toUpperCase();
}

/**
 * A fixed-width value — a key's last four, an ID, a version, a code, a phone number —
 * anything a reader takes in character by character. Renders in `font-mono`, which is
 * JetBrains Mono (globals.css) where 0/O and 1/l/I are distinct, so a value is never
 * misread because an O looked like a 0 on one screen and not the next. A component rather
 * than a bare `<span className="font-mono">` so that choice is made in one place across
 * both realms and the marketing site.
 */
export function MonoValue({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const isPhone = typeof children === "string" && /^\+?[\d ]+$/.test(children);
  return <span className={clsx("font-mono", isPhone && "whitespace-nowrap", className)}>{children}</span>;
}

/**
 * The loading state, said out loud as well as drawn.
 *
 * §52's first clause is "loading is a skeleton", and for ~96 sites this component WAS the
 * whole of it — a `<div aria-hidden>` of pulsing bars. To a sighted reader that is the
 * clearest possible statement that an answer is on its way. To a screen-reader user it
 * was nothing at all: the bars were hidden from the accessibility tree and no text
 * replaced them, so a screen that had refused to lie in pixels was silent in the one
 * modality where silence and "there is nothing here" are the same thing. That is P7.1's
 * defect on the audience `tests/a11y.ts` names, and `a11y.ts:42` says out loud that the
 * axe sweep cannot see it: axe checks the markup that exists, not the announcement that
 * never happens.
 *
 * **`role="status"` + `aria-live="polite"` on the container, an `sr-only` label inside
 * it, and `aria-hidden` kept on the bars.** That is the researched shape rather than an
 * invention — Adrian Roselli, "More Accessible Skeletons"; Semrush Intergalactic's
 * skeleton a11y guidance ("place skeleton loaders inside a container with role='status'
 * and aria-live='polite' … for the screen reader to announce the start of the loading
 * process"); MDN on `aria-busy`.
 *
 * **`aria-busy` is deliberately NOT here**, and that is a departure from the obvious fix.
 * `aria-busy` is a property of the region whose CONTENTS are changing, so it belongs on
 * the card or table that is about to be filled, not on the placeholder that will be
 * removed (vuetifyjs/vuetify#10999 makes exactly this correction). Putting it on the
 * skeleton marks the skeleton itself as busy, which is both untrue and useless. Doing it
 * properly means `aria-busy` on ~96 containers, which is a change to the call sites and
 * not to this component.
 *
 * **What this does not give**, stated rather than implied: it announces the START of a
 * load. It cannot announce the ARRIVAL, because a live region has to be in the document
 * when the change happens and this one is removed by the change. Saying "loaded" would
 * need a region that outlives the skeleton, in both shells, fed by every screen — a
 * different mechanism, and one that would say "loaded" 96 times a session unless it also
 * knew which loads a reader cares about.
 *
 * `label` names what is loading, because "Loading…" four times on one screen tells a
 * reader less than "Loading your calls". It has a default so no call site is obliged to
 * think about it, and the sites that mean something specific can say so.
 */
export function Skeleton({
  rows = 3,
  label = say("Loading…"),
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-live="polite" data-waiting className="space-y-2">
      <span className="sr-only">{label}</span>
      {/* The bars themselves stay out of the accessibility tree: they are the drawing of
          the sentence above, and reading them out is 96 announcements of nothing. */}
      <div aria-hidden className="space-y-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-8 animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none dark:bg-white/10"
          />
        ))}
      </div>
    </div>
  );
}

/** `ui.Card` without a heading, for the pages that must not carry what its ⓘ needs. */
export function PlainCard({ children }: { children: ReactNode }) {
  return (
    <section data-slot="card" className="rounded-card border border-line bg-surface">
      <div data-slot="card-body" className="p-4 sm:p-6">
        {children}
      </div>
    </section>
  );
}
