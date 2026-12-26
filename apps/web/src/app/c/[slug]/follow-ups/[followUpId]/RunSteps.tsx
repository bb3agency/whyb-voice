"use client";

import Link from "next/link";
import { CircleDot, PhoneCall } from "lucide-react";

import { Timeline, TimelineItem } from "@/components/arc/timeline";
import { Drawer } from "@/components/console/drawer";
import { EmptyState } from "@/components/console/emptyState";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { useFollowUpRun, type FollowUpRunOut } from "@/lib/api/followUps";
import { useClientRealm } from "@/lib/api/session";

import { resultWords } from "../followUpCopy";

/**
 * One lead's way through the Follow-up, in the order it happened: what each step came to, when,
 * and the call it made. `summaries` names the steps of the version on screen; a step that version
 * no longer has keeps its result and its time, and no name is guessed for it.
 */
export function RunSteps({
  followUpId,
  run,
  lead,
  summaries,
  onClose,
}: {
  followUpId: string;
  run: FollowUpRunOut;
  lead: string;
  summaries: ReadonlyMap<string, string>;
  onClose: () => void;
}) {
  const { session, href } = useClientRealm();
  const read = useFollowUpRun(session, followUpId, run.id);
  const events = read.data?.events;
  return (
    <Drawer open onClose={onClose} title={`Steps of ${lead}`} width="md">
      {events ? (
        events.length > 0 ? (
          <Timeline label={`Steps of ${lead}`}>
            {events.map((event, index) => (
              <TimelineItem
                // Two events of one step can carry the same instant.
                key={`${event.at}-${index}`}
                icon={event.call_id ? PhoneCall : CircleDot}
                title={resultWords(event.result)}
                detail={event.kind === "start" || event.kind === "stop" ? undefined : summaries.get(event.step_id)}
                meta={formatIST(event.at)}
              >
                {event.call_id ? (
                  <Link href={href(`/c/${session.orgSlug}/calls/${event.call_id}`)} className={`${TEXT_ACTION_SM} -ml-2`}>
                    Open the call
                  </Link>
                ) : null}
              </TimelineItem>
            ))}
          </Timeline>
        ) : (
          <EmptyState message="Nothing has happened yet." align="start" />
        )
      ) : read.isError ? (
        <ProblemNotice what="The steps did not load." error={read.error} onRetry={() => void read.refetch()} />
      ) : (
        <Skeleton rows={4} label="Loading the steps" />
      )}
    </Drawer>
  );
}
