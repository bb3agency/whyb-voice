"use client";

/**
 * THE WAY TO A NUMBER AS ONE PICTURE: the business, its approval for a phone number, and the number,
 * each with where it stands now, and under them the one thing that is true today. It redraws by itself
 * when the answer comes (`live/topics`, "numbers"). Who does the checking is never named here (D-679).
 */

import { ArrowRight, Building2, CircleCheck, Hourglass, Lock, Mail, MessageCircle, PauseCircle, Phone, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { LightBand, TintCard } from "@/components/console/lightCards";
import type { Place } from "@/lib/places";

export type PathState = "done" | "now" | "checking" | "failed" | "held" | "locked";

const LOOK: Record<PathState, { place: Place; mark: LucideIcon; tint: string }> = {
  done: { place: "green", mark: CircleCheck, tint: "text-(--place)" },
  now: { place: "sunrise", mark: ArrowRight, tint: "text-(--place)" },
  checking: { place: "sea", mark: Hourglass, tint: "text-(--place)" },
  failed: { place: "rose", mark: TriangleAlert, tint: "text-(--place)" },
  held: { place: "festival", mark: PauseCircle, tint: "text-(--place)" },
  locked: { place: "sea", mark: Lock, tint: "text-ink-muted" },
};

const STOPS: readonly { icon: LucideIcon; name: string }[] = [
  { icon: Building2, name: "Your business" },
  { icon: ShieldCheck, name: "Approval for a number" },
  { icon: Phone, name: "Your number" },
];

export interface PathStop {
  state: PathState;
  words: string;
  under?: string | null;
}

export function NumberPath({ stops }: { stops: readonly [PathStop, PathStop, PathStop] }) {
  return (
    <LightBand light="sea">
      <ol aria-label="The way to your number" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {stops.map((stop, at) => {
          const { place, mark: Mark, tint } = LOOK[stop.state];
          const { icon: Icon, name } = STOPS[at]!;
          const locked = stop.state === "locked";
          return (
            <li
              key={name}
              data-place={place}
              aria-current={stop.state === "done" || locked ? undefined : "step"}
              className="flex min-w-0 items-center gap-3 rounded-[0.9375rem] bg-surface px-4 py-3.5 sm:flex-col sm:items-start sm:px-4.5 sm:py-4"
            >
              <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-lg ${locked ? "bg-surface-muted text-ink-muted" : "bg-(--place-tint) text-(--place)"}`}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-meta text-ink-muted">{name}</span>
                <span className={`mt-0.5 flex items-center gap-1.5 text-body font-semibold ${tint}`}>
                  <Mark aria-hidden className="size-4 shrink-0" />
                  {stop.words}
                </span>
                {stop.under ? <span className="mt-0.5 block text-meta text-ink-muted tabular-nums">{stop.under}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </LightBand>
  );
}

/** What is so right now, with the one thing to do about it. */
export function PathCard({ state, title, children }: { state: PathState; title: string; children: ReactNode }) {
  const { place, mark } = LOOK[state];
  return (
    <TintCard icon={mark} place={place} title={title}>
      <div className="mt-3 space-y-3 text-body text-ink">{children}</div>
    </TintCard>
  );
}

/** How the answer reaches them. `whatsapp`: they agreed to WhatsApp on a number we hold. */
export function HowWeTell({ whatsapp, turnOn }: { whatsapp: boolean; turnOn: ReactNode }) {
  const chip = "inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1 text-meta font-semibold text-ink";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-meta text-ink-muted">We tell you by</span>
      <span className={chip}>
        <Mail aria-hidden className="size-3.5" />
        Email
      </span>
      {whatsapp ? (
        <span className={chip}>
          <MessageCircle aria-hidden className="size-3.5" />
          WhatsApp
        </span>
      ) : (
        turnOn
      )}
    </div>
  );
}
