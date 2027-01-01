"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { useDraftHold } from "@/components/draftHold";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { Tabs } from "@/components/interior/tabs";
import {
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  formatCount,
  formatIST,
} from "@/components/ui";
import { useFollowUp, useMoveFollowUp, type FollowUpOut } from "@/lib/api/followUps";
import { useFollowUpNow, useSituations } from "@/lib/api/followUpPeople";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { lookup } from "@/lib/lookup";

import { RecordLoading } from "../../ClientPageTop";
import { STATUS_TONES, STATUS_WORDS } from "../followUpCopy";
import { TrialNotice } from "../TrialNotice";
import { FOR_WHOM, SITUATION_LOOK } from "../situationCopy";
import { IN_IT_NOW, NowBand, type PeopleOf } from "./NowBand";
import { EnquiryDays, StopsWhen } from "./SideCards";
import { SimpleSteps, isSimple } from "./SimpleSteps";
import { TryIt } from "./TryIt";
import { isFollowUpConflict, useConflictToast } from "./conflict";
import { dateFields, fillDates, useDateChoice } from "@/components/console/dateChoice";
import { PublishPanel } from "./PublishPanel";
import { ResultsTab } from "./ResultsTab";
import { RunsTab } from "./RunsTab";
import { StepsTab, type AskedStep } from "./StepsTab";
import { wordsFor } from "@/lib/plainWords";
import { UnsavedRegistry } from "@/lib/useUnsavedGuard";
import { useOwnWords } from "@/lib/api/ownWords";
import { counted } from "@/lib/ownWords";

/** What the results open on, the days the page's own heading counts. */
const RESULT_DAYS = 30;

const tabs = (people: string) => [
  { value: "steps", label: "Steps" },
  { value: "runs", label: people },
  { value: "results", label: "Results" },
];

/**
 * ONE FOLLOW-UP (D-940).
 *
 * PRIMARY JOB: see what happens to a person, step by step, and make a small change to it.
 *
 * - One of the situations opens on its few choices, which save at once (D-1418); "Change every step" is
 *   the full editor below. Steps somebody shaped by hand have only the full editor.
 * - Every figure, and every "12 here" beside a step, opens its people under the People tab.
 * - Small edits go to the draft (founder decision 4); "Publish" is the one large button
 *   and appears only when the draft differs from what runs. Its problems are buttons that
 *   open the step they are about.
 * - Anything bigger is "Ask Pip to change it", which prefills and never sends.
 * - Steps / People / Results are peer views of one Follow-up (D-655): each is complete
 *   on its own and a reader picks one.
 */
