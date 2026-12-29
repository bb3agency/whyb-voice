"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, Play } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { useEnterClass } from "@/components/live/arrivals";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  Skeleton,
  formatCount,
  formatISTDate,
  type NoticeTone,
} from "@/components/ui";
import {
  FOUND_IN_SCRIPT,
  callsWord,
  clientStateLine,
  mistakeBucket,
  shortStateLine,
  useAgentMistakes,
  useUndoMistakeFix,
  type AgentMistake,
  type MistakeBucket,
  type MistakeState,
} from "@/lib/api/callMistakes";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { formatISTDayShort } from "@/lib/istTime";
import { lightGround } from "@/lib/light/palettes";

import { MistakeAction } from "./MistakeAction";

const STATE_TONES: Record<MistakeState, NoticeTone> = {
  fixed: "ok",
  earlier: "neutral",
  script_fixing: "neutral",
  script_proposed: "warn",
  script_live: "ok",
  script_fixed: "ok",
  script_rolled_back: "warn",
  script_undone: "neutral",
  agent_testing: "neutral",
  agent_unseen: "neutral",
  agent_waiting: "neutral",
  agent_watching: "ok",
  agent_fixed: "ok",
  owner_question: "warn",
  needs_pip: "warn",
  with_team: "neutral",
};

const TITLE = "Mistakes on real calls";

/** In the order they are read: what waits for the owner, what is ours to finish, what is over. */
const BUCKETS: readonly { key: MistakeBucket; tab: string; count: (n: number) => string; colour: string }[] = [
  { key: "you", tab: "Need you", count: (n) => (n === 1 ? "needs you" : "need you"), colour: "bg-chart-warn" },
  { key: "fixing", tab: "Being fixed", count: () => "being fixed", colour: "bg-(--place)/35" },
  { key: "fixed", tab: "Fixed", count: () => "fixed", colour: "bg-brand" },
];

/**
 * MISTAKES ON REAL CALLS (D-949, D-1156), the largest panel of What it knows (founder, 29 Dec 2026,
 * D-1331): how many there are, whose turn each one is as one bar, and the first few in the server's
 * order (what the owner can do first). The whole list, with what the agent should do instead and
 * every button, opens in a drawer from any row.
 */
