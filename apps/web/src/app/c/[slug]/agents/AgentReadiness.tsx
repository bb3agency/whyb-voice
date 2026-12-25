"use client";

/**
 * THE READINESS SCORE (D-870) on the agent pages: a bar with what to fix beside one agent's
 * rows, and the same bar on each line of the list.
 *
 * The score, its parts and the fixes are the server's (`GET /v1/agents/{id}/readiness`,
 * `GET /v1/readiness`); nothing here recomputes them. Each fix's `href` is realm-relative
 * ("/agents/{id}?section=script"), so it is joined to this account's `/c/{slug}` and then
 * passed through the realm's `href()`, which keeps an operator's view-as on the link.
 */

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { READINESS_BANDS, type GaugeBand } from "@/components/arc/gauge";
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
 * The list's score: its bar and its figure. The band's own word ("Nearly there") is not said here:
 * beside "Live" or "Ready, not taking calls" it reads as a second, contradicting state. `null` (no
 * score in the read) renders nothing rather than a guess.
 */
export function ReadinessScore({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return null;
  return (
    <span title={`Set up: ${score} of 100`} className="flex w-full items-center gap-2.5">
      <ReadinessBar score={score} className="h-1.5 min-w-10 flex-1" />
      <span className="w-9 shrink-0 text-meta tabular-nums text-ink-muted">
        <span className="sr-only">Set up: </span>
        {score}%
      </span>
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

/** The score as a bar in its band's colour; the number stands beside it, so this is only the picture. */
export function ReadinessBar({ score, className = "" }: { score: number; className?: string }) {
  const tone = readinessBand(score)?.tone;
  return (
    <span aria-hidden className={clsx("block overflow-hidden rounded-full bg-ink/[0.07]", className)}>
      <span
        data-tone={tone}
        className={clsx("block h-full rounded-full", tone === "good" ? "bg-brand" : tone === "danger" ? "bg-chart-danger" : "bg-chart-warn")}
        style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
      />
    </span>
  );
}

/** One agent's score, what would raise it and by how much, beside its rows. */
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
  const band = readiness.data ? readinessBand(readiness.data.score) : undefined;

  return (
    <Section
      panel
      title="Set up"
      action={
        readiness.data ? (
          <span className={clsx("text-[1.25rem] leading-6 font-semibold tabular-nums", band ? BAND_INK[band.tone] : "text-ink")}>
            <span className="sr-only">Readiness: </span>
            {readiness.data.score}%
          </span>
        ) : undefined
      }
    >
      {readiness.data ? <ReadinessBar score={readiness.data.score} className="-mt-1 mb-4 h-2" /> : null}
      {/* The score's own bar is the only one: the steps say "4 of 6 done" in words. */}
      {steps && <div className="mb-4 space-y-3 empty:hidden [&_[role=progressbar]]:hidden">{steps}</div>}
      {readiness.isLoading ? (
        <Skeleton rows={3} label="Working out how ready it is" />
      ) : readiness.error ? (
        <ProblemNotice what="How ready it is did not load." error={readiness.error} onRetry={() => void readiness.refetch()} />
      ) : readiness.data ? (
        <div className="space-y-4">
          <Fixes fixes={fixesFor(readiness.data, link)} />
          <ReadinessAdvice advice={readiness.data.advice ?? []} link={link} />
          {/* The panel's last thing: its own foot comes off, open or shut. */}
          <Disclosure
            variant="inline"
            headingLevel={3}
            title="How the score is made"
            subtitle={band?.label}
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

/** What would raise the score, each with the points it adds and the way to it. */
function Fixes({ fixes }: { fixes: ReturnType<typeof fixesFor> }) {
  if (fixes.length === 0) return <p className="text-body text-ink-muted">Nothing to fix.</p>;
  return (
    <ul aria-label="What would raise it" className="divide-y divide-line border-y border-line">
      {fixes.map((fix) => (
        <li key={fix.id}>
          <Link
            href={fix.href}
            className="-mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 py-2.5 text-body text-ink transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
          >
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fix.label}</span>
            <span className="shrink-0 text-meta font-semibold tabular-nums text-success">+{fix.points}</span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
