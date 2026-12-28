"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { ArrowRight, Check, Download, ShieldAlert } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NOTICE_BAR, ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { handoffFor } from "@/lib/copilot/handoff";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem, type Session } from "@/lib/api/client";
import { useConfirmProposal, type CopilotConfirmOut } from "@/lib/api/copilot";
import { useDownloadPreparedExport } from "@/lib/api/exports";
import { lookup } from "@/lib/lookup";
import type { DraftFrame } from "@/lib/copilot/liveEvents";
import type { CopilotProposal } from "@/lib/copilot/types";

import { ChangeSetCard } from "./ChangeSetCard";
import { CONSEQUENTIAL, canRetry } from "./cardRules";
import { useArmed, useExpired } from "./cardTimers";
import { PlanCard } from "./PlanCard";
import { Steps, isLines } from "./stepLines";
import { AI_CEILING_CODE } from "@/lib/copilot/useCopilotConversation";

/**
 * The confirmation card: what the assistant is OFFERING to change, and the one click that
 * makes it happen.
 *
 * ## The card's job is to be unmistakably a suggestion
 *
 * The server's write tools cannot mutate anything — they read, describe and return a
 * signed proposal (`apps/api/copilot/write_tools.py`). Everything below exists so that the
 * screen tells the same story the code does: the heading is a suggestion, the pair is
 * "this is what it is now → this is what it would become", the summary's last sentence is
 * the server's own "Nothing changes until you confirm", and no success state is drawn
 * until a 200 has actually come back. A card that read as a completed action would make
 * the whole human-in-the-loop design a lie told by the last layer.
 *
 * ## Every sentence a person reads here is the SERVER'S
 *
 * `title`, `summary`, `current`, `proposed` and — afterwards — `detail` are composed
 * server-side from what the tool read, and are rendered verbatim. The browser adds only
 * chrome: "Suggestion", "Now", "Confirm", "Dismiss". Re-deriving the sentence from `tool`
 * and `object_id` would be a second account of the change, drifting from the one the
 * signature actually binds, and it would be the one the person approved.
 *
 * ## Which refusals leave the button clickable — the rule, and why it is exact
 *
 * The server BURNS the proposal's `jti` immediately before executing, so almost every
 * refusal leaves the token spent whether or not anything changed. Clicking again would
 * then produce "this suggestion has already been confirmed" — a refusal about our own
 * retry. So Confirm comes back only for the two failures that provably did NOT burn it:
 *
 *  * `copilot_confirm_unavailable` — the replay guard itself was unreachable, and it fails
 *    CLOSED, so nothing ran; and
 *  * a failure that never became an `ApiProblem` at all — a dropped connection, which may
 *    have landed or may not have. Retrying is safe precisely BECAUSE of the burn: if the
 *    first attempt landed, the second is refused rather than doubled.
 *
 * Everything else — a forged, expired, replayed or foreign token, a permission refusal, a
 * campaign that is no longer running — is a decision that is over. The card keeps the
 * refusal on screen and offers only Dismiss. A refusal is never swallowed and the card is
 * never silently removed: the person asked for something and is owed the answer.
 *
 * ## Focus
 *
 * The card does NOT steal focus when it appears — the panel is deliberately not a focus
 * trap (`CopilotPanel`'s header says why) and a person may be mid-sentence in the ask box.
 * It announces itself instead, through the `aria-live` region it is rendered in. Focus IS
 * moved once, and only with cause: when Confirm resolves, the button the person was
 * standing on is replaced by the outcome, and focus would otherwise fall to `<body>`.
 */
type ProposalCardProps = {
  session: Session;
  proposal: CopilotProposal;
  /**
   * WHETHER THIS CARD MAY BE CONFIRMED. Both realms pass true since D-694 — each has its
   * own confirm door (`realm` picks it). False keeps the card read-only: it still shows
   * everything the proposal holds, and only the decision is withheld.
   */
  confirmable: boolean;
  /** Which confirm door this card posts to (D-694): the admin realm has its own. */
  realm?: "client" | "admin";
  onDismiss: () => void;
  /** Called once Confirm has an outcome, so the panel stops holding the spent offer. */
  onDecided?: () => void;
  /** Called when Confirm is refused at the AI allowance ceiling. */
  onCeiling?: () => void;
  /** A plan's "Change" (D-893): put the request back in the ask box. */
  onChange?: () => void;
  /** The confirmed change queued a script draft: the panel follows it under this card. */
  onDraft?: (draft: DraftFrame) => void;
};

