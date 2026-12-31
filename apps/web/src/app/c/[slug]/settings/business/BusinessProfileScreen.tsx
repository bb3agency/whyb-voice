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
  type LucideIcon,
} from "lucide-react";

import { SectionEditor, stepProblem } from "@/components/businessProfile/SectionEditor";
import { ConfirmDialog } from "@/components/confirmDialog";
import { PageTop } from "@/components/console/pageTop";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl, type SegmentedOption } from "@/components/interior/segmented-control";
import { ProblemNotice, RestrictionNote, Skeleton, formatCountOf } from "@/components/ui";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import {
  FACTS_SECTION,
  STEPS_MODE,
  setupHref,
  stepStates,
  stepsFor,
  useBusinessProfile,
  useProfileEdit,
  wordingFacts,
  type BusinessProfile,
  type ProfileDraft,
  type SectionId,
} from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { UnsavedRegistry, type UnsavedRegistryValue } from "@/lib/useUnsavedGuard";

import { EVEN_ROWS, RowValue } from "@/components/console/rowValue";
import { say } from "@/lib/words/say";
import { FoldGroup, FoldSection, type FoldTone } from "../../campaigns/FoldSection";
import { SetupChecklist } from "../../SetupChecklist";
import { BusinessCopySection } from "./BusinessCopySection";
import { ProfileSection, type AnswerSays } from "./ProfileSection";
import { SetupWizard } from "./SetupWizard";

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
  // The same read both ways make, from the cache.
  const read = useBusinessProfile(session);
  const answers = read.data?.setup.steps;
  return (
    <PageStack>
      <PageTop
        // Over all the answers the same is said on the line above them.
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
            onValueChange={(mode) => {
              if (mode === (steps ? STEPS_MODE : "all")) return;
              if (drafts.current.size > 0) setPending(mode);
              else go(mode);
            }}
            fill
          />
        }
      />
      <UnsavedRegistry.Provider value={registry}>
        {steps ? <SetupWizard /> : <AllAnswers />}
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
            const to = pending;
            setPending(null);
            drafts.current.clear();
            go(to);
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
function AllAnswers() {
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
    <Profile profile={profile.data} href={href} canWrite={write.allowed} reason={write.reason}>
      <BusinessCopySection session={session} canWrite={write.allowed} />
    </Profile>
    </>
  );
}

function Profile({
  profile,
  href,
  canWrite,
  reason,
  children,
}: {
  profile: BusinessProfile;
  href: (path: string) => string;
  canWrite: boolean;
  reason: string | null;
  /** The last row, under the topics it points back up to. */
  children: ReactNode;
}) {
  // Each section saves its own topic, and this draft keeps whatever is being typed in the
  // others. A topic nobody has touched follows the newer profile: left at its old copy it
  // would read as unsaved, and its Save would put the old answer back.
  const edit = useProfileEdit(profile);
  const { draft, saved, setDraft } = edit;
  const languages = useAgentLanguageChoices(useClientRealm().session);
  const states: Partial<Record<SectionId, "done" | "skipped" | "todo">> = stepStates(profile);
  // "Needed" is not asked of somebody who cannot answer.
  const blocking = new Set<SectionId>(reason === null ? profile.blockers.map((blocker) => blocker.step) : []);
  const sections = [...stepsFor(profile.wording), FACTS_SECTION];

  const answers = profile.setup.steps;

  return (
    <>
      {reason && <RestrictionNote reason={reason} />}
      {profile.setup.complete && profile.blockers.length === 0 ? null : (
        <Panel>
          <SetupChecklist />
        </Panel>
      )}
      <div>
        {/* The line Open all stands on. */}
        <p className="mb-3 px-0.5 text-body font-semibold text-ink-muted sm:flex sm:h-9 sm:items-center touch:sm:h-12">
          {answers.filter((step) => step.state === "done").length} of {answers.length} answers given
        </p>
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          <FoldSection
            id="answers-name"
            title="Business name"
            tone="settings"
            icon={Building2}
            value={
              <RowValue chip={profile.legal_name ? null : "No legal name yet"} tone="neutral">
                {profile.business_name}
              </RowValue>
            }
          >
            <dl className="space-y-3">
              <div>
                <dt className="text-meta text-ink-muted">Business name</dt>
                <dd className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{profile.business_name}</dd>
              </div>
              <div>
                <dt className="text-meta text-ink-muted">Legal name</dt>
                <dd className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
                  {profile.legal_name ?? (
                    <Link
                      href={href("/verify-business")}
                      className="font-emphasis text-brand-strong hover:underline touch:inline-flex touch:min-h-11 touch:items-center"
                    >
                      Verify your business
                    </Link>
                  )}
                </dd>
                <dd className="text-meta text-ink-muted">
                  {profile.legal_name ? "From your verification." : "We take it from your papers."}
                </dd>
              </div>
            </dl>
          </FoldSection>
          {sections.map((step) => (
            <ProfileSection
              key={step.id}
              step={step}
              look={LOOKS[step.id]}
              edit={edit}
              canWrite={canWrite}
              problem={stepProblem(draft, step.id)}
              says={answerSays(saved, step.id, states[step.id], blocking.has(step.id), languages)}
              render={(errorAt) => (
                <SectionEditor
                  step={step.id}
                  draft={draft}
                  onChange={setDraft}
                  disabled={!canWrite}
                  readOnly={reason !== null}
                  errorAt={errorAt}
                  wording={profile.wording}
                  languages={languages}
                />
              )}
            />
          ))}
          {children}
        </FoldGroup>
      </div>
    </>
  );
}