export function FollowUpScreen({ followUpId }: { followUpId: string }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const me = useMe(session);
  const query = useFollowUp(session, followUpId);
  const write = useWriteAccess(session, "leads:dispatch", "change this Follow-up");
  const [tab, setTab] = useState(useSearchParams().get("people") === "now" ? "runs" : "steps");
  /** The step a publish problem was pressed for, until the list has opened it. */
  const [asked, setAsked] = useState<AskedStep | null>(null);
  /** Every step in the full editor, rather than a situation's few choices. */
  const [everyStep, setEveryStep] = useState(false);
  /** Whom the People tab is narrowed to. */
  const [who, setWho] = useState<PeopleOf | null>(tab === "runs" ? IN_IT_NOW : null);
  const drafts = useDraftHold();
  const situations = useSituations(session);
  const atSteps = useFollowUpNow(session, followUpId);
  const resultDates = useDateChoice(`follow-up-results:${session.orgSlug}`, RESULT_DAYS);
  const data = query.data;

  useCopilotSurface(
    data
      ? {
          route: `/c/${slug}/follow-ups/${followUpId}`,
          title: data.name,
          realm: "client",
          saves: "view",
          fields: dateFields("follow-up-results", resultDates),
          facts: [
            { key: "status", label: "Status", value: lookup(STATUS_WORDS, data.status) ?? data.status },
            { key: "starts", label: "What starts it", value: data.starts_when },
            { key: "rules", label: "How it goes on and ends, where not as usual", value: data.rules.join(". ") || "as usual" },
            { key: "steps", label: "Steps", value: data.steps.map((step) => step.summary).join(" → ") },
            {
              key: "unpublished",
              label: "Changes not published",
              value: data.has_unpublished_changes ? "yes" : "no",
            },
            { key: "result_dates", label: "Dates its Results tab covers (IST)", value: resultDates.words },
          ],
          apply: (items) => {
            fillDates("follow-up-results", resultDates, items);
            setTab("results");
          },
        }
      : null,
  );

  const refused = me.data !== undefined && !me.data.permissions.includes("leads:read");
  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason="Follow-ups are for those who may see the people you call. Ask your owner." />
      </Panel>
    );
  }

  const back = { href: href(`/c/${slug}/follow-ups`), label: "All Follow-ups" };
  if (query.isLoading) {
    return <RecordLoading list="follow-ups" />;
  }
  if (!data) {
    return (
      <PageStack rows>
        <PageTop back={back} title="This Follow-up" />
        <Panel>
          <ProblemNotice what="This Follow-up did not load." error={query.error} onRetry={() => void query.refetch()} />
        </Panel>
      </PageStack>
    );
  }

  const openStep = (stepId: string, code: string) =>
    drafts.hold(() => {
      setTab("steps");
      setEveryStep(true);
      setAsked({ stepId, code });
    });

  const toPublish = write.allowed && (data.has_unpublished_changes || data.status === "draft");
  const situation = situations.data?.items.find((item) => item.follow_up?.id === data.id);
  const simple = situation !== undefined && isSimple(situation, data);
  const look = situation && SITUATION_LOOK[situation.key];
  // A figure, a step and the way to every step take the choices away; unsaved ones are asked about.
  const showPeople = (next: PeopleOf) =>
    drafts.hold(() => {
      setWho(next);
      setTab("runs");
    });
  const stepsHere = new Map(atSteps.data?.here.map((step) => [step.step_id, step.people]));
  const onHere = (stepIds: readonly string[], words: string) => showPeople({ words, filters: stepIds.map((step_id) => ({ step_id })) });
  const elsewhere = atSteps.data ? atSteps.data.here.filter((step) => !data.steps.some((each) => each.id === step.step_id)) : [];
  const elsewhereCount = elsewhere.reduce((sum, step) => sum + step.people, 0);

  return (
    <PageStack>
      <PageTop
        back={back}
        title={data.name}
        mark={
          look ? (
            <span aria-hidden data-place={look.place} className="grid size-9.5 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
              <look.icon className="size-5" />
            </span>
          ) : undefined
        }
        status={
          <StatusPill tone={lookup(STATUS_TONES, data.status) ?? "neutral"} dot={data.status === "draft" ? STATE_DOT.draft : undefined}>
            {wordsFor(STATUS_WORDS, data.status)}
          </StatusPill>
        }
        summary={
          <>
            {situation && FOR_WHOM[situation.key] ? <span>{`${FOR_WHOM[situation.key]}. `}</span> : null}
            <span>{`Starts when: ${data.starts_when}`}</span>.{" "}
            {data.rules.map((rule) => (
              <Fragment key={rule}>
                <span>{rule}</span>.{" "}
              </Fragment>
            ))}
            {data.live_version ? <span>{`Published ${formatIST(data.live_version.published_at)}.`}</span> : null}
          </>
        }
        actions={
          write.allowed ? (
            <>
              <AskAssistant
                size="md"
                label={`Ask ${ASSISTANT_NAME} to change it`}
                prompt={`Change my Follow-up “${data.name}”: `}
              />
              <StatusActions followUp={data} />
              {data.trigger.kind === "manual" && data.status === "live" && (
                <Link
                  href={href(`/c/${slug}/leads?follow_up=${data.id}`)}
                  // Publish is the page's filled button while there is something to publish.
                  className={toPublish ? SECONDARY_BUTTON : PRIMARY_BUTTON}
                >
                  Start for {own.people}
                </Link>
              )}
            </>
          ) : undefined
        }
      />

      <div className="space-y-3 empty:hidden">
        <RestrictionNote reason={write.reason} />
        <TrialNotice />
      </div>

      {data.pause_reason === "account_reopened" && (
        <NoticeBox tone="warn" title="Paused: your account was opened again">
          <p>It calls and messages nobody until you press Resume.</p>
        </NoticeBox>
      )}

      {toPublish && <PublishPanel followUp={data} onOpenStep={openStep} />}

      {!toPublish && data.status === "live" && data.problems.length > 0 ? (
        <NoticeBox tone="warn" title="On, but it cannot run">
          <ul className="space-y-1">
            {data.problems.map(({ step_id: stepId, code, message }, at) => (
              <li key={`${stepId}-${code}-${at}`} className="flex flex-wrap items-center gap-x-3">
                <span className="min-w-0">{message}</span>
                {stepId && write.allowed ? (
                  <button type="button" className={TEXT_ACTION} onClick={() => openStep(stepId, code)}>
                    Open step
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </NoticeBox>
      ) : null}

      <NowBand followUpId={data.id} light={look ? look.place : "festival"} onShow={showPeople} />

      <Panel>
        <UnsavedRegistry.Provider value={drafts.registry}>
          <Tabs
            label="This Follow-up"
            items={tabs(own.People)}
            value={tab}
            onValueChange={(next) => {
              // The tab's own press is for everybody; a figure or a step narrows it.
              setWho(null);
              setTab(next);
            }}
            className="-mt-2"
            panelClassName="pt-4"
            renderPanel={(value) =>
              value === "runs" ? (
                <RunsTab followUp={data} canStop={write.allowed} who={who} onEverybody={() => setWho(null)} />
              ) : value === "results" ? (
                <ResultsTab followUp={data} dates={resultDates} />
              ) : (
                <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
                  <div data-place={look?.place ?? "festival"} className="min-w-0">
                    <h2 className="mb-3 text-heading text-ink">What happens</h2>
                    {simple && !everyStep ? (
                      <SimpleSteps situation={situation} followUp={data} canEdit={write.allowed} here={stepsHere} onHere={onHere} />
                    ) : (
                      <StepsTab followUp={data} canEdit={write.allowed} asked={asked} onAsked={() => setAsked(null)} here={stepsHere} onHere={onHere} />
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-x-5 empty:hidden">
                      {elsewhereCount > 0 ? (
                        <button
                          type="button"
                          className={`${TEXT_ACTION}`}
                          onClick={() => onHere(elsewhere.map((step) => step.step_id), "At steps of an older version")}
                        >
                          {`${counted(formatCount(elsewhereCount), elsewhereCount, own.person, own.people)} at steps of an older version`}
                        </button>
                      ) : null}
                      {simple ? (
                        <button type="button" className={`${TEXT_ACTION}`} aria-pressed={everyStep} onClick={() => drafts.hold(() => setEveryStep(!everyStep))}>
                          {everyStep ? "Back to the short view" : write.allowed ? "Change every step" : "See every step"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="space-y-4">
                    <StopsWhen followUp={data} canEdit={write.allowed} />
                    <TryIt followUpId={data.id} hasDraft={data.has_unpublished_changes} />
                    <EnquiryDays calls={data.steps.some((step) => step.kind === "call")} />
                  </div>
                </div>
              )
            }
          />
        </UnsavedRegistry.Provider>
        {drafts.question}
      </Panel>
    </PageStack>
  );
}

/** Pause, resume and turn off. Turning off stops every lead in it, so it is confirmed. */
function StatusActions({ followUp }: { followUp: FollowUpOut }) {
  const { session } = useClientRealm();
  const move = useMoveFollowUp(session, followUp.id);
  const conflict = useConflictToast();
  // In the dialog a refusal is drawn there; the top of the page has no room for one.
  const [confirmOff, setConfirmOff] = useState(false);
  const feedback = useActionFeedback(move, {
    errorDisplay: confirmOff ? "inline" : (error) => (isFollowUpConflict(error) ? "inline" : "toast"),
    errorTitle: "Nothing was changed",
    successToast: (_data, vars) =>
      vars.move === "pause" ? "Paused" : vars.move === "resume" ? "Switched on" : vars.move === "turn-off" ? "Switched off" : null,
  });
  const pending = feedback.status === "pending";
  // The pressed move spins; the others hold until it lands.
  const moving = (which: "pause" | "resume" | "turn-off") => pending && move.variables?.move === which;
  const run = (which: "pause" | "resume") =>
    move.mutate({ move: which }, { onError: (error) => conflict(error) });

  return (
    <div className="flex flex-wrap gap-2 empty:hidden max-sm:[&>button]:flex-1">
      {followUp.status === "live" && (
        <ActionButton
          variant="secondary"
          status={moving("pause") ? "pending" : "idle"}
          pendingLabel="Pausing…"
          disabled={pending && !moving("pause")}
          onClick={() => run("pause")}
        >
          Pause
        </ActionButton>
      )}
      {(followUp.status === "paused" || followUp.status === "off") && followUp.live_version && (
        <ActionButton
          variant="secondary"
          status={moving("resume") ? "pending" : "idle"}
          pendingLabel="Switching on…"
          disabled={pending && !moving("resume")}
          onClick={() => run("resume")}
        >
          {followUp.status === "paused" ? "Resume" : "Switch back on"}
        </ActionButton>
      )}
      {(followUp.status === "live" || followUp.status === "paused") && (
        <ActionButton
          variant="secondary"
          // The dialog's own button does the waiting.
          disabled={pending && !confirmOff}
          onClick={() => {
            move.reset();
            setConfirmOff(true);
          }}
        >
          Switch off
        </ActionButton>
      )}

      {confirmOff && (
        <ConfirmDialog
          title={`Switch off “${followUp.name}”?`}
          confirmLabel="Switch it off"
          pendingLabel="Switching off…"
          cancelLabel={followUp.status === "paused" ? "Keep it" : "Keep it on"}
          status={feedback.status}
          error={move.error}
          onCancel={() => {
            move.reset();
            setConfirmOff(false);
          }}
          onConfirm={() =>
            move.mutate(
              { move: "turn-off" },
              {
                onSuccess: () => setConfirmOff(false),
                onError: (error) => {
                  if (conflict(error)) setConfirmOff(false);
                },
              },
            )
          }
        >
          <p>
            <strong className="font-semibold text-ink">It stops for everyone in it now.</strong>
          </p>
          <p>
            {followUp.starter === "call_new_leads"
              ? "Anybody new is still saved, but this no longer calls them."
              : "Nobody new starts it."}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