/**
 * A proposal over a SET is a plan (D-893): the plan card reads who, why, when, the
 * estimate and who is left out from the plan itself, and its Approve sends this token.
 */
export function ProposalCard(props: ProposalCardProps) {
  const { proposal } = props;
  if (proposal.plan_id && props.realm !== "admin" && props.confirmable) {
    return (
      <PlanCard
        session={props.session}
        planId={proposal.plan_id}
        decision={{
          kind: "proposal",
          token: proposal.token,
          confirmAction: proposal.confirm_action ?? null,
        }}
        onChange={props.onChange}
        onDismiss={props.onDismiss}
        onDecided={props.onDecided}
      />
    );
  }
  if (proposal.more !== undefined && proposal.more.length > 0 && props.realm !== "admin" && props.confirmable) {
    return (
      <ChangeSetCard
        session={props.session}
        changes={[proposal, ...proposal.more]}
        onDismiss={props.onDismiss}
        onDecided={props.onDecided}
        onDraft={props.onDraft}
      />
    );
  }
  return <SingleProposalCard {...props} />;
}

function SingleProposalCard({
  session,
  proposal,
  confirmable,
  realm = "client",
  onDismiss,
  onCeiling,
  onDecided,
  onDraft,
}: ProposalCardProps) {
  const confirm = useConfirmProposal(session, realm, proposal.confirm_action ?? null);
  // The refusal is the server's own sentence, kept on the card; the outcome replaces it.
  const confirmFeedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const card = useRef<HTMLDivElement>(null);
  const expired = useExpired(proposal.expires_at);

  // The allowance ran out between the card and the click: the panel opens its wallet
  // notice, the ONE place AI help is bought (D-821; `call_summarise_again` spends at confirm).
  const ceiling = confirm.error instanceof ApiProblem && confirm.error.code === AI_CEILING_CODE;
  useEffect(() => {
    if (ceiling) onCeiling?.();
  }, [ceiling, onCeiling]);

  const outcome = confirm.data;
  // Whether the card is still offering a decision. Once it has an outcome it is a record
  // of what happened, and the two must never be on screen together.
  const decided = outcome !== undefined;

  useEffect(() => {
    if (!decided) return;
    card.current?.focus();
    onDecided?.();
  }, [decided, onDecided]);

  // A script draft the change queued is written after this answer; the panel opens its live
  // view under the card (the panel keeps drafts by proposal id, so a second call is a no-op).
  const draft = outcome?.draft ?? null;
  useEffect(() => {
    if (draft !== null) onDraft?.(draft);
  }, [draft, onDraft]);

  const consequential = lookup(CONSEQUENTIAL, proposal.tool) ?? false;

  /*
   * THE CONFIRMATION DOOR, AND WHY IT OPENS LATE.
   *
   * This card is inserted into a region that scrolls to follow a streaming answer, at the
   * moment the `proposal` frame arrives — which is a moment the person did not choose and
   * cannot predict. So a Confirm button can appear directly under a cursor that is already
   * moving, or under a finger already on its way down, and the click that was meant for
   * whatever was there a frame earlier lands on a change to a live campaign or the
   * do-not-call list instead. That is the classic clickjacking-by-accident shape, and the
   * standard answer to it is the same one browsers use for their own consequential
   * prompts: ignore input for long enough that it has to be deliberate.
   *
   * EVERY CARD, not only the rose ones: whatever is offered here waits for a person because
   * it calls someone, costs money or cannot be taken back (the server runs the rest at once
   * with an Undo), and starting a campaign wears the ordinary button.
   *
   * DISMISS IS NOT GATED, and deliberately: the harm here is confirming by accident, and
   * a delay on the way OUT would leave somebody holding a card they had already decided
   * against.
   */
  const armed = useArmed();

  const retryable = confirm.isError && canRetry(confirm.error);
  // The button says what it does. A title too long for a button, or one that names a setting
  // ("Call recording: off") rather than an action, stays above a plain Confirm.
  const named = proposal.title.length <= NAMED_BUTTON_MAX && !proposal.title.includes(":");

  return (
    <div
      ref={card}
      tabIndex={-1}
      role="group"
      aria-label={decided ? `What ${ASSISTANT_NAME} changed` : `Suggestion: ${proposal.title}`}
      data-pip={decided ? undefined : "decide"}
      className={`border-l-2 ${NOTICE_BAR.neutral} py-1 pl-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
    >
      {decided ? (
        <Outcome outcome={outcome} session={session} realm={realm} />
      ) : (
        <>
          <p data-pip="decide-label" className="flex items-center gap-1.5 text-meta font-semibold text-ink-muted">
            {consequential && <ShieldAlert aria-hidden className="h-3.5 w-3.5" />}
            {/* Named before the change is described, because a person who reads the
                description first has already started deciding. "Suggestion" and the
                summary's own closing sentence say the same thing twice, deliberately. */}
            {outcomeUnknown(confirm.error) ? "Suggestion. It may have gone through." : "Suggestion. Nothing has happened yet."}
          </p>
          <p className="mt-1 text-body font-semibold text-ink">{proposal.title}</p>
          <p className="mt-0.5 text-meta text-ink-muted">{proposal.summary}</p>

          {/* The pair, as two labelled values rather than a sentence: this is the half of
              the decision a person cannot make without, and the server sends it as two
              fields precisely so the browser never has to parse English to show it. */}
          {isLines(proposal.proposed) ? (
            <Steps current={proposal.current} proposed={proposal.proposed} />
          ) : (
            <p className="mt-2 text-meta text-ink-muted">
              {proposal.current !== null ? (
                <>
                  Now <span className="font-semibold text-ink">{proposal.current}</span>, then{" "}
                </>
              ) : (
                "Becomes "
              )}
              <span className="font-semibold text-ink">{proposal.proposed}</span>
            </p>
          )}

          {/* WHAT IT COSTS AND WHETHER IT COMES BACK (D-500). An approve/deny prompt with a
              verb on it gets a worse decision than one that states the consequence, and
              these are the two facts a person most needs in front of the two actions this
              field was added for — publishing an agent, launching a campaign.

              `cost` is skipped when null rather than rendered as "no cost": a line saying
              "Cost: none" makes a free action look like a priced one that happens to be
              zero. `reversal` is ALWAYS shown, including on the safe actions, because the
              panel offers an Undo for field fills and a person who has learned that this
              assistant's changes come back must be told, every time, when they do not. */}
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-1.5 gap-y-1 text-meta">
            {proposal.cost !== null && (
              <div className="contents">
                <dt className="text-ink-faint">Cost</dt>
                <dd className="text-ink-muted">{proposal.cost}</dd>
              </div>
            )}
            <div className="contents">
              <dt className="text-ink-faint">Undo</dt>
              <dd className="text-ink-muted">{proposal.reversal}</dd>
            </div>
          </dl>

          {!confirmable ? (
            /* WHAT IT WOULD DO, AND THAT IT CANNOT BE DONE FROM HERE. Deliberately not a
               DISABLED Confirm button: a greyed control says "you may not", which is a
               statement about this operator's permissions, and the truth is that the route
               does not exist for anybody in this realm yet. Dismiss stays, because clearing
               a card off the panel is still something a person may want. */
            <div className="mt-2 space-y-2">
              <p className="text-meta text-ink-muted">
                Confirming isn&apos;t available in the operator console yet, so nothing here
                can be applied. Open the account&apos;s own console to make this change.
              </p>
              <button
                type="button"
                onClick={onDismiss}
                aria-label={`Dismiss: ${proposal.title}`}
                className={SECONDARY_BUTTON}
              >
                Dismiss
              </button>
            </div>
          ) : expired ? (
            <p className="mt-2 text-meta text-ink-muted">
              This suggestion has expired and nothing was changed. Ask {ASSISTANT_NAME} again.
            </p>
          ) : (
            (!confirm.isError || retryable) && (
              <div className="mt-2 flex flex-wrap gap-2 max-sm:*:flex-auto">
                <ActionButton
                  // The kit keeps "Try again" off a press that may have landed, since it could be done
                  // twice. This one cannot: the server takes a proposal once (see the header).
                  status={retryable ? "error" : confirmFeedback.status}
                  variant={consequential ? "danger" : "primary"}
                  disabled={!armed}
                  onClick={() => confirmFeedback.run(proposal.token)}
                  // A name only where the visible words do not already say WHICH change this
                  // is; it starts with those words (WCAG 2.5.3, Label in Name).
                  aria-label={
                    retryable ? `Try again: ${proposal.title}` : named ? undefined : `Confirm: ${proposal.title}`
                  }
                  pendingLabel="Confirming…"
                  successLabel="Confirmed"
                >
                  {named ? proposal.title : "Confirm"}
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  // Never shown (this button stays idle), but the kit keeps every face in the
                  // DOM, and a stray "Done" beside an unconfirmed proposal would read as one.
                  successLabel="Dismissed"
                  disabled={confirm.isPending}
                  onClick={onDismiss}
                  aria-label={`Dismiss: ${proposal.title}`}
                >
                  Dismiss
                </ActionButton>
              </div>
            )
          )}

          {confirm.isError && (
            <div className="mt-2 space-y-2">
              {/* The server's own refusal, in its own words — `ProblemNotice` renders the
                  `detail` and the `remediation`, which is where the sentence a person can
                  act on lives. Never summarised and never replaced by "that failed". */}
              <ProblemNotice error={confirm.error} />
              {!retryable && (
                <button type="button" onClick={onDismiss} className={SECONDARY_BUTTON}>
                  Dismiss
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * What the confirmed change did — the only place this component says something HAPPENED.
 *
 * `detail` is the server's sentence and it distinguishes the two outcomes a 200 can carry:
 * the change was made, or the world was already in that state and nothing was written.
 * Both are real answers (D-65), and flattening them into one "Done" would tell somebody
 * watching calls go out that they had stopped a campaign that was never running.
 */
function Outcome({
  outcome,
  session,
  realm,
}: {
  outcome: CopilotConfirmOut;
  session: Session;
  realm: "client" | "admin";
}) {
  // A result that lands elsewhere (fixes under What it knows) gets the way there. The card
  // offers no "Close": it is a record in the conversation, and a button that only removed
  // it told the person nothing about what to do next.
  const handoff =
    realm === "client" && outcome.applied ? handoffFor(outcome.tool, session.orgSlug, outcome.object_id) : null;
  const download = outcome.download_ticket ?? null;
  // A QUEUED request is started, not done: a job writes the result later and can fail (A-06).
  return (
    <>
      <p className="flex items-center gap-1.5 text-meta font-semibold text-ink-muted">
        <Check aria-hidden className="h-3.5 w-3.5" />
        {outcome.queued ? "Started" : outcome.applied ? "Done" : "Nothing to change"}
      </p>
      <p className="mt-1 whitespace-pre-line break-words text-meta text-ink [overflow-wrap:anywhere]">{outcome.detail}</p>
      {(handoff || download) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {download && (
            <PreparedDownload
              session={session}
              ticket={download}
              basename={outcome.tool === "calls_export" ? "calls" : "leads"}
            />
          )}
          {handoff && (
            <Link href={handoff.path} className={SECONDARY_BUTTON_SM}>
              {handoff.label}
              <ArrowRight aria-hidden className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}
    </>
  );
}

/**
 * THE FILE AN EXPORT PREPARED (D-893 L2). The ticket opens it once, so after a download
 * the button stays "Downloaded"; a refusal (the ten minutes passed) is said in the
 * server's words with the way back, and the button is not offered again.
 */
function PreparedDownload({
  session,
  ticket,
  basename,
}: {
  session: Session;
  ticket: string;
  basename: "leads" | "calls";
}) {
  const download = useDownloadPreparedExport(session);
  const feedback = useActionFeedback(download, { errorDisplay: "inline" });
  if (download.error) return <ProblemNotice error={download.error} />;
  return (
    <ActionButton
      type="button"
      variant="secondary-sm"
      status={download.isSuccess ? "success" : feedback.status}
      disabled={download.isSuccess}
      pendingLabel="Preparing…"
      successLabel="Downloaded"
      onClick={() => feedback.run({ ticket, basename })}
    >
      <Download aria-hidden className="h-3.5 w-3.5" />
      Download the file
    </ActionButton>
  );
}

/** The longest title that fits its button on one line in the side panel. */
const NAMED_BUTTON_MAX = 32;