const LOOKS: Record<SectionId, { tone: FoldTone; icon: LucideIcon }> = {
  hours: { tone: "task", icon: Clock },
  branches: { tone: "materials", icon: MapPin },
  services: { tone: "compliance", icon: Tag },
  faqs: { tone: "script", icon: MessageCircleQuestion },
  staff: { tone: "agent", icon: Users },
  booking: { tone: "test", icon: ListChecks },
  contacts: { tone: "people", icon: PhoneForwarded },
  languages: { tone: "settings", icon: Languages },
  facts: { tone: "details", icon: Info },
};

/** What is stored for one topic, for its folded row, and what is still to be done about it. */
function answerSays(
  saved: ProfileDraft,
  section: SectionId,
  state: "done" | "skipped" | "todo" | undefined,
  needed: boolean,
  languages: ReturnType<typeof useAgentLanguageChoices>,
): AnswerSays {
  const open = section === "hours" ? daysNotSet(saved) : 0;
  const empty = isEmpty(saved, section) || (section === "hours" && open === 7);
  return {
    value: (empty ? "" : answerWords(saved, section, languages)) || "None yet",
    chip: needed ? { tone: "warn", words: "Needed" } : state === "skipped" ? { tone: "neutral", words: "Skipped" } : null,
    // The server counts the week as answered from its first day, and a topic gone through with nothing
    // in it as done: neither gets a tick here.
    done: state === "done" && !empty && open === 0,
  };
}

function answerWords(saved: ProfileDraft, section: SectionId, languages: ReturnType<typeof useAgentLanguageChoices>): string {
  const named = (words: (string | null | undefined)[]) => words.map((word) => word?.trim()).filter(Boolean).join(", ");
  switch (section) {
    case "hours": {
      const open = daysNotSet(saved);
      return open === 0 ? "Every day set" : `${formatCountOf(open, "day")} not set`;
    }
    case "branches":
      return named(saved.branches.map((branch) => branch.label || branch.address)) || formatCountOf(saved.branches.length, "branch", "branches");
    case "services":
      return named(saved.services.map((service) => service.name));
    case "faqs":
      return formatCountOf(saved.faqs.length, "question");
    case "staff":
      return named(saved.staff.map((person) => person.name));
    case "booking":
      return saved.booking_rules.trim();
    case "contacts":
      return named(saved.escalation_contacts.map((contact) => contact.name));
    case "languages":
      return named(saved.languages.map((tag) => languages.find((choice) => choice.value === tag)?.label ?? tag));
    case "facts": {
      const given = saved.facts.filter((fact) => fact.value.trim() !== "").length;
      return given > 0 ? formatCountOf(given, "fact") : "";
    }
  }
}

/** A topic the owner went through and left with nothing in it. */
function isEmpty(profile: ProfileDraft, section: SectionId): boolean {
  switch (section) {
    case "branches":
    case "services":
    case "faqs":
    case "staff":
      return profile[section].length === 0;
    case "contacts":
      return profile.escalation_contacts.length === 0;
    case "booking":
      return profile.booking_rules.trim() === "";
    default:
      return false;
  }
}

/** Days with no answer: neither closed nor given its times. */
function daysNotSet(profile: ProfileDraft): number {
  return profile.business_hours.filter((row) => !row.closed && (row.opens === "" || row.closes === "")).length;
}
