"use client";

import { Check, CheckCircle2, Clock, MapPin, UserX, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { ActionButton, type ActionFeedback } from "@/components/arc/feedback";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ScriptFixActions } from "@/components/scriptChecks/ScriptNeedsFix";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
} from "@/components/ui";
import { useCallingNumbers, type CallingNumberDeclaration } from "@/lib/api/autodialerNotice";
import { type CampaignProgress, type NotColdCalling, type useCampaignProgress, type useLaunchCheck } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import { usePeRegistration } from "@/lib/api/dltRegistration";

import { FoldSection } from "./FoldSection";
import { MESSAGE_SECTION, complianceCardId, useOpenCampaignSection } from "./campaignSections";
import { LaunchConfirm } from "./LaunchConfirm";
import { NotColdCallingRecord, useNotColdCallingTick } from "./NotColdCalling";
import { Why } from "@/components/why";
import { formatDayShort } from "@/lib/istTime";
import type { Place } from "@/lib/places";
import { AskForLicenceCheck } from "../CallingOutNotice";
import {
  ANSWERS_ONLY_RULE,
  blockerNote,
  isUnconfirmed,
  OWNER_BADGE,
  readyToTick,
  blockerDestination,
  blockerInPage,
  rewritePrompt,
} from "./blockerCopy";

/** The compliance card's name, in the owner's words (redesign plan §6). */
export const CHECKS_TITLE = "Before it can call";

const REQUIRED_BY_LAW = "Required by law before any call goes out.";

type Blocker = NonNullable<ReturnType<typeof useLaunchCheck>["data"]>["blockers"][number];

/**
 * Which blockers the compliance card lists, and the one count of checks left that the card
 * header, the Checks tab and the Start hint all show (defect C12-b: two counts disagreed).
 *
 * Three blockers are not rows: that it is not cold calling is ticked in the start window
 * (founder, 30 Dec 2026), adding people is the People tab's job, and putting the agent live is
 * the agent's own (15 Nov 2026). A rule we chase ourselves is a wait,
 * not a check for the owner, so it is listed but not counted.
 */
export function checksOf(
  blockers: readonly Blocker[],
  promotionalOpen: boolean | null,
): { listed: Blocker[]; todo: number } {
  const listed = blockers.filter(
    (b) => b.rule !== "no_contacts" && b.rule !== "agent_not_live" && !isUnconfirmed(b.rule),
  );
  const todo = listed.filter((b) => blockerNote(b.rule, { promotionalOpen })?.owner !== "whyb").length;
  return { listed, todo };
}

/** The checks still to answer on a campaign not yet launched, or `null` while unknown. */
export function useChecksLeft(check: ReturnType<typeof useLaunchCheck>): number | null {
  const { session } = useClientRealm();
  const registration = usePeRegistration(session).data;
  const promotionalOpen = registration ? registration.whyb_tm_active === true : null;
  if (!check.data) return null;
  return readyToTick(check.data) ? 0 : checksOf(check.data.blockers, promotionalOpen).todo;
}

/**
 * BEFORE YOU LAUNCH: the compliance gate as a checklist, and the launch it guards.
 *
 * **The launch button is disabled with its reasons on screen, not after a click**:
 * `/launch-check` returns named blockers so they can be listed as a to-do, each in
 * `BLOCKER_COPY`'s one line (the server's own `reason` for a rule this build does not know)
 * with the button that fixes it: a link to another screen, or a control on this page (add
 * people). There is no bypass to show, because
 * `POST /launch` re-runs the identical gate (hard rule 5).
 */
