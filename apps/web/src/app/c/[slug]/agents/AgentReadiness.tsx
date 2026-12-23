"use client";

/**
 * THE READINESS SCORE (D-870) on the agent pages: the kit `Gauge` with what to fix on one
 * agent's Overview, and a compact score on each row of the roster.
 *
 * The score, its parts and the fixes are the server's (`GET /v1/agents/{id}/readiness`,
 * `GET /v1/readiness`); nothing here recomputes them. Each fix's `href` is realm-relative
 * ("/agents/{id}?section=script"), so it is joined to this account's `/c/{slug}` and then
 * passed through the realm's `href()`, which keeps an operator's view-as on the link.
 */

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import { Gauge, READINESS_BANDS, type GaugeBand } from "@/components/arc/gauge";
import { Section } from "@/components/console/section";
import { NOTICE_DOT } from "@/components/console/statusPill";
import { Disclosure, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, type NoticeTone } from "@/components/ui";
import { useAgentReadiness, type AgentReadiness } from "@/lib/api/readiness";
import { useClientRealm, useClientSession } from "@/lib/api/session";

/** The band a score falls in, by the same bands the gauge draws. */
export function readinessBand(score: number, bands: GaugeBand[] = READINESS_BANDS): GaugeBand | undefined {
  return [...bands].sort((a, b) => b.from - a.from).find((b) => score >= b.from);
}

/** Words, not a chip: the row's one chip is whether the agent is taking calls. */
const BAND_INK = { danger: "text-danger", warn: "text-warn", good: "text-success" } as const;

/**
 * The roster's score: the number and the band in words, so colour is never the only
 * signal. `null` (no score in the read) renders nothing rather than a guess.
 */
export function ReadinessScore({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return null;
  const band = readinessBand(score);
  return (
    <span
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-meta font-semibold tabular-nums",
        band ? BAND_INK[band.tone] : "text-ink-muted",
      )}
    >
      <span className="sr-only">Readiness </span>
      {score}
      <span aria-hidden>·</span>
      <span className="sr-only">out of 100,</span>
      {band?.label}
    </span>
  );
}

/** A part's tone: full is done, nothing is the gap to close first, anything between is partial. */
export function partTone(points: number, max: number): NoticeTone {
  if (max <= 0 || points >= max) return "ok";
  return points <= 0 ? "stop" : "warn";
}

/**
 * One part of the score as a short bar in its tone, so the part that costs the most points is
 * found by colour before the numbers are read. Decorative: "N of M" beside it is the fact.
 */
function PartMeter({ points, max }: { points: number; max: number }) {
  const share = max > 0 ? Math.min(1, Math.max(0, points / max)) : 1;
  const tone = partTone(points, max);
  return (
    <span
      aria-hidden
      data-tone={tone}
      className="block h-1 w-16 overflow-hidden rounded-full bg-surface-muted"
    >
      <span
        className={clsx("block h-full rounded-full", NOTICE_DOT[tone])}
        style={{ width: `${share * 100}%` }}
      />
    </span>
  );
}

export function fixesFor(data: AgentReadiness, link: (path: string) => string) {
  return data.fixes.map((fix, index) => ({
    id: `${fix.component}-${index}`,
    label: fix.action,
    points: fix.points,
    href: link(fix.href),
  }));
}

/**
 * What the score does not count but the owner should still do (D-945): a calendar for an
 * agent that calls leads and books visits, and a script line the lint found. What each is for,
 * then its button.
 */
export function ReadinessAdvice({
  advice,
  link,
}: {
  advice: AgentReadiness["advice"];
  link: (path: string) => string;
}) {
  if (!advice || advice.length === 0) return null;
  return (
    <ul aria-label="Also worth doing" className="divide-y divide-line border-y border-line">
      {advice.map((item, index) => (
        <li
          key={`${item.kind}-${index}`}
          className="flex flex-col items-start justify-between gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="min-w-0 text-body text-ink-muted">{item.detail ?? item.action}</span>
          <Link href={link(item.href)} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
            {item.action}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One agent's score with what to fix, on its Overview. */
export function AgentReadinessPanel({
  agentId,
  slug,
  steps,
}: {
  agentId: string;
  slug: string;
  /** What is left before its first call, so one panel answers "is it ready?". */
  steps?: ReactNode;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const readiness = useAgentReadiness(session, agentId);
  const link = (path: string) => href(`/c/${slug}${path}`);

  return (
    <Section panel headingLevel={3} title="How ready it is">
      {steps && <div className="mb-5 space-y-3 empty:hidden">{steps}</div>}
      {readiness.isLoading ? (
        <Skeleton rows={3} label="Working out how ready it is" />
      ) : readiness.error ? (
        <ProblemNotice what="How ready it is did not load." error={readiness.error} onRetry={() => void readiness.refetch()} />
      ) : readiness.data ? (
        <div className="space-y-4">
          <Gauge
            value={readiness.data.score}
            label="Readiness"
            fixes={fixesFor(readiness.data, link)}
            fixesTitle="What would raise it"
            fixesHeadingLevel={4}
            allDoneText="Nothing to fix."
            pointsLabel={(points) => `+${points}`}
          />
          <ReadinessAdvice advice={readiness.data.advice ?? []} link={link} />
          {/* The panel's last thing: its own foot comes off, open or shut. */}
          <Disclosure
            variant="inline"
            headingLevel={4}
            title="How the score is made"
            className="-mb-3 [&:not([open])]:-mb-1.5 touch:[&:not([open])]:-mb-3"
          >
            <ul className="divide-y divide-line">
              {readiness.data.components.map((part) => (
                <li key={part.key} className="flex items-start justify-between gap-3 py-2 last:pb-0">
                  <span className="min-w-0">
                    <span className="block text-body text-ink">{part.label}</span>
                    <span className="block text-meta text-ink-muted">{part.detail}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-meta font-semibold tabular-nums text-ink">
                      {part.points} of {part.max_points}
                    </span>
                    <PartMeter points={part.points} max={part.max_points} />
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      ) : null}
    </Section>
  );
}
