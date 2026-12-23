"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PageColumns, Panel } from "@/components/console/panel";
import { SavedTick } from "@/components/console/savedTick";
import { StatusPill } from "@/components/console/statusPill";
import { ProgressBar } from "@/components/interior/progress-bar";
import { toFirstWrong } from "@/components/businessProfile/fields";
import { SectionEditor, stepProblem } from "@/components/businessProfile/SectionEditor";
import {
  ProblemNotice,
  RestrictionNote,
  Skeleton,
} from "@/components/ui";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import { ApiProblem } from "@/lib/api/client";
import {
  draftFromProfile,
  pruneDraft,
  rebaseDraft,
  takeSavedStep,
  fieldMessage,
  setupHref,
  stepStates,
  stepsFor,
  toPatch,
  wordingFacts,
  useBusinessProfile,
  useSaveBusinessProfile,
  useSetupAction,
  type BusinessProfile,
  type ProfileDraft,
  type StepId,
} from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { SetupDone } from "./SetupDone";
import { StepList } from "./StepList";
import { SETUP } from "../../_ui/copy";
import { Why } from "@/components/why";

const EASE = [0.23, 1, 0.32, 1] as const;

/**
 * A step's hint as its first sentence and the rest. The steps' words are shared with the
 * business profile screen (`lib/api/businessProfile`), so the wizard shows only the first
 * sentence and puts the remainder behind "Why?" rather than keeping a shorter second copy.
 */
export function splitHint(hint: string): { lead: string; rest: string | null } {
  const end = hint.search(/[.?!]\s/);
  if (end < 0) return { lead: hint, rest: null };
  return { lead: hint.slice(0, end + 1), rest: hint.slice(end + 2).trim() || null };
}

/**
 * The business profile asked one question at a time (D-695): the mode a client meets on
 * first login, and the one the dashboard's next steps resume (`setupHref`). The same facts
 * as the full profile, saved by the same call; only the pacing differs.
 *
 * Primary job: get the business's facts in, one topic per step, every step skippable.
 * Progress is the server's (`setup.steps`), so a client who leaves on step 3 resumes on
 * step 3 from any device, and the dashboard reads the same states.
 *
 * Only BUSINESS facts are asked. What each agent says, its voice and its language stay on
 * the agent's own screens.
 */
export function SetupWizard() {
  const { session, href: realmHref } = useClientRealm();
  // Paths below are relative to this account: "/agents" is /c/<slug>/agents.
  const href = (path: string) => realmHref(`/c/${session.orgSlug}${path}`);
  const profile = useBusinessProfile(session);
  const write = useWriteAccess(session, "org:manage", "fill in the business profile");

  useCopilotSurface({
    route: "/c/{slug}/settings/business",
    title: "Business profile, one question at a time",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: profile.data ? "the questions have loaded" : profile.error ? "the questions failed to load" : "still loading",
      },
      ...(profile.data ? wordingFacts(profile.data.wording) : []),
    ],
    apply: noFill,
  });

  if (!profile.data)
    return (
      <Panel>
        {profile.isPending ? (
          <Skeleton rows={6} />
        ) : (
          <ProblemNotice what="Your business profile did not load." error={profile.error} onRetry={() => void profile.refetch()} />
        )}
      </Panel>
    );
  // A failed refresh keeps the wizard mounted under the refusal, so typing is not lost.
  return (
    <>
      {profile.isError && (
        <Panel>
          <ProblemNotice what="Your business profile did not load." error={profile.error} onRetry={() => void profile.refetch()} />
        </Panel>
      )}
      <Wizard profile={profile.data} canWrite={write.allowed} reason={write.reason} href={href} />
    </>
  );
}