export function LaunchGate({
  slug,
  campaignId,
  status,
  check,
  progress,
  launch,
  canWrite,
  writeReason,
  refusal,
  onAddPeople,
}: {
  slug: string;
  campaignId: string;
  status: string | null;
  check: ReturnType<typeof useLaunchCheck>;
  progress: ReturnType<typeof useCampaignProgress>;
  launch: ActionFeedback<void>;
  canWrite: boolean;
  /** The refusal sentence itself, or `null` while `/v1/me` has not answered. */
  writeReason: string | null;
  /** The same sentence as a control attribute, so a dead button explains itself. */
  refusal: string | undefined;
  /** Opens the add-people panel on this page. */
  onAddPeople: () => void;
}) {
  const { href, session } = useClientRealm();
  const from = useFromHere();
  const openSection = useOpenCampaignSection();
  const tick = useNotColdCallingTick(session, campaignId, progress.data);
  const declaration = useCallingNumbers(session);
  // Unknown (null) until the registration read lands: the rule's own copy stands meanwhile.
  const registration = usePeRegistration(session).data;
  const promotionalOpen = registration ? registration.whyb_tm_active === true : null;

  // A scheduled campaign has not launched either; the same gate runs when it fires.
  // Started: the same section, showing what was answered before it went out.
  if (status !== "draft" && status !== "scheduled") {
    return <ComplianceRecord campaignId={campaignId} progress={progress.data} />;
  }

  const blockers = check.data?.blockers ?? [];
  const ready = check.data !== undefined && readyToTick(check.data);
  const { listed, todo } = checksOf(blockers, promotionalOpen);
  const at = (path: string) => from(href(`/c/${slug}${path}`));

  const noPeople = blockers.some((b) => b.rule === "no_contacts");
  const agentNotLive = blockers.some((b) => b.rule === "agent_not_live");
  const items: ChecklistItem[] = listed.map((blocker) => {
    const note = blockerNote(blocker.rule, { promotionalOpen });
    const why = note?.why ?? (note?.whyFromServer ? blocker.reason : undefined);
    const inPage = blockerInPage(blocker.rule);
    const action =
      inPage === "add-people" ? (
        <button type="button" className={SECONDARY_BUTTON_SM} disabled={!canWrite} title={refusal} onClick={onAddPeople}>
          Add people
        </button>
      ) : inPage === "message" ? (
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => openSection(MESSAGE_SECTION)}>
          Open the message
        </button>
      ) : inPage === "fix-script" ? (
        <ScriptFixActions holder={{ kind: "campaign", id: campaignId }} canWrite={canWrite} refusal={refusal} />
      ) : inPage === "rewrite" ? (
        <AskAssistant
          label={`Ask ${ASSISTANT_NAME} to rewrite it`}
          prompt={rewritePrompt(progress.data?.agent_name ?? "this campaign's agent")}
        />
      ) : blocker.rule === ANSWERS_ONLY_RULE ? (
        <AskForLicenceCheck />
      ) : undefined;
    const link = blockerDestination(blocker.rule, at, campaignId, progress.data?.agent_id);
    const detail =
      note?.owner === "whyb" || why ? (
        <>
          {note?.owner === "whyb" ? <span className="mr-3">{OWNER_BADGE[note.owner]}</span> : null}
          {why ? <Why inline>{why}</Why> : null}
        </>
      ) : undefined;
    return {
      id: blocker.rule,
      label: note?.text ?? blocker.reason,
      // A rule we chase is a wait, not a task; the line under it says whose desk it is on.
      state: note?.owner === "whyb" ? "waiting" : "todo",
      detail,
      link,
      action,
    };
  });

  return (
    // The compliance checks (founder, 15 Nov 2026): foldable, open by default. Launch stays
    // disabled here until every check is answered, and the server's compliance gate refuses
    // a launch that skips one (hard rule 5), whatever this shows.
    <FoldSection
      id={complianceCardId(campaignId)}
      title={CHECKS_TITLE}
      tone="compliance"
      aside={
        !ready && todo > 0 ? `${todo} to answer` : undefined
      }
      value={ready ? "All checks done" : undefined}
      done={ready}
      defaultOpen
    >
        <div>
        <div className="min-w-0">
        <p className="text-meta text-ink-muted">{REQUIRED_BY_LAW}</p>
        {/* No answer below lets a business call out that may only answer calls. */}
        {!ready && !blockers.some((b) => b.rule === ANSWERS_ONLY_RULE) && (
          <p className="text-meta text-ink-muted">It cannot start until each one is answered.</p>
        )}
        <DeclarationDue declaration={declaration.data} href={`${at("/verify-business")}#calling-numbers`} />
        <div className="mt-3">
          {check.data && <ReadAgainFailed className="mb-4" what="The checks did not load again." read={check} />}
          {check.isLoading ? (
            <Skeleton rows={3} />
          ) : !check.data ? (
            <ProblemNotice
              what="The checks did not load."
              error={check.error ?? new Error("The launch check did not load.")}
              onRetry={() => check.refetch()}
            />
          ) : ready ? (
            <div className="space-y-5">
              <p className="flex items-center gap-2 text-body font-emphasis text-ink">
                <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-brand-strong" />
                Everything checks out.
              </p>
              {tick.box}
              <LaunchConfirm
                contacts={progress.data?.total}
                canWrite={canWrite}
                writeReason={refusal}
                status={tick.pending ? "pending" : launch.status}
                onLaunch={() => tick.then(() => launch.run())}
                waiting={check.isRefetching && launch.status !== "pending" ? "Checking your campaign again" : null}
              />
              {/* The launch's feedback is inline, so a refusal of this button is said here. */}
              {launch.error != null && <ProblemNotice error={launch.error} />}
              {!canWrite && writeReason && <p className="text-meta text-ink-muted">{writeReason}</p>}
            </div>
          ) : (
            <div className="space-y-4">
              {/* The card's header carries the one count (`todo`), so the list adds none. */}
              {items.length > 0 && <Checklist label="Checks to answer" items={items} emphasizeNext counted={false} />}
              {items.length === 0 && !noPeople && !agentNotLive && (
                // Not ready with nothing itemised: say the true thing, that their side is done.
                <p className="text-body text-ink-muted">Everything on your side is ready.</p>
              )}
              {/* Not a check to answer, but with nothing else listed the card would be empty
                  under "It cannot start until each one is answered". */}
              {items.length === 0 && agentNotLive && (
                <p className="text-body text-ink">
                  {blockerNote("agent_not_live", { promotionalOpen })?.text}{" "}
                  <Link className={`${TEXT_ACTION} mx-0`} href={at("/agents")}>Open Agents</Link>
                </p>
              )}
            </div>
          )}
        </div>
        </div>
        </div>
    </FoldSection>
  );
}

