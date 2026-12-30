"use client";

/** The callers put through today, or lately when none was today: what each wanted and who took them. */

import { Phone } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { ROW_LINK, useCallAgain } from "@/components/calls/callAgain";
import { TEXT_ACTION } from "@/components/console/section";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { formatIST, istDateStamp } from "@/components/ui";
import type { NoticeTone } from "@/components/notice";
import type { HandoffAttempt } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";

import { CardHead } from "./parts";

function result({ outcome, member, callback_id }: HandoffAttempt): { words: string; tone: NoticeTone } {
  if (outcome === "connected") return { words: member ? `${member} took it` : "Somebody took it", tone: "ok" };
  if (outcome === "unreached") return callback_id ? { words: "Call-back booked", tone: "info" } : { words: "Nobody answered", tone: "stop" };
  return outcome === "started" ? { words: "Being put through", tone: "info" } : { words: "Not known who took it", tone: "neutral" };
}

const CLOCK = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

export function RecentTransfers({ recent, slug, agentId }: { recent: readonly HandoffAttempt[]; slug: string; agentId: string }) {
  const id = useId();
  const { href } = useClientRealm();
  const today = recent.filter((one) => istDateStamp(new Date(one.started_at)) === istDateStamp());
  const shown = today.length > 0 ? today : recent;
  return (
    <Panel className="p-0!">
      <section aria-labelledby={id} className="@container">
        <div className="px-(--panel-x) py-4">
          <CardHead
            id={id}
            title={today.length > 0 ? "Today" : "Lately"}
            end={
              <Link href={href(`/c/${slug}/calls?agent_id=${encodeURIComponent(agentId)}`)} className={`${TEXT_ACTION} -my-1.5`}>
                See all<span className="sr-only"> of this agent&apos;s calls</span>
              </Link>
            }
          />
        </div>
        <ul aria-label="Callers put through">
          {shown.map((one) => (
            <Transfer
              key={one.id}
              one={one}
              when={today.length > 0 ? CLOCK.format(new Date(one.started_at)) : formatIST(one.started_at)}
              to={one.call_id ? href(`/c/${slug}/calls/${one.call_id}`) : null}
            />
          ))}
        </ul>
      </section>
    </Panel>
  );
}

function Transfer({ one, when, to }: { one: HandoffAttempt; when: string; to: string | null }) {
  const { words, tone } = result(one);
  const who = one.caller ?? "Caller";
  const missed = one.urgent && one.outcome === "unreached" && one.call_id;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 border-t border-line px-(--panel-x) py-3 @2xl:grid-cols-[8rem_minmax(0,1fr)_10rem_minmax(0,1.3fr)_7rem]">
      <div className="@2xl:contents">
        <p className="flex flex-wrap items-baseline gap-x-1.5 @2xl:contents">
          <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere] @2xl:order-2">
            {to ? (
              <Link href={to} className={ROW_LINK}>
                {who}
              </Link>
            ) : (
              who
            )}
          </span>
          <span className="text-meta whitespace-nowrap text-ink-muted tabular-nums @2xl:order-1">{when}</span>
        </p>
        <p className="mt-1 flex flex-wrap gap-1.5 @2xl:contents">
          <span className="@2xl:order-3">
            <StatusPill tone={one.urgent ? "stop" : "neutral"}>{one.urgent ? "Urgent" : "Asked for a person"}</StatusPill>
          </span>
          <span className="min-w-0 @2xl:order-4">
            <StatusPill wrap tone={tone}>
              {words}
            </StatusPill>
          </span>
        </p>
        {one.second_recording_at_platform ? (
          <p className="mt-1 text-meta text-ink-faint @2xl:order-6 @2xl:col-start-2 @2xl:col-end-6">Recorded separately. Kept like the rest of the call.</p>
        ) : null}
      </div>
      {missed ? <CallNow callId={missed} who={who} /> : null}
    </li>
  );
}

function CallNow({ callId, who }: { callId: string; who: string }) {
  const again = useCallAgain(callId, who, { variant: "primary-sm", label: "Call now", icon: <Phone aria-hidden className="size-3.75" /> });
  return (
    <>
      <span className="justify-self-end @2xl:order-5">{again.call}</span>
      {again.answer ? <div className="col-span-full text-body text-ink @2xl:order-7">{again.answer}</div> : null}
    </>
  );
}
