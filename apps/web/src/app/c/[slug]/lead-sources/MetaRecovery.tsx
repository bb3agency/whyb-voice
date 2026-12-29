"use client";

import { useEffect, useRef } from "react";
import { RotateCcw } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  NOTICE_BAR,
  NOTICE_BASE,
  ProblemNotice,
  Skeleton,
  formatCount,
} from "@/components/ui";
import type { useIngestActivity, useMetaRedrive } from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";

/**
 * The other half of the re-drive: an affordance for it.
 *
 * A route with no button is the half-wired feature `tests/crm_egress_known_gaps_test.py`
 * refused to accept, and the reason that gap stayed open through a whole slice. What a
 * client needs before pressing anything is the COUNT — how many of their leads are
 * sitting unread — and that comes from the activity view's server-derived `recoverable`
 * flag rather than from this file re-deciding what a recoverable reason is.
 *
 * §52, and the loading state is the one that matters here: "0 leads waiting" printed
 * while the activity query is still in flight tells someone their leads are fine when we
 * have not looked yet. So loading is a skeleton, a failed read is a refusal with a retry,
 * and a zero is only ever printed against an answer we actually received.
 */
export function MetaRecovery({
  sourceId,
  activity,
  redrive,
  redriveStatus,
  canWrite,
  onDeliveries,
}: {
  sourceId: string;
  activity: ReturnType<typeof useIngestActivity>;
  redrive: ReturnType<typeof useMetaRedrive>;
  /** The recovery's state from the screen's `useActionFeedback`. */
  redriveStatus: FeedbackStatus;
  canWrite: boolean;
  onDeliveries: () => void;
}) {
  const own = useOwnWords();
  const answer = useRef<HTMLDivElement>(null);
  const answered = redrive.data;
  // On a phone the answer lands under the foot of the drawer.
  useEffect(() => {
    if (answered) answer.current?.scrollIntoView?.({ block: "nearest" });
  }, [answered]);

  // Nothing to say until a source is picked: the count and the button are both about ONE
  // lead source, and a total across an account would offer to recover leads belonging to
  // a Page the person is not looking at.
  if (!sourceId) return null;

  const waiting = activity.data?.items.filter(
    (item) => item.lead_source_id === sourceId && item.recoverable,
  );
  const result = answered;
  const all = result !== undefined && result.accepted > 0 && result.refused === 0 && result.deferred === 0;

  return (
    <div className="mt-4 border-t border-line pt-4">
      <p className="text-body font-semibold text-ink">People we recorded but could not read</p>
      <p className="mt-1 flex items-center gap-1 text-body text-ink-muted">
        <span>Fetch them now, before Meta stops resending.</span>
        <InfoTip label="getting them back">
          <p>
            People who arrived before the Page access token was in place. Meta stops
            resending after about a day and a half. Each gets the same checks as a live
            one, including whether you may call them. One sent too long ago is saved and not
            called.
          </p>
        </InfoTip>
      </p>

      {activity.error != null ? (
        <div className="mt-3">
          <ProblemNotice what="Who is waiting did not load." error={activity.error} onRetry={() => activity.refetch()} />
        </div>
      ) : activity.isLoading || !waiting ? (
        <div className="mt-3">
          <Skeleton rows={1} />
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <ActionButton
            variant="secondary-sm"
            status={redriveStatus}
            successLabel={
              result ? `${formatCount(result.accepted)} of ${formatCount(result.candidates)} recovered` : "Checked"
            }
            disabled={!canWrite || waiting.length === 0}
            onClick={() => redrive.mutate(sourceId)}
          >
            <RotateCcw aria-hidden className="h-3.5 w-3.5" />
            Get them now
          </ActionButton>
          <span className="text-meta text-ink-faint">
            {waiting.length === 0
              ? "Nothing is waiting for this source."
              : `${formatCount(waiting.length)} waiting.`}
          </span>
        </div>
      )}

      {redrive.error != null && (
        <div className="mt-3">
          <ProblemNotice error={redrive.error} />
        </div>
      )}
      {result && (
        <div ref={answer} role="status" className={`mt-3 scroll-mb-4 ${NOTICE_BASE} ${NOTICE_BAR[all ? "ok" : "warn"]}`}>
          <p className="font-semibold">
            {formatCount(result.accepted)} of {formatCount(result.candidates)} recovered.
          </p>
          {/* Every non-accepted bucket is named, because a run that recovered 2 of 5 and
              said only "2 recovered" is the shape that makes someone press again and
              again. `deferred` is the one with an action attached, so it keeps a sentence. */}
          {(result.refused > 0 || result.duplicate > 0) && (
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {result.refused > 0 && (
                <li>
                  <StatusPill tone="stop">{`${formatCount(result.refused)} refused`}</StatusPill>{" "}
                  <button type="button" className={TEXT_ACTION} onClick={onDeliveries}>
                    See Recent deliveries
                  </button>
                </li>
              )}
              {result.duplicate > 0 && (
                <li>
                  <StatusPill>{`${formatCount(result.duplicate)} already in`}</StatusPill>
                </li>
              )}
            </ul>
          )}
          <p className="mt-1">
            {result.deferred > 0
              ? `${formatCount(result.deferred)} could not be fetched just now. Try again soon.`
              : result.accepted > 0
                ? `They are in ${own.People}.`
                : null}
          </p>
        </div>
      )}
    </div>
  );
}