/**
 * A started campaign's checks: that it was confirmed as no cold calling, by whom and when. Asked
 * again here only where it holds back a campaign that has no Start to press: one still running.
 */
function ComplianceRecord({
  campaignId,
  progress,
}: {
  campaignId: string;
  progress: CampaignProgress | undefined;
}) {
  const { session } = useClientRealm();
  const write = useWriteAccess(session, "leads:dispatch", "confirm this");
  const tick = useNotColdCallingTick(session, campaignId, progress);
  const held = progress?.status === "running" && progress.not_calling.some((b) => isUnconfirmed(b.rule));
  const confirmed = progress?.not_cold_calling;
  // What was answered holds only while nothing holds the campaign back and the answer still stands:
  // a list people were added to is asked about again.
  const standing = confirmed !== undefined && !confirmed.needed && progress?.not_calling.length === 0;
  const done = standing ? "All checks done" : "Checked before it started";
  return (
    <FoldSection
      id={complianceCardId(campaignId)}
      title={CHECKS_TITLE}
      tone="compliance"
      aside={held ? "1 to answer" : undefined}
      value={held || !progress ? undefined : done}
      done={standing}
    >
      {!progress ? (
        <Skeleton rows={3} />
      ) : held ? (
        <>
          <p className="text-meta text-ink-muted">{REQUIRED_BY_LAW}</p>
          <div className="mt-3">
            {tick.box}
            <RestrictionNote reason={write.reason} />
            <div className="mt-4">
              <ActionButton
                variant="secondary"
                status={tick.status}
                pendingLabel="Saving"
                disabled={!write.allowed}
                title={write.reason ?? undefined}
                onClick={() => tick.then(() => undefined)}
              >
                Confirm
              </ActionButton>
            </div>
          </div>
        </>
      ) : (
        <ChecksDone title={done} confirmed={confirmed} again={progress.status === "paused" && confirmed?.needed === true} />
      )}
    </FoldSection>
  );
}

/** What the dial gate asks again of every person at the moment of calling (`check_dispatch`). */
const EVERY_CALL: readonly { icon: LucideIcon; place: Place; words: string }[] = [
  { icon: Clock, place: "green", words: "Inside calling hours" },
  { icon: UserX, place: "festival", words: "Not on your do-not-call list" },
  { icon: MapPin, place: "sea", words: "An Indian number" },
];

/** Nothing left to answer: what was confirmed, and what every call is still checked for. */
function ChecksDone({
  title,
  confirmed,
  again,
}: {
  title: string;
  confirmed: NotColdCalling | undefined;
  /** Starting it again asks for the tick once more. */
  again: boolean;
}) {
  return (
    <div className="space-y-5">
      <LightBand light="garden">
        <LightTile className="gap-4 sm:flex-row! sm:items-center sm:py-5!">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <span aria-hidden className="m-1.5 grid size-13 shrink-0 place-items-center rounded-full bg-brand text-on-action ring-6 ring-success-soft">
              <Check className="size-7" />
            </span>
            <div className="min-w-0">
              <p className="text-title text-ink">{title}</p>
              <p className="text-body text-ink-muted">{again ? "You are asked once more when you resume it." : REQUIRED_BY_LAW}</p>
            </div>
          </div>
          {confirmed?.confirmed_at ? <NotColdCallingRecord confirmed={confirmed} /> : null}
        </LightTile>
      </LightBand>
      <div>
        <h3 className="mb-3 text-heading text-ink">Checked again before every call</h3>
        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {EVERY_CALL.map(({ icon: Icon, place, words }) => (
            <li key={words} data-place={place} className="flex min-w-0 items-center gap-2.5 rounded-[0.9375rem] bg-(--place-tint) px-3.5 py-3">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
                <Icon className="size-4.5" />
              </span>
              <span className="min-w-0 text-body font-semibold text-ink">{words}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Before the calling-number rule is in force (D-941) the gate refuses nothing for it, so a
 * launch goes through; this says calls will stop on that date unless the numbers are
 * confirmed. From the date the gate's own blocker, with its link, takes over and this hides.
 */
function DeclarationDue({
  declaration,
  href,
}: {
  declaration: CallingNumberDeclaration | undefined;
  href: string;
}) {
  if (!declaration?.applies || !declaration.blocker || declaration.enforced) return null;
  if (declaration.blocker.rule === "a2p_declaration_not_yet_effective") return null;
  return (
    <NoticeBox
      tone="warn"
      title={`Confirm your calling numbers before ${formatDayShort(declaration.enforced_from)}`}
      className="mb-4"
      action={
        <Link href={href} className={SECONDARY_BUTTON_SM}>
          Confirm numbers
        </Link>
      }
    >
      From that day, calls from numbers you have not confirmed are refused.
    </NoticeBox>
  );
}