export function CallMistakes({ agentId }: { agentId: string }) {
  const { session, href } = useClientRealm();
  const mistakes = useAgentMistakes(session, agentId);
  const enter = useEnterClass(mistakes.data ? mistakes.data.items.map((m) => m.kind) : null);
  const [open, setOpen] = useState<MistakeBucket | null>(null);

  if (!mistakes.data) {
    return (
      <Panel className="h-full">
        {mistakes.isLoading ? (
          <Skeleton rows={4} label="Loading the mistakes on real calls" />
        ) : (
          <ProblemNotice
            what="The mistakes on real calls did not load."
            error={mistakes.error ?? new Error("Nothing came back.")}
            onRetry={() => void mistakes.refetch()}
          />
        )}
      </Panel>
    );
  }

  const { items, window_days, shown } = mistakes.data;
  const days = window_days === 1 ? "day" : `${window_days} days`;
  const again = <ReadAgainFailed what="The mistakes on real calls did not load again." read={mistakes} />;
  if (items.length === 0) {
    return (
      <Panel className="flex h-full flex-col justify-center gap-3">
        {again}
        <div className="flex items-center gap-3">
          <span aria-hidden data-place="green" className="grid size-11 shrink-0 place-items-center rounded-full bg-(--place-tint) text-(--place)">
            <CheckCircle2 className="size-5.5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-heading text-ink">No mistakes on real calls</h3>
            <p className="text-meta text-ink-muted">Last {days}</p>
          </div>
        </div>
      </Panel>
    );
  }
  const counts = BUCKETS.map((bucket) => ({ ...bucket, n: items.filter((m) => mistakeBucket(m) === bucket.key).length })).filter(
    (bucket) => bucket.n > 0,
  );
  return (
    <section
      aria-label={TITLE}
      data-place="rose"
      style={lightGround("rose")}
      className="flex h-full flex-col rounded-[1.375rem] p-2 sm:p-2.5"
    >
      <div className="flex flex-1 flex-col rounded-[0.9375rem] bg-surface px-4 pt-4">
        {again}
        <div className="flex items-end gap-3">
          <p aria-hidden className="text-[2.875rem] leading-none font-semibold tracking-tight text-(--place) tabular-nums">
            {formatCount(items.length)}
          </p>
          <div className="min-w-0">
            <h3 className="text-heading text-ink">
              <span className="sr-only">{formatCount(items.length)}</span> {items.length === 1 ? "mistake" : "mistakes"} on real calls
            </h3>
            <p className="text-meta text-ink-muted">Last {days}. We fix them for you.</p>
          </div>
        </div>
        <div aria-hidden className="mt-4 flex h-3 gap-[3px] overflow-hidden rounded-full">
          {counts.map((bucket) => (
            <span key={bucket.key} className={`min-w-3 rounded-[0.25rem] ${bucket.colour}`} style={{ flexGrow: bucket.n, flexBasis: 0 }} />
          ))}
        </div>
        <ul aria-label="Whose turn" className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-line pt-2.5 pb-3 text-body text-ink">
          {counts.map((bucket) => (
            <li key={bucket.key} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-2.5 rounded-[0.1875rem] ${bucket.colour}`} />
              <span>
                <span className="font-semibold tabular-nums">{formatCount(bucket.n)}</span> {bucket.count(bucket.n)}
              </span>
            </li>
          ))}
        </ul>
        <ul aria-label={TITLE} className="divide-y divide-line">
          {items.slice(0, Math.max(1, shown)).map((mistake) => (
            <li key={mistake.kind} className={`group relative flex items-center gap-3 py-3 ${enter(mistake.kind)}`}>
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setOpen(mistakeBucket(mistake))}
                  // The whole row opens it, except the play button over it.
                  className="text-left text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-strong"
                >
                  {mistake.label}
                </button>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
                  <span className="tabular-nums">{whereLine(mistake)}</span>
                  <StatusPill tone={STATE_TONES[mistake.state]} wrap>
                    {shortStateLine(mistake, formatISTDayShort(mistake.fixed_at))}
                  </StatusPill>
                </p>
              </div>
              <HearIt mistake={mistake} to={mistake.last_call_id ? href(`/c/${session.orgSlug}/calls/${mistake.last_call_id}`) : null} />
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(counts[0]!.key)}
          className="press -mx-4 mt-auto min-h-11 rounded-b-[0.9375rem] border-t border-line px-4 py-3 text-body font-semibold text-brand-strong hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-strong"
        >
          {items.length === 1 ? "See it" : `See all ${formatCount(items.length)}`}
        </button>
      </div>
      <Drawer open={open !== null} onClose={() => setOpen(null)} title={TITLE} description={`Last ${days}`} initialFocus="container" dirty={false} fit>
        {open ? <MistakeList agentId={agentId} items={items} from={open} onLeave={() => setOpen(null)} /> : null}
      </Drawer>
    </section>
  );
}

function whereLine(mistake: AgentMistake): string {
  return mistake.found_in_script ? FOUND_IN_SCRIPT : `On ${callsWord(mistake.calls)}`;
}

/** To the last call it was heard on. */
function HearIt({ mistake, to }: { mistake: AgentMistake; to: string | null }) {
  if (to === null) return null;
  return (
    <Link
      href={to}
      aria-label={`Hear the last one: ${mistake.label}`}
      title="Hear the last one"
      className="press relative grid size-10 shrink-0 place-items-center rounded-full bg-(--place-tint) text-(--place) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:size-11"
    >
      <Play aria-hidden fill="currentColor" className="size-4 translate-x-px" />
    </Link>
  );
}

/** Every mistake, one bucket at a time. */
function MistakeList({
  agentId,
  items,
  from,
  onLeave,
}: {
  agentId: string;
  items: AgentMistake[];
  /** The bucket of the row it was opened from. */
  from: MistakeBucket;
  onLeave: () => void;
}) {
  const [picked, setPicked] = useState<MistakeBucket>(from);
  const tabs = BUCKETS.map((bucket) => ({ ...bucket, n: items.filter((m) => mistakeBucket(m) === bucket.key).length })).filter(
    (bucket) => bucket.n > 0,
  );
  // An undo moves a mistake to another bucket, and may leave the open one with none.
  const now = tabs.some((tab) => tab.key === picked) ? picked : tabs[0]?.key;
  return (
    <div className="space-y-3" data-place="rose">
      {tabs.length > 1 ? (
        <div role="radiogroup" aria-label="Whose turn" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <label
              key={tab.key}
              className={`press relative cursor-pointer rounded-[0.5625rem] px-3 py-1.5 text-body tabular-nums touch:after:absolute touch:after:-inset-y-1.5 touch:after:inset-x-0 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong ${
                tab.key === now ? "bg-brand-soft font-semibold text-brand-strong" : "bg-app text-ink"
              }`}
            >
              <input
                type="radio"
                name="mistake-bucket"
                value={tab.key}
                checked={tab.key === now}
                onChange={() => setPicked(tab.key)}
                className="sr-only"
              />
              {tab.tab} {formatCount(tab.n)}
            </label>
          ))}
        </div>
      ) : null}
      <ul aria-label="Every mistake on real calls" className="divide-y divide-line">
        {/* All of them stay made, so one that an undo moves away still says how the undo went. */}
        {items.map((mistake) => (
          <MistakeRow
            key={mistake.kind}
            agentId={agentId}
            mistake={mistake}
            hidden={mistakeBucket(mistake) !== now}
            onLeave={onLeave}
          />
        ))}
      </ul>
    </div>
  );
}

function MistakeRow({
  agentId,
  mistake,
  hidden,
  onLeave,
}: {
  agentId: string;
  mistake: AgentMistake;
  hidden: boolean;
  onLeave: () => void;
}) {
  const { session, href } = useClientRealm();
  const undo = useUndoMistakeFix(session, agentId);
  const write = useWriteAccess(session, "org:manage", "undo a fix");
  // The failure is shown beside the row (ProblemNotice below), so it is not toasted too.
  const undoFeedback = useActionFeedback(undo, { errorDisplay: "inline", successToast: "Your old script is back" });

  return (
    <li hidden={hidden} className="py-3.5 first:pt-1">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{mistake.label}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
            <span className="tabular-nums">{whereLine(mistake)}</span>
            <StatusPill tone={STATE_TONES[mistake.state]} wrap>
              {clientStateLine(
                mistake.state,
                mistake.fixed_at ? formatISTDate(mistake.fixed_at) : null,
                mistake.clean_calls,
                mistake.fix_waiting,
              )}
            </StatusPill>
          </p>
        </div>
        <HearIt mistake={mistake} to={mistake.last_call_id ? href(`/c/${session.orgSlug}/calls/${mistake.last_call_id}`) : null} />
      </div>
      <p className="mt-2 text-body text-ink-muted">
        <span className="font-semibold text-ink">Instead:</span> {mistake.instead}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2 empty:hidden">
        <MistakeAction need={mistake.state} label={mistake.label} slug={session.orgSlug} main onAsk={onLeave} />
        {mistake.state === "script_proposed" && mistake.fix_waiting && mistake.fix_holder ? (
          <Link
            href={href(
              mistake.fix_holder.kind === "inbound_line"
                ? `/c/${session.orgSlug}/inbound/${mistake.fix_holder.id}`
                : `/c/${session.orgSlug}/campaigns/${mistake.fix_holder.id}`,
            )}
            aria-label={`Review our fix on ${mistake.fix_holder.name}: ${mistake.label}`}
            className={PRIMARY_BUTTON_SM}
          >
            Review our fix
          </Link>
        ) : null}
        {/* Once undone and its tick shown, it is not offered again before the row is read anew. */}
        {mistake.can_undo && (!undo.isSuccess || undoFeedback.status === "success") ? (
          <ActionButton
            variant="secondary-sm"
            aria-label={`Undo our fix: ${mistake.label}`}
            status={undoFeedback.status}
            pendingLabel="Undoing…"
            successLabel="Undone"
            disabled={!write.allowed}
            title={write.reason ?? undefined}
            onClick={() => undoFeedback.run(mistake.kind)}
          >
            Undo our fix
          </ActionButton>
        ) : null}
      </div>
      {undo.error ? (
        <div className="mt-2">
          <ProblemNotice error={undo.error} />
        </div>
      ) : null}
    </li>
  );
}
