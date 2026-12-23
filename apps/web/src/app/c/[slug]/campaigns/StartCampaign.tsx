"use client";

/**
 * START CAMPAIGN, in the page header on every tab and under the checks (redesign plan §3). A
 * campaign starts and stops any time: Start resumes a stopped (paused) one, and launches a
 * draft or a campaign stopped before Stop became a pause, through the same gate.
 *
 * Every press asks first (founder, 16 Nov 2026: "ask the user again, if he is sure"). The box
 * says who will be called; when something stands in the way it lists each thing instead,
 * holds the start, and outlines the sections that need fixing, opening the tab of the first.
 * A refusal from the server (its compliance gate runs again on every start, hard rule 5)
 * shows in the same box.
 *
 * What only we can clear (`isOurs`) is said on its own, never under "Fix these first".
 *
 * The button stays pressable while something is in the way, rather than disabled: the box it
 * opens is what lists every blocker and takes the owner to each. The line beside it says
 * what is left before anyone presses.
 */

import { PhoneOutgoing } from "lucide-react";
import { useEffect, useState } from "react";

import { type ActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION } from "@/components/console/section";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, formatCount } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useCostEstimate, type useCampaignProgress, type useLaunchCheck } from "@/lib/api/campaigns";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";

import { useAnswersOnly } from "../CallingOutNotice";
import { ANSWERS_ONLY_RULE, BLOCKER_COPY, blockerNote, isOurs } from "./blockerCopy";
import { useChecksLeft } from "./LaunchGate";
import {
  SCRIPT_SECTION,
  agentSectionId,
  complianceCardId,
  peopleSectionId,
  useOpenCampaignSection,
} from "./campaignSections";
import { estimateWords } from "./campaignSummary";
import { whenWords } from "./callingWindow";
import { reviewHoldsResume } from "./resumeHold";

/** The section a launch rule is fixed in. */
export function sectionFor(rule: string, campaignId: string): string {
  if (rule === "no_contacts" || rule === "all_contacts_dnc") return peopleSectionId(campaignId);
  if (rule.startsWith("agent_") || rule === "disclosure_missing") return agentSectionId(campaignId);
  if (rule.startsWith("script_") || rule === "truthful_answer_drift") return SCRIPT_SECTION;
  return complianceCardId(campaignId);
}

type Problem = { rule: string; text: string };

/** The gate's own state (still loading, failed, or not ready without a named rule). */
const GATE = "launch_check";

/** Split into what the owner can fix on this page and what they can only be told. */
const fixable = (problems: readonly Problem[]) => problems.filter((p) => !isOurs(p.rule) && p.rule !== GATE);
const told = (problems: readonly Problem[]) => problems.filter((p) => isOurs(p.rule) || p.rule === GATE);

/** On a narrow desktop the line stands over the buttons: beside them it pushed the last one down alone. */
const BESIDE_START = "sm:max-xl:basis-full sm:max-xl:justify-end sm:max-xl:text-right";

/**
 * The one line beside Start: the checks left (the same count as the Checks tab and the
 * card), else the first other thing in the way, each opening the section that fixes it.
 */
function LeftLine({
  problems,
  check,
  campaignId,
}: {
  problems: readonly Problem[];
  check: ReturnType<typeof useLaunchCheck>;
  campaignId: string;
}) {
  const openSection = useOpenCampaignSection();
  const checksLeft = useChecksLeft(check);
  // No check answered here would let this business call out, so none is asked for.
  const never = problems.find((p) => p.rule === ANSWERS_ONLY_RULE);
  if (never) return <p className={`${BESIDE_START} text-meta text-ink-muted`}>{never.text}</p>;
  // The box Start opens lists every problem, so the line counts the ones that are not checks too.
  const others = Math.max(0, problems.length - (checksLeft ?? 0));
  const left =
    checksLeft != null && checksLeft > 0
      ? {
          text: `${checksLeft === 1 ? "1 check" : `${formatCount(checksLeft)} checks`}${
            others > 0 ? ` and ${others === 1 ? "1 other thing" : `${formatCount(others)} other things`}` : ""
          } left. Open Checks`,
          section: complianceCardId(campaignId),
        }
      : problems[0]
        ? { text: problems[0].text, section: sectionFor(problems[0].rule, campaignId) }
        : null;
  if (!left) return null;
  return (
    <button
      type="button"
      className={`${TEXT_ACTION} ${BESIDE_START} text-meta`}
      onClick={() => openSection(left.section)}
    >
      {left.text}
    </button>
  );
}

