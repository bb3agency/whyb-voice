"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Building2,
  Clock,
  Info,
  Languages,
  ListChecks,
  MapPin,
  MessageCircleQuestion,
  PhoneForwarded,
  Tag,
  Users,
} from "lucide-react";

import { SectionEditor, stepProblem } from "@/components/businessProfile/SectionEditor";
import { ConfirmDialog } from "@/components/confirmDialog";
import { LightBand } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl, type SegmentedOption } from "@/components/interior/segmented-control";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import {
  DAYS,
  FACTS_SECTION,
  STEPS_MODE,
  setupHref,
  stepStates,
  stepsFor,
  useBusinessProfile,
  useProfileEdit,
  wordingFacts,
  type BusinessProfile,
  type SectionCopy,
  type SectionId,
} from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useNamedPart } from "@/lib/useNamedPart";
import { UnsavedRegistry, type UnsavedRegistryValue } from "@/lib/useUnsavedGuard";

import { say } from "@/lib/words/say";
import { AnswerCard, type AnswerLook, type AnswerSays } from "./AnswerCard";
import { BusinessCopySection } from "./BusinessCopySection";
import { savedAnswer } from "./SavedAnswer";
import { SetupWizard, splitHint } from "./SetupWizard";
import { WeekBars, dayWords } from "./WeekBars";

const MODES: SegmentedOption[] = [
  { value: "all", label: "All answers" },
  { value: STEPS_MODE, label: "One at a time" },
];

/**
 * Business details: the business's facts, which every agent of the account answers with
 * (D-695). Two ways through the same facts, saved by the same call: every topic on one
 * page, or one question at a time (`?mode=steps`, where a new client starts and where the
 * dashboard's next steps resume). One screen rather than two sidebar entries, so a client
 * never wonders which of them holds the answer.
 */
export function BusinessProfileScreen() {
  const { session, href: realmHref } = useClientRealm();
  const href = (path: string) => realmHref(`/c/${session.orgSlug}${path}`);
  const params = useSearchParams();
  const steps = params.get("mode") === STEPS_MODE;
  // Switching mode unmounts the other way's forms and their typing with them, and
  // `beforeunload` never sees an in-app move. The sections report their unsaved edits here
  // (`useUnsavedGuard`), the same registry `SettingsLayout` keeps, and the switch asks first.
  const drafts = useRef(new Set<string>());
  const registry = useMemo<UnsavedRegistryValue>(
    () => ({
      report: (id, dirty) => {
        if (dirty) drafts.current.add(id);
        else drafts.current.delete(id);
      },
    }),
    [],
  );
  const [pending, setPending] = useState<string | null>(null);
  const go = (mode: string) =>
    window.history.replaceState(null, "", mode === STEPS_MODE ? setupHref(href) : href("/settings/business"));
  const to = (mode: string) => {
    if (mode === (steps ? STEPS_MODE : "all")) return;
    if (drafts.current.size > 0) setPending(mode);
    else go(mode);
  };
  // The same read both ways make, from the cache.
  const read = useBusinessProfile(session);
  const answers = read.data?.setup.steps;
  return (
    <PageStack>
      <PageTop
        // Over all the answers the same is said on the business's own tile.
        summary={
          steps && answers ? (
            <>
              <b>
                {answers.filter((step) => step.state === "done").length} of {answers.length} answers given.
              </b>{" "}
              Your agents answer with these.
            </>
          ) : undefined
        }
        summaryPending={steps && read.isPending && "8 of 8 answers given. Your agents answer with these."}
        actions={
          <SegmentedControl
            label="How to answer"
            options={MODES}
            value={steps ? STEPS_MODE : "all"}
            onValueChange={to}
            fill
          />
        }
      />
      <UnsavedRegistry.Provider value={registry}>
        {steps ? <SetupWizard /> : <AllAnswers onSteps={() => to(STEPS_MODE)} />}
      </UnsavedRegistry.Provider>
      {pending !== null ? (
        <ConfirmDialog
          title={say("Leave without saving?")}
          confirmLabel={say("Discard changes")}
          pendingLabel="Discarding…"
          cancelLabel={say("Keep editing")}
          pending={false}
          error={null}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null);
            drafts.current.clear();
            go(pending);
          }}
        >
          <p>Your changes to the business profile have not been saved.</p>
        </ConfirmDialog>
      ) : null}
    </PageStack>
  );
}

/** Every topic on one page, each saved on its own, so fixing a price never resends the
 *  hours. Readable by everyone on the account; editable by an owner, and by an operator in
 *  a view-as session. */
