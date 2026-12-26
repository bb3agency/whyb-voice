"use client";

import Link from "next/link";
import { MessageCircle, Mic, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { OpenUnder, RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import {
  ANY_LENGTH_LABEL,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
} from "@/components/ui";
import { useAgent, useCallNotices, useSetCallNotices, type DisclosureIn } from "@/lib/api/agents";
import { problemOf } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { Term } from "@/lib/glossary";
import type { Place } from "@/lib/places";
import { splitPromise } from "@/lib/truthfulAnswer";

import { IntroducedOpeningFix, OPENING_INTRODUCES } from "../../agents/panels/openingLineFix";

/**
 * THE CALL NOTICES — one AI switch and one recording switch for every call (D-1021).
 *
 * Founder, 19 Nov 2026: every call made from or to the client's numbers, inbound and
 * outbound, has a single AI switch and a single recording switch; the words follow the
 * call's direction. So the switches are the account's, set here, and each agent's page only
 * shows them. Two switches, not one: "this is an AI" and "this call is recorded" are
 * separate obligations under separate regimes (D-163).
 *
 * `org:manage` is the owner's; an operator in "view as client" can flip them too (D-587),
 * and every flip is audited. With a switch on, each opening says the notice in its own words
 * (D-971), so no sentence is quoted. "Off" never makes the agent lie: the server's
 * truthful-answer promise is the row above the switches, in its own words.
 *
 * A refusal names the one agent whose opening already says who is calling, with a button
 * to it, so the owner has one thing to fix rather than a paragraph to read.
 */
export function CallNoticesScreen() {
  const { session, href } = useClientRealm();
  const notices = useCallNotices(session);
  const save = useSetCallNotices(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change the call notices");
  // The switch last turned on, so a refusal naming an agent can be fixed in place and the
  // same switch turned on again once that agent's opening line is changed.
  const [lastOn, setLastOn] = useState<DisclosureIn | null>(null);
  const flip = (payload: DisclosureIn, next: boolean) => {
    setLastOn(next ? payload : null);
    // `run`: a double press is one change, and one row in the record of who changed it.
    feedback.run(payload);
  };
  const blocked = problemOf<"OpeningIntroducesOnAgent">(save.error, OPENING_INTRODUCES);
  const agentId = typeof blocked?.agent_id === "string" ? blocked.agent_id : "";
  const agentName = typeof blocked?.agent_name === "string" ? blocked.agent_name : "";
  // Beside the switch that was pressed: its saving, its tick, or what refused it.
  const pressed = save.variables ? (save.variables.ai_disclosure_enabled !== undefined ? "ai" : "recording") : null;
  const statusOf = (which: "ai" | "recording") => (pressed === which ? feedback.status : "idle");
  const refusal =
    save.error == null ? null : agentId && lastOn ? (
      <BlockedAgent
        agentId={agentId}
        agentName={agentName}
        error={save.error}
        retrying={save.isPending}
        retry={() => save.mutate(lastOn)}
        agentHref={href(`/c/${session.orgSlug}/agents/${agentId}`)}
      />
    ) : (
      <ProblemNotice error={save.error} />
    );

  const promise = notices.data ? splitPromise(notices.data.truthful_answer_rule) : null;

  return (
    <PageStack>
      <PageTop />
      <RestrictionNote reason={write.reason} />
      {notices.error || !notices.data ? (
        <Panel>
          {notices.error ? (
            <ProblemNotice error={notices.error} what="Your call notices did not load." onRetry={() => void notices.refetch()} />
          ) : (
            <Skeleton rows={3} label="Checking your call notices" />
          )}
        </Panel>
      ) : null}
      {notices.data && promise ? (
        <SentenceCard heading="h2" title="Said at the start of a call">
          {/* Above the switches, so two "off" positions are never read as "it may pass for human". */}
          <SentenceRow icon={ShieldCheck} place="green" plain>
            <span>{promise.lead}</span>
            {promise.rest ? (
              <RowInfo about="the truthful answers">
                <p>{promise.rest}</p>
              </RowInfo>
            ) : null}
            <span className={UNDER}>This cannot be switched off.</span>
          </SentenceRow>
          <NoticeRow
            icon={MessageCircle}
            place="evening"
            label="Say it is an AI assistant"
            checked={notices.data.ai_disclosure_enabled}
            locked={!write.allowed}
            held={save.isPending}
            status={statusOf("ai")}
            refusal={pressed === "ai" ? refusal : null}
            onLine="Every call says so when it starts."
            offLine="Calls won't bring it up, but always say so if asked."
            onChange={(next) => flip({ ai_disclosure_enabled: next }, next)}
          >
            <RowInfo about="saying it is an AI assistant">
              <p>
                Each call says a notice that is on in its opening, in its own words: a call your agent answers and a call it
                makes each say it their own way. When you switch one, Pip rewrites the openings. Until then a short set
                sentence is said with the opening, so no call goes out without it.
              </p>
              <p>One setting for all your agents, lines and campaigns. Changes take effect on the next call.</p>
            </RowInfo>
          </NoticeRow>
          <NoticeRow
            icon={Mic}
            place="sea"
            label="Say the call is being recorded"
            checked={notices.data.recording_notice_enabled}
            locked={!write.allowed}
            held={save.isPending}
            status={statusOf("recording")}
            refusal={pressed === "recording" ? refusal : null}
            onLine={
              notices.data.calls_recorded
                ? "Every call says so when it starts."
                : "Calls are not recorded now, so nothing is said."
            }
            offLine="Calls are still recorded. Tell callers another way."
            offIsWarning={notices.data.calls_recorded}
            onChange={(next) => flip({ recording_notice_enabled: next }, next)}
          >
            <RowInfo about="saying the call is recorded">
              <p>
                Calls are still recorded — the recording switch only stops the announcement. Telling callers is still your
                duty under the <Term id="dpdp" term="DPDP Act" />; with this off, your own privacy notice has to cover it.
              </p>
              <p>One setting for all your agents, lines and campaigns. Changes take effect on the next call.</p>
            </RowInfo>
          </NoticeRow>
        </SentenceCard>
      ) : null}
    </PageStack>
  );
}

/** A second line of a row, under its sentence. */
const UNDER = "mt-0.5 block text-meta text-ink-muted";

/**
 * A switch refused because one agent's opening line already says who is calling: that
 * agent's opening line, fixed in place with the agent's own fix (`openingLineFix`), which
 * saves the line and turns the switch on again; and a button to the agent for anything more.
 */
function BlockedAgent({
  agentId,
  agentName,
  error,
  retrying,
  retry,
  agentHref,
}: {
  agentId: string;
  agentName: string;
  error: unknown;
  retrying: boolean;
  retry: () => void;
  agentHref: string;
}) {
  const { session } = useClientRealm();
  const agent = useAgent(session, agentId);
  return (
    <div className="space-y-2">
      {!agent.data ? (
        <ProblemNotice error={error} />
      ) : (
        <IntroducedOpeningFix agent={agent.data} error={error} retry={retry} retrying={retrying} />
      )}
      <Link href={agentHref} className={`${SECONDARY_BUTTON_SM} ${ANY_LENGTH_LABEL}`}>
        {agentName ? `Open ${agentName}` : "Open the agent"}
      </Link>
    </div>
  );
}

/**
 * One notice, as a switch and one line saying what its current position does.
 *
 * While either is saving, neither takes a press: the two write one row, and a second click
 * before the first response would race it. What refused it opens under it, never above.
 */
function NoticeRow({
  icon,
  place,
  label,
  checked,
  locked,
  held,
  status,
  refusal,
  onLine,
  offLine,
  offIsWarning = false,
  onChange,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  label: string;
  checked: boolean;
  locked: boolean;
  held: boolean;
  status: FeedbackStatus;
  refusal: ReactNode;
  onLine: string;
  offLine: string;
  /** Off leaves a duty the owner must meet elsewhere, so the off line is a warning. */
  offIsWarning?: boolean;
  onChange: (next: boolean) => void;
  /** Its (i): what the switch does and does not do. */
  children: ReactNode;
}) {
  const lineId = useId();
  const warn = !checked && offIsWarning;
  return (
    <SentenceRow
      icon={icon}
      place={place}
      plain
      end={
        <ToggleSwitch
          label={<span className="sr-only">{label}</span>}
          checked={checked}
          disabled={locked}
          held={held}
          status={status}
          onChange={onChange}
          describedBy={lineId}
        />
      }
    >
      <span aria-hidden>{label}</span>
      {children}
      <span
        id={lineId}
        data-notice={warn ? "warn" : undefined}
        className={`mt-0.5 flex items-start gap-1.5 text-meta ${warn ? "text-ink" : "text-ink-muted"}`}
      >
        {warn && <TriangleAlert aria-hidden className="mt-[3px] h-3.5 w-3.5 shrink-0 text-warn" />}
        <span>{checked ? onLine : offLine}</span>
      </span>
      <OpenUnder open={refusal !== null}>{refusal}</OpenUnder>
    </SentenceRow>
  );
}
