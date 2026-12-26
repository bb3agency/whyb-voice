"use client";

import { Bot, Check, FileText, Mic, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { formatCountOf } from "@/components/ui";
import type { CallerNotice } from "@/lib/api/callerNotice";
import { useClientRealm } from "@/lib/api/session";

import { blankLabel, valueOf, type BlankValues } from "@/lib/noticeDraft/blanks";

import { CALLER_NOTICE_COPY as COPY, CALLER_NOTICE_KEPT as KEPT } from "./copy";

/**
 * Over the sheet: how many blanks are filled, and a jump to each.
 */
export function FillPanel({
  keys,
  values,
  onClear,
}: {
  keys: string[];
  values: BlankValues;
  onClear: () => void;
}) {
  const jump = (key: string) => {
    const field = Array.from(document.querySelectorAll<HTMLElement>("[data-blank-field]")).find(
      (element) => element.dataset.blankField === key,
    );
    field?.scrollIntoView({ block: "center", behavior: "smooth" });
    field?.focus({ preventScroll: true });
  };
  const done = keys.filter((key) => valueOf(values, key) !== null).length;

  if (keys.length === 0) return null;
  return (
    <SentenceCard
      heading="h2"
      title={COPY.fillHeading}
      foot={
        <ul aria-label={COPY.fillHeading} className="flex flex-wrap gap-2 border-t border-line py-3.5">
          {keys.map((key) => {
            const filled = valueOf(values, key) !== null;
            return (
              <li key={key} className="max-w-full">
                <button
                  type="button"
                  onClick={() => jump(key)}
                  aria-label={`Go to the blank: ${blankLabel(key)}${filled ? ", filled" : ""}`}
                  className={`press inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-[0.625rem] px-3 py-1 text-left text-body [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 ${
                    filled ? "bg-brand-soft font-emphasis text-brand-strong" : "bg-surface text-ink ring-1 ring-line ring-inset hover:bg-ink/[0.04]"
                  }`}
                >
                  {filled ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} /> : null}
                  {blankLabel(key)}
                </button>
              </li>
            );
          })}
        </ul>
      }
    >
      <SentenceRow
        icon={FileText}
        place="festival"
        plain
        endBelow
        end={
          done > 0 ? (
            <button type="button" onClick={onClear} className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`}>
              {COPY.clear}
            </button>
          ) : null
        }
      >
        <span className="font-semibold">
          {done} of {keys.length}
        </span>{" "}
        blanks filled
        <Under>{COPY.localOnly}</Under>
      </SentenceRow>
    </SentenceCard>
  );
}

/** A second line of a row, under its sentence. */
function Under({ children }: { children: ReactNode }) {
  return <span className="mt-0.5 block text-meta text-ink-muted">{children}</span>;
}

/** The two facts about this account the owner must see before publishing. */
export function AccountFacts({ notice }: { notice: CallerNotice }) {
  const nothing = notice.collected.length === 0;
  const announcing = notice.ai_disclosure_off.length + notice.recording_notice_off.length === 0;
  if (!nothing && announcing) return null;
  return (
    <SentenceCard heading="h2" title="Before you publish it">
      {nothing && (
        <SentenceRow icon={FileText} place="sea" plain>
          {COPY.nothingListed}
          <RowInfo about="caller details in the notice">
            <p>{COPY.nothingListedWhy}</p>
          </RowInfo>
        </SentenceRow>
      )}
      <AnnouncementsOff notice={notice} />
    </SentenceCard>
  );
}

/**
 * The agents whose opening announcements are switched off (D-163). With one off, the
 * obligation moves onto this notice, so the agents are NAMED. The truthful-answer sentence
 * comes first, because "announcement off" read alone describes a product that conceals; both
 * sentences keep their words and stay in view (UX-DOCTRINE §8.7).
 */
function AnnouncementsOff({ notice }: { notice: CallerNotice }) {
  const { session, href } = useClientRealm();
  const groups = [
    { key: "ai", icon: Bot, said: "do not say they are AI at the start", one: "does not say it is AI at the start", agents: notice.ai_disclosure_off },
    { key: "recording", icon: Mic, said: "do not say the call is recorded", one: "does not say the call is recorded", agents: notice.recording_notice_off },
  ].filter((group) => group.agents.length > 0);

  if (groups.length === 0) return null;

  return (
    <>
      <SentenceRow icon={ShieldCheck} place="green" plain>
        {KEPT.guarantee}
        <Under>{KEPT.obligation}</Under>
      </SentenceRow>
      {groups.map((group) => (
        <SentenceRow
          key={group.key}
          icon={group.icon}
          place="sunrise"
          plain
          endBelow
          end={
            <Link href={href(`/c/${session.orgSlug}/settings/call-notices`)} className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`}>
              Open Call notices
              <span className="sr-only">: {group.key === "ai" ? COPY.offAi : COPY.offRecording}</span>
            </Link>
          }
        >
          <span className="font-semibold">{formatCountOf(group.agents.length, "agent")}</span>{" "}
          {group.agents.length === 1 ? group.one : group.said}
          <RowInfo about="what these settings cover">
            <p>{COPY.offWhy}</p>
          </RowInfo>
          <Under>{group.agents.join(", ")}</Under>
        </SentenceRow>
      ))}
    </>
  );
}