function AllAnswers({ onSteps }: { onSteps: () => void }) {
  const { session, href: realmHref } = useClientRealm();
  // Paths below are relative to this account: "/verify-business" is /c/<slug>/verify-business.
  const href = (path: string) => realmHref(`/c/${session.orgSlug}${path}`);
  const profile = useBusinessProfile(session);
  const write = useWriteAccess(session, "org:manage", "change the business profile");

  useCopilotSurface({
    route: "/c/{slug}/settings/business",
    title: "Business details",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: profile.data
          ? "the business profile has loaded"
          : profile.error
            ? "the profile failed to load"
            : "still loading",
      },
      ...(profile.data
        ? [
            {
              key: "still_needed",
              label: "What agents still need before they can take calls",
              value: profile.data.blockers.map((b) => b.message).join(" ") || "nothing",
            },
            ...wordingFacts(profile.data.wording),
          ]
        : []),
    ],
    apply: noFill,
  });

  // A later read that fails keeps the page, and with it everything typed and not saved.
  if (!profile.data)
    return (
      <Panel>
        {profile.error ? (
          <ProblemNotice what="Your business profile did not load." error={profile.error} onRetry={() => void profile.refetch()} />
        ) : (
          <Skeleton rows={8} />
        )}
      </Panel>
    );
  return (
    <>
    {profile.error ? <ProblemNotice what="Your business profile did not load." error={profile.error} onRetry={() => void profile.refetch()} /> : null}
    <Profile profile={profile.data} href={href} canWrite={write.allowed} reason={write.reason} onSteps={onSteps}>
      <BusinessCopySection session={session} canWrite={write.allowed} />
    </Profile>
    </>
  );
}

/** The cards under the light, in the order they stand. Pip's examples come after them. */
const CARDS = ["services", "faqs", "branches", "contacts", "staff", "booking", "languages", "facts"] as const;

const LOOKS: Record<SectionId, AnswerLook> = {
  hours: { icon: Clock, place: "green", add: "Add your hours" },
  services: { icon: Tag, place: "sea", add: "Add one" },
  faqs: { icon: MessageCircleQuestion, place: "evening", add: "Add a question" },
  branches: { icon: MapPin, place: "festival", add: "Add a place" },
  contacts: { icon: PhoneForwarded, place: "rose", add: "Add a person" },
  staff: { icon: Users, place: "garden", add: "Add a name" },
  booking: { icon: ListChecks, place: "sunrise", add: "Write them" },
  languages: { icon: Languages, place: "sea", add: "Choose them" },
  facts: { icon: Info, place: "evening", add: "Add a fact" },
};