export function StartCampaign({
  campaignId,
  status,
  check,
  progress,
  launch,
  resume,
  canWrite,
  refusal,
  showLeft = false,
  quiet = false,
}: {
  campaignId: string;
  status: string | null;
  check: ReturnType<typeof useLaunchCheck>;
  progress: ReturnType<typeof useCampaignProgress>;
  launch: ActionFeedback<void>;
  /** Resumes a stopped (paused) campaign. */
  resume: ActionFeedback<"pause" | "resume">;
  canWrite: boolean;
  refusal: string | undefined;
  /** Say beside the button what is left before it can start, as a link to it. */
  showLeft?: boolean;
  /** Not the page's main act: an archived campaign is restored first. */
  quiet?: boolean;
}) {
  const openSection = useOpenCampaignSection();
  const answersOnly = useAnswersOnly();
  const [asking, setAsking] = useState(false);
  const { session } = useClientRealm();
  const data = progress.data;
  const resuming = status === "paused";
  // A paused campaign, or one stopped before Stop became a pause, picks up where it stopped.
  const carryOn = resuming || status === "cancelled" || status === "completed";
  const action = resuming ? resume : launch;
  // Said again where it is pressed: on a phone the box that shows it is folded.
  const cost = estimateWords(useCostEstimate(session, campaignId, asking && !carryOn).data);

  // The server's own refusal, rule by rule, when the start was refused after all.
  const refused: Problem[] =
    action.error instanceof ApiProblem && action.error.fields?.length
      ? action.error.fields.map((f) => ({ rule: f.rule, text: blockerNote(f.rule, { promotionalOpen: null })?.text ?? f.message }))
      : [];
  useEffect(() => {
    const mine = fixable(refused);
    if (mine.length > 0 && !refused.some((p) => p.rule === ANSWERS_ONLY_RULE)) openSection(mine.map((p) => sectionFor(p.rule, campaignId)), "problem");
    // Once per refusal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action.error]);

  // Closes on success; a failure stays in the box, where it is read.
  useEffect(() => {
    if (asking && action.status === "success") setAsking(false);
  }, [asking, action.status]);

  if (status === "running") {
    const why = "It is calling now. Use Stop campaign to stop it.";
    return (
      <button type="button" className={PRIMARY_BUTTON} disabled title={why} aria-label={`Start campaign: ${why}`}>
        <PhoneOutgoing aria-hidden className="h-4 w-4" />
        Start campaign
      </button>
    );
  }

  // What stands in the way, before the press: the launch check, or an opt-out review still
  // owed (`reviewHoldsResume`, the rule the list row's Resume follows too). Anything else
  // that still stops a resume is the server's refusal, shown in this box.
  const problems: Problem[] = [];
  if (resuming) {
    if (reviewHoldsResume(data)) problems.push({ rule: "complaint_review", text: "Review the opt-outs first." });
  } else {
    for (const b of check.data?.blockers ?? []) {
      problems.push({ rule: b.rule, text: blockerNote(b.rule, { promotionalOpen: null })?.text ?? b.reason });
    }
    // `ready` is the gate's verdict, not an empty list: a check still loading, failed, or
    // not ready without naming why holds the start rather than offering a press it refuses.
    if (problems.length === 0 && check.data?.ready !== true) {
      problems.push({
        rule: "launch_check",
        text: check.data
          ? "It isn't ready to start yet."
          : check.error
            ? "The checks did not load. Close this and try again."
            : "Still checking the campaign.",
      });
    }
    if ((data?.total ?? 0) === 0 && !problems.some((p) => p.rule === "no_contacts"))
      problems.push({ rule: "no_contacts", text: "Add the people to call." });
  }
  // A paused campaign has no launch check to name it, and the server refuses its start too.
  if (answersOnly && !problems.some((p) => p.rule === ANSWERS_ONLY_RULE))
    problems.push({ rule: ANSWERS_ONLY_RULE, text: BLOCKER_COPY[ANSWERS_ONLY_RULE]?.text ?? "" });
  const inTheWay = refused.length > 0 ? refused : problems;
  // Where no outgoing call is allowed at all, nothing else on the list is worth doing first.
  const never = inTheWay.filter((p) => p.rule === ANSWERS_ONLY_RULE);
  const shown = never.length > 0 ? never : inTheWay;
  const toFix = fixable(shown);
  const waiting = data?.contacts.pending ?? 0;

  const open = () => {
    action.reset();
    setAsking(true);
    if (toFix.length > 0) openSection(toFix.map((p) => sectionFor(p.rule, campaignId)), "problem");
  };

  // What is left, in words beside the button, so no tab has to be opened to learn why it
  // would not start. Only once the check has answered: a guess would be wrong half the time.
  const showsLeft = showLeft && !resuming && check.data != null && !check.data.ready;

  return (
    <>
      {showsLeft && <LeftLine problems={problems} check={check} campaignId={campaignId} />}
      <button type="button" className={quiet ? SECONDARY_BUTTON : PRIMARY_BUTTON} title={refusal} disabled={!canWrite} onClick={open}>
        <PhoneOutgoing aria-hidden className="h-4 w-4" />
        Start campaign
      </button>
      {asking && (
        <ConfirmDialog
          title={shown.length > 0 ? "This campaign cannot start yet" : "Start this campaign?"}
          confirmLabel="Start campaign"
          tone="primary"
          pendingLabel="Starting"
          cancelLabel={shown.length > 0 ? "Close" : "Not now"}
          status={action.status}
          confirmDisabled={problems.length > 0 || check.isRefetching}
          error={refused.length > 0 ? null : action.error}
          onCancel={() => {
            action.reset();
            setAsking(false);
          }}
          onConfirm={() => (resuming ? resume.run("resume") : launch.run())}
        >
          {shown.length > 0 ? (
            <>
              {toFix.length > 0 && (
                <>
                  <span className="block">Fix these first. The sections are outlined in red on the page.</span>
                  <span className="mt-2 block">
                    {toFix.map((p) => (
                      <span key={p.rule + p.text} className="block text-danger">
                        • {p.text}
                      </span>
                    ))}
                  </span>
                </>
              )}
              {told(shown).map((p) => {
                const why = lookup(BLOCKER_COPY, p.rule)?.why;
                return (
                  <span key={p.rule + p.text} className="mt-2 block first:mt-0">
                    <span className="block text-ink">{p.text}</span>
                    {why && <span className="block text-ink-muted">{why}</span>}
                  </span>
                );
              })}
            </>
          ) : (
            <>
              <span className="block">
                {carryOn
                  ? "It carries on from where it stopped."
                  : data?.total === 1
                    ? "It calls the 1 person on the list."
                    : `It calls the ${formatCount(data?.total ?? 0)} people on the list.`}
              </span>
              {carryOn && (
                <span className="block">
                  {waiting === 1 ? "1 person is" : `${formatCount(waiting)} people are`} still to be called.
                </span>
              )}
              {data && <span className="block">Calls go out between {whenWords(data, " and ")}.</span>}
              {cost && !carryOn && <span className="block text-ink">{cost.replace(/\.?$/, ".")}</span>}
              <span className="block">You can stop it at any time.</span>
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
