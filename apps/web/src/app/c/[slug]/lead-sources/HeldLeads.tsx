"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PhoneOutgoing } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { AgentName } from "@/components/console/agentMark";
import { StatusPill } from "@/components/console/statusPill";
import { Section } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount, formatIST } from "@/components/ui";
import type { HeldLeads as HeldLeadsData } from "@/lib/api/leadCalling";

import { sourceLabel } from "./sourceKinds";

type HeldItem = HeldLeadsData["items"][number];
type Act = "release" | "drop";
type Pressed = { item: HeldItem; index: number; act: Act; error?: unknown };

/** How long an answered lead keeps its place, and one that was refused, whose reason is read. */
const STAYS_MS = 3000;
const REFUSED_STAYS_MS = 10_000;

/**
 * The list with the leads just answered still in their places for a moment. Taken away at once,
 * the next lead slid under the pointer with its own Call now, and a second press called the
 * wrong person.
 */
function useAnswered(items: HeldItem[], failure: { id: string; error: unknown } | null) {
  const [pressed, setPressed] = useState<Record<string, Pressed>>({});
  useEffect(() => {
    if (!failure) return;
    setPressed((prev) =>
      Object.hasOwn(prev, failure.id)
        ? { ...prev, [failure.id]: { ...prev[failure.id], error: failure.error } }
        : prev,
    );
    // The error is a new object per refusal, so it alone says a new one came.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failure?.id, failure?.error]);

  const waiting = new Set(items.map((item) => item.id));
  const left = Object.values(pressed).filter((each) => !waiting.has(each.item.id));
  const leaving = left.map((each) => `${each.item.id}${each.error == null ? "" : "!"}`).join(" ");
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(
      () => setPressed((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !leaving.includes(id)))),
      leaving.includes("!") ? REFUSED_STAYS_MS : STAYS_MS,
    );
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const rows: { item: HeldItem; gone: Act | null; error: unknown }[] = items.map((item) => ({
    item,
    gone: null,
    error: Object.hasOwn(pressed, item.id) ? pressed[item.id].error : undefined,
  }));
  for (const each of [...left].sort((a, b) => a.index - b.index))
    rows.splice(Math.min(each.index, rows.length), 0, { item: each.item, gone: each.act, error: each.error });

  return {
    rows,
    press: (item: HeldItem, act: Act) =>
      setPressed((prev) => ({ ...prev, [item.id]: { item, act, index: rows.findIndex((row) => row.item.id === item.id) } })),
  };
}

/**
 * Leads that arrived after hours on a "Hold them for me" plan (D-716), and those a form of the
 * account brought past its people for one day (D-1416). "Call now" books the
 * call for now (or the plan's next opening); the compliance check runs when it is placed.
 * "Don't call" takes the lead off this list and keeps it in Leads.
 */
export function HeldLeads({
  held,
  holding,
  canWrite,
  statusOf,
  failure,
  leadHref,
  onRelease,
  onDrop,
}: {
  held: { data?: HeldLeadsData; isLoading: boolean; error: unknown; refetch: () => unknown };
  holding: boolean;
  canWrite: boolean;
  /** One row's state for one of its two actions, from the screen's `useActionFeedback`. */
  statusOf: (id: string, action: "release" | "drop") => FeedbackStatus;
  /** The last refused answer, and which lead it was for. */
  failure: { id: string; error: unknown } | null;
  /** The person's own page. */
  leadHref: (leadId: string) => string;
  onRelease: (id: string) => void;
  onDrop: (id: string) => void;
}) {
  const items = held.data?.items ?? [];
  const answered = useAnswered(items, failure);
  // A failed read still shows: leads held before the plan changed would otherwise vanish.
  if (!holding && !held.error && answered.rows.length === 0) return null;
  return (
    <Section
      panel
      title="Waiting for you"
      info="They came after hours, or after their form had brought its most people for that day. Nobody is called until you choose."
      action={
        items.length > 0 ? (
          <StatusPill tone="warn">{`${formatCount(items.length)} to decide`}</StatusPill>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {held.error ? (
          <ProblemNotice
            what={held.data ? undefined : "Who is waiting for you did not load."}
            error={held.error}
            onRetry={() => void held.refetch()}
          />
        ) : null}
        {held.isLoading ? (
          <Skeleton rows={2} />
        ) : held.error && !held.data ? null : answered.rows.length === 0 ? (
          <p className="text-body text-ink-muted">Nobody is waiting.</p>
        ) : (
          <ActionRows>
            {answered.rows.map(({ item, gone, error }) => (
              <ActionRow
                key={item.id}
                wordy
                // The person's own page has their number, which is all there is to go by without a name.
                title={
                  <Link
                    href={leadHref(item.lead_id)}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']"
                  >
                    {item.lead_name?.trim() || "No name given"}
                  </Link>
                }
                detail={
                  <>
                    {sourceLabel(item.source)} · <span className="text-warn">arrived {formatIST(item.held_at)}</span>
                    {item.agent_name ? (
                      <>
                        <span className="max-sm:hidden">{" · "}</span>
                        <span className="inline-flex max-w-full items-center gap-1 align-bottom max-sm:flex">
                          <AgentName id={item.agent_id} name={item.agent_name} />
                          <span className="whitespace-nowrap">will call</span>
                        </span>
                      </>
                    ) : null}
                    {error != null ? (
                      <span className="mt-2 block">
                        <ProblemNotice error={error} />
                      </span>
                    ) : null}
                  </>
                }
                action={
                  gone ? (
                    error == null ? (
                      <StatusPill tone={gone === "release" ? "ok" : "neutral"}>
                        {gone === "release" ? "Booked" : "Not calling"}
                      </StatusPill>
                    ) : undefined
                  ) : (
                  <>
                    {/* Bordered, not filled: one per row, and the page's filled button is Add source. */}
                    <ActionButton
                      variant="secondary-sm"
                      status={statusOf(item.id, "release")}
                      successLabel="Booked"
                      aria-label={`Call now: ${item.lead_name?.trim() || "No name given"}`}
                      disabled={!canWrite || statusOf(item.id, "drop") === "pending"}
                      onClick={() => {
                        answered.press(item, "release");
                        onRelease(item.id);
                      }}
                    >
                      <PhoneOutgoing aria-hidden className="h-3.5 w-3.5 text-brand-strong" />
                      Call now
                    </ActionButton>
                    <ActionButton
                      variant="secondary-sm"
                      status={statusOf(item.id, "drop")}
                      aria-label={`Don't call: ${item.lead_name?.trim() || "No name given"}`}
                      disabled={!canWrite || statusOf(item.id, "release") === "pending"}
                      onClick={() => {
                        answered.press(item, "drop");
                        onDrop(item.id);
                      }}
                    >
                      Don&apos;t call
                    </ActionButton>
                  </>
                  )
                }
              />
            ))}
          </ActionRows>
        )}
      </div>
    </Section>
  );
}