function Wizard({
  profile,
  canWrite,
  reason,
  href,
}: {
  profile: BusinessProfile;
  canWrite: boolean;
  reason: string | null;
  href: (path: string) => string;
}) {
  const { session } = useClientRealm();
  const params = useSearchParams();
  const save = useSaveBusinessProfile(session);
  const languages = useAgentLanguageChoices(session);
  const setup = useSetupAction(session);
  // Both show their failure in the ProblemNotice under the step, so neither toasts.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  // Kept apart from the save, which the next step clears as it opens.
  const [savedAt, setSavedAt] = useState(0);
  const setupFeedback = useActionFeedback(setup, { errorDisplay: "inline-only" });
  // `setup` also records the wizard being opened; only a skip belongs on the Skip button.
  const skipStatus = setup.variables?.action === "skip" ? setupFeedback.status : "idle";
  const reduced = useReducedMotion();
  const moved = useRef(false);

  // A refetch never overwrites what the client is typing, but a step nobody has touched
  // follows the newer profile (`rebaseDraft`), so saving it cannot write an old copy back.
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [loaded, setLoaded] = useState(() => ({ profile, draft: draftFromProfile(profile) }));
  if (loaded.profile !== profile) {
    const latest = draftFromProfile(profile);
    setDraft(rebaseDraft(draft, loaded.draft, latest));
    setLoaded({ profile, draft: latest });
  }
  const steps = stepsFor(profile.wording);
  const requested = params.get("step");
  const firstTodo = profile.setup.steps.findIndex((step) => step.state === "todo");
  const [index, setIndex] = useState(() => {
    const asked = steps.findIndex((step) => step.id === requested);
    if (asked >= 0) return asked;
    return firstTodo >= 0 ? firstTodo : steps.length;
  });
  const [direction, setDirection] = useState<1 | -1>(1);

  // Opening the wizard is what stops the dashboard sending a client here again.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || profile.setup.started || !canWrite) return;
    started.current = true;
    setup.mutate({ action: "start" });
  }, [canWrite, profile.setup.started, setup]);

  const states = stepStates(profile);
  // Not asked of somebody who cannot answer.
  const needed = reason === null ? neededSteps(profile) : new Set<StepId>();
  const answered = profile.setup.steps.filter((step) => step.state === "done").length;
  const skipped = profile.setup.steps.filter((step) => step.state === "skipped").length;
  const go = (to: number) => {
    moved.current = true;
    setDirection(to > index ? 1 : -1);
    save.reset();
    setup.reset();
    setIndex(to);
    const step = steps[to];
    // Not a navigation: `router.replace` asks the server for the page again, and the loading page
    // took the question's place meanwhile. `null`, so Next syncs its router to the address.
    window.history.replaceState(null, "", setupHref(href, step?.id));
  };

  const step = steps[index];
  const hint = step ? splitHint(step.hint) : null;
  const problem = step ? stepProblem(draft, step.id) : null;
  // Answered before and not touched now: there is nothing to save and nothing to skip.
  const kept =
    step !== undefined &&
    states[step.id] === "done" &&
    JSON.stringify(toPatch(draft, step.id)) === JSON.stringify(toPatch(loaded.draft, step.id));
  const fields = save.error instanceof ApiProblem ? save.error.fields : undefined;
  const busy = save.isPending || setup.isPending;
  // Typing not yet saved on any step: a reload, or the switch to "All answers", would drop it.
  useUnsavedGuard(JSON.stringify(draft) !== JSON.stringify(loaded.draft));

  const form = useRef<HTMLFormElement>(null);
  const saveAndNext = () => {
    if (!step || problem || busy) return;
    if (kept) return go(index + 1);
    // One refusal at a time: the one for the button just pressed.
    setup.reset();
    // Blank rows are not sent, so they go here too: a refusal names a row by its number.
    setDraft((current) => takeSavedStep(current, pruneDraft(current), step.id));
    save.mutate(toPatch(draft, step.id), {
      onSuccess: (saved) => {
        setSavedAt(Date.now());
        setDraft((current) => takeSavedStep(current, draftFromProfile(saved), step.id));
        go(index + 1);
      },
      onError: () => toFirstWrong(form.current),
    });
  };
  const skip = () => {
    if (!step || busy) return;
    save.reset();
    setup.mutate({ action: "skip", step: step.id }, { onSuccess: () => go(index + 1) });
  };

  if (!step)
    return (
      <Panel>
        <SetupDone
          profile={profile}
          href={href}
          heading={(words) => <StepHeading moved={moved}>{words}</StepHeading>}
          onOpen={(id: StepId) => go(steps.findIndex((s) => s.id === id))}
        />
      </Panel>
    );

  return (
    <PageColumns
      stickySide
      side={
        // One column is a phone or a narrow window: the line over the question says where it stands.
        <nav aria-label="Setup steps" className="hidden @4xl:block">
          <Panel className="space-y-4">
            <div className="space-y-1.5">
              <ProgressBar value={answered} max={steps.length} label={`${answered} of ${steps.length} answered`} />
              {skipped > 0 ? <p className="text-meta tabular-nums text-ink-muted">{skipped} skipped</p> : null}
            </div>
            <StepList
              items={steps.map((item) => ({
                id: item.id,
                label: item.short,
                state: states[item.id],
                needed: needed.has(item.id),
              }))}
              current={step.id}
              onPick={(id) => go(steps.findIndex((s) => s.id === id))}
            />
          </Panel>
        </nav>
      }
    >
      <Panel>
        <div className="mb-4 space-y-2 @4xl:hidden">
          <p className="flex flex-wrap items-center gap-x-3 text-meta tabular-nums text-ink-muted">
            {SETUP.stepOf(index + 1, steps.length)}
            {/* The list of steps ticks it on a wide screen; here the next question replaces the last. */}
            <SavedTick at={savedAt} />
          </p>
          <div aria-hidden className="flex gap-1">
            {steps.map((item, at) => (
              <span
                key={item.id}
                className={`h-1 flex-1 rounded-full ${
                  at === index ? "bg-brand-bright" : states[item.id] === "done" ? "bg-brand-strong" : "bg-line"
                }`}
              />
            ))}
          </div>
        </div>
        {reason && (
          <div className="mb-4">
            <RestrictionNote reason={reason} />
          </div>
        )}
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.section
            key={step.id}
            custom={direction}
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: direction * 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, x: direction * -16 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: EASE }}
          >
            <form
              ref={form}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                saveAndNext();
              }}
              className="space-y-5"
            >
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {/* The name the list, the dashboard and Business profile give this step. */}
                  <StepHeading moved={moved}>{step.short}</StepHeading>
                  {needed.has(step.id) ? <StatusPill tone="warn">{SETUP.needed}</StatusPill> : null}
                </div>
                {/* The hint's first sentence stays; anything after it waits behind "Why?". */}
                <p className="mt-1 text-body text-ink-muted">
                  {step.title} {hint?.lead}
                </p>
                {hint?.rest ? <Why className="-mb-2">{hint.rest}</Why> : null}
              </div>
              <fieldset disabled={!canWrite || busy} className="min-w-0">
                <SectionEditor
                  step={step.id}
                  draft={draft}
                  onChange={setDraft}
                  disabled={!canWrite}
                  readOnly={reason !== null}
                  errorAt={(path) => fieldMessage(fields, path)}
                  wording={profile.wording}
                  languages={languages}
                />
              </fieldset>
              {/* The week says it on the day that is unfinished. */}
              {problem && step.id !== "hours" && (
                <p role="alert" className="text-meta font-semibold text-danger">
                  {problem}
                </p>
              )}
              {/* Each answer that needs a change says so under its own box. */}
              {save.error && <ProblemNotice error={save.error} shownAtField={fields?.map((f) => f.field)} />}
              {setup.error && <ProblemNotice error={setup.error} />}
              {/* On a phone the main action comes first and fills the row, the ways round it under it. */}
              <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex gap-2 max-sm:*:flex-1">
                  {index > 0 && (
                    // Held while Skip or Save works; the pressed one spins.
                    <ActionButton variant="secondary" onClick={() => go(index - 1)} disabled={busy}>
                      Back
                    </ActionButton>
                  )}
                  {canWrite && !kept ? (
                    <ActionButton
                      variant="secondary"
                      // The next question is the answer: a tick here would mark that one skipped.
                      status={skipStatus === "success" ? "idle" : skipStatus}
                      onClick={skip}
                      disabled={save.isPending}
                    >
                      Skip
                    </ActionButton>
                  ) : !canWrite ? (
                    <ActionButton variant="secondary" onClick={() => go(index + 1)}>
                      Next
                    </ActionButton>
                  ) : null}
                </div>
                {canWrite && kept ? (
                  <ActionButton onClick={() => go(index + 1)}>{index === steps.length - 1 ? "Finish" : "Next"}</ActionButton>
                ) : canWrite ? (
                  <ActionButton
                    type="submit"
                    status={saveFeedback.status}
                    disabled={setup.isPending || (Boolean(problem) && step.id !== "hours")}
                    pendingLabel="Saving…"
                    successLabel="Saved"
                  >
                    {index === steps.length - 1 ? "Save and finish" : "Save and continue"}
                  </ActionButton>
                ) : null}
              </div>
            </form>
          </motion.section>
        </AnimatePresence>
      </Panel>
    </PageColumns>
  );
}

/**
 * The steps that stop an agent taking calls until answered: the server's list, which names
 * people who take calls only when an agent answers calls or hands them over. Once answered a
 * step is needed again only if the server still says something in it is missing.
 */
function neededSteps(profile: BusinessProfile): Set<StepId> {
  const states = stepStates(profile);
  return new Set<StepId>([
    ...profile.required_steps.filter((id) => states[id] !== "done"),
    ...profile.blockers.map((blocker) => blocker.step),
  ]);
}

/**
 * The question a step asks. It takes focus when it arrives after a move: the old step stays on
 * screen until it has faded out, so the heading can only be focused from its own first render.
 */
function StepHeading({ moved, children }: { moved: RefObject<boolean>; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    heading.current?.focus();
  }, [moved]);
  return (
    <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-heading text-ink focus:outline-none">
      {children}
    </h2>
  );
}
