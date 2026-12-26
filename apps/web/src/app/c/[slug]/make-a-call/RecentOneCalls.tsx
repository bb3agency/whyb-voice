"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { AgentMark } from "@/components/console/agentMark";
import { LIVE_STATUS, LiveDot } from "@/components/console/liveCalls";
import { Panel } from "@/components/console/panel";
import { ResultChip } from "@/components/console/resultChip";
import { ListCard, SentenceList, ThingRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, Skeleton, formatCount, formatIST, formatPhone } from "@/components/ui";
import { callTitle } from "@/lib/callReview";
import { useBookedOneCalls, useRecentOneCalls } from "@/lib/api/oneCall";
import { useClientRealm } from "@/lib/api/session";
import { callResult } from "@/lib/resultTone";
import { unanswered, useHold } from "@/lib/useHold";

/** The calls booked for later that have not rung, or null when there are none to show. */
export function useBookedPanel(): ReactNode {
  const { session, href } = useClientRealm();
  const booked = useBookedOneCalls(session);
  return booked.data && booked.data.length > 0 ? (
      <ListCard
        heading="h2"
        title="Booked for later"
        end={
          <Link href={href(`/c/${session.orgSlug}/callbacks`)} className={`${TEXT_ACTION} mx-0 -mr-2`}>
            Move or cancel
          </Link>
        }
      >
        <SentenceList bare label="Booked calls">
          {[...booked.data]
            .sort((a, b) => Date.parse(a.requested_at) - Date.parse(b.requested_at))
            .map((row) => {
              const overdue = Date.parse(row.requested_at) < Date.now();
              return (
                <ThingRow
                  key={row.id}
                  mark={<span aria-hidden className={`size-2 shrink-0 rounded-full ${overdue ? "bg-warn" : "bg-brand"}`} />}
                  end={overdue ? <StatusPill tone="warn">Overdue</StatusPill> : null}
                >
                  <span className="font-semibold tabular-nums">{row.name || formatPhone(row.phone_e164)}</span>
                  <span className="mt-0.5 block text-meta tabular-nums text-ink-muted">
                    {row.name ? `${formatPhone(row.phone_e164)}. ` : null}
                    {row.note ? `${row.note.replace(/[.\s]+$/, "")}. ` : null}
                    {formatIST(row.requested_at)}
                  </span>
                </ThingRow>
              );
            })}
        </SentenceList>
      </ListCard>
  ) : booked.error != null ? (
    <Panel>
      <ProblemNotice what="Your booked calls did not load." error={booked.error} onRetry={() => void booked.refetch()} />
    </Panel>
  ) : null;
}

/** The first few stand; the rest wait for a press. */
const FIRST = 5;

/**
 * The one-off calls people placed, newest first. Loading, failure and empty are three different
 * states, and "none yet" is said only from rows the server sent.
 */
export function RecentOneCalls() {
  const [all, setAll] = useState(false);
  const { session, href } = useClientRealm();
  const recent = useRecentOneCalls(session);
  // What is booked stands above it, any number of rows, and would push this down as it is read.
  const held = useHold(unanswered(useBookedOneCalls(session)));
  if (held) return null;

  return (
      <ListCard heading="h2" title="Recent calls you made">
        {recent.isLoading ? (
          <div className="py-3">
            <Skeleton rows={3} label="Loading recent calls" />
          </div>
        ) : recent.error != null ? (
          <div className="py-3">
          <ProblemNotice what="Your recent calls did not load." error={recent.error} onRetry={() => void recent.refetch()} />
          </div>
        ) : !recent.data || recent.data.length === 0 ? (
          <p className="py-3 text-body text-ink-muted">No calls made from here yet. They show here as they happen.</p>
        ) : (
          <>
          <ActionRows className="py-3">
            {(all ? recent.data : recent.data.slice(0, FIRST)).map((call) => {
              const outcome = callResult(call);
              return (
                <ActionRow
                  key={call.id}
                  to={href(`/c/${session.orgSlug}/calls/${call.id}`)}
                  lead={<AgentMark id={call.agent_id} name={call.agent_name} size="lg" />}
                  title={callTitle(call)}
                  status={
                    call.status === LIVE_STATUS ? (
                      <span className="inline-flex items-center gap-1.5 text-meta text-brand-strong">
                        <LiveDot />
                        {outcome.words}
                      </span>
                    ) : (
                      <ResultChip family={outcome.family} className="max-w-full whitespace-normal [overflow-wrap:anywhere]">{outcome.words}</ResultChip>
                    )
                  }
                  detail={[call.agent_name, formatIST(call.started_at ?? call.created_at)].filter(Boolean).join(", ")}
                />
              );
            })}
          </ActionRows>
          {!all && recent.data.length > FIRST ? (
            <div className="border-t border-line py-1.5">
              <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
                Show all {formatCount(recent.data.length)}
              </button>
            </div>
          ) : null}
          </>
        )}
      </ListCard>
  );
}