function Profile({
  profile,
  href,
  canWrite,
  reason,
  onSteps,
  children,
}: {
  profile: BusinessProfile;
  href: (path: string) => string;
  canWrite: boolean;
  reason: string | null;
  /** To the same answers one at a time. */
  onSteps: () => void;
  /** The last card, after the topics its words come from. */
  children: ReactNode;
}) {
  // Each card saves its own topic, and this draft keeps whatever is being typed in the
  // others. A topic nobody has touched follows the newer profile: left at its old copy it
  // would read as unsaved, and its Save would put the old answer back.
  const edit = useProfileEdit(profile);
  const { draft, saved, setDraft } = edit;
  const languages = useAgentLanguageChoices(useClientRealm().session);
  const [open, setOpen] = useState<ReadonlySet<SectionId>>(new Set());
  const show = (id: SectionId, on: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const sections = new Map<SectionId, SectionCopy>([...stepsFor(profile.wording), FACTS_SECTION].map((step) => [step.id, step]));
  useNamedPart(true, (id) => {
    const named = id.startsWith("answers-") ? (id.slice("answers-".length) as SectionId) : null;
    if (named && sections.has(named)) show(named, true);
  });

  const states: Partial<Record<SectionId, "done" | "skipped" | "todo">> = stepStates(profile);
  // "Needed" is not asked of somebody who cannot answer.
  const readOnly = reason !== null;
  const blocking = new Map<SectionId, string>(readOnly ? [] : profile.blockers.map((blocker) => [blocker.step, blocker.message]));
  const nudged = new Map<SectionId, string>(readOnly ? [] : profile.setup.nudges.map((nudge) => [nudge.step, nudge.message]));

  const says = (step: SectionCopy): AnswerSays => {
    const needed = blocking.has(step.id);
    const state = states[step.id];
    const notSet = step.id === "hours" ? saved.business_hours.filter((day) => dayWords(day) === null).length : 0;
    const answer =
      step.id === "hours"
        ? { body: <WeekBars week={saved.business_hours} />, more: null }
        : savedAnswer(saved, step.id, languages);
    const empty = answer.body === null || notSet === DAYS.length;
    return {
      empty,
      saved: answer.body,
      more: answer.more,
      asks: blocking.get(step.id) ?? nudged.get(step.id) ?? splitHint(step.hint).lead,
      chip: needed ? { tone: "warn", words: "Needed" } : state === "skipped" ? { tone: "neutral", words: "Skipped" } : null,
      // The server counts the week as answered from its first day, and a topic gone through with
      // nothing in it as done: neither gets a tick here.
      done: (state === "done" || (step.id === "facts" && !empty)) && !empty && notSet === 0,
    };
  };
  const card = (id: SectionId, onLight = false) => {
    const step = sections.get(id);
    if (!step) return null;
    const said = says(step);
    return (
      <AnswerCard
        key={id}
        step={step}
        look={LOOKS[id]}
        edit={edit}
        canWrite={canWrite}
        readOnly={readOnly}
        problem={stepProblem(draft, id)}
        says={said}
        open={open.has(id)}
        onOpen={(on) => show(id, on)}
        onLight={onLight}
        render={(errorAt) => (
          <SectionEditor
            step={id}
            draft={draft}
            onChange={setDraft}
            disabled={!canWrite}
            readOnly={readOnly}
            errorAt={errorAt}
            wording={profile.wording}
            languages={languages}
          />
        )}
      />
    );
  };

  return (
    <>
      {reason && <RestrictionNote reason={reason} />}
      <LightBand light="garden" className="lg:grid-cols-[11fr_12fr]">
        <NameTile profile={profile} needed={blocking.size} href={href} onSteps={readOnly || profile.setup.complete ? null : onSteps} wide={open.has("hours")} />
        {card("hours", true)}
      </LightBand>
      {/* Dense, so a card opened across the page leaves no hole in the row it stood in. */}
      <div className="grid grid-flow-dense grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
        {CARDS.map((id) => card(id))}
        {children}
      </div>
    </>
  );
}

/** The business as its sign: its name, its legal name once the papers say it, and how much is answered. */
function NameTile({
  profile,
  needed,
  href,
  onSteps,
  wide,
}: {
  profile: BusinessProfile;
  /** How many topics the server says an agent cannot take calls without. */
  needed: number;
  href: (path: string) => string;
  onSteps: (() => void) | null;
  /** The hours stand open under it, so it takes the whole width. */
  wide: boolean;
}) {
  const { steps } = profile.setup;
  const done = steps.filter((step) => step.state === "done").length;
  return (
    <section
      id="answers-name"
      aria-label="Business name"
      className={`flex min-w-0 scroll-mt-24 flex-col rounded-[0.9375rem] bg-brand-strong px-5 py-4.5 text-white ${wide ? "lg:col-span-full" : ""}`}
    >
      <h2 className="flex items-center gap-2.5 text-body font-semibold">
        <Building2 aria-hidden className="size-4.5" />
        Business name
      </h2>
      <p className="mt-3 text-[1.625rem] leading-8 font-semibold tracking-[-0.015em] [overflow-wrap:anywhere] sm:text-[1.875rem] sm:leading-9">
        {profile.business_name}
      </p>
      <p className="mt-1 text-body text-white/85 [overflow-wrap:anywhere]">
        {profile.legal_name ? (
          `Legal name: ${profile.legal_name}, from your verification`
        ) : (
          <>
            No legal name yet. We take it from your papers.{" "}
            <Link
              href={href("/verify-business")}
              className="rounded-sm font-semibold text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch:inline-flex touch:min-h-11 touch:items-center"
            >
              Verify your business
            </Link>
          </>
        )}
      </p>
      <div className="mt-auto pt-6">
        <div aria-hidden className="flex gap-1">
          {steps.map((step) => (
            <span key={step.id} data-done={step.state === "done" || undefined} className={`h-2 flex-1 rounded-full ${step.state === "done" ? "bg-white" : "bg-white/25"}`} />
          ))}
        </div>
        <p className="mt-2.5 text-body font-semibold tabular-nums">
          {done} of {steps.length} answers given
        </p>
        <p className="text-meta text-white/85">
          {needed === 0
            ? "Your agents answer with these."
            : needed === 1
              ? "Your agents need the one marked Needed to take calls."
              : `Your agents need the ${needed} marked Needed to take calls.`}
        </p>
        {onSteps ? (
          <button
            type="button"
            onClick={onSteps}
            className="press mt-4 inline-flex min-h-9 items-center justify-center rounded-md bg-white px-4 text-body font-semibold text-brand-strong hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-strong max-sm:w-full touch:min-h-11"
          >
            Answer one at a time
          </button>
        ) : null}
      </div>
    </section>
  );
}
