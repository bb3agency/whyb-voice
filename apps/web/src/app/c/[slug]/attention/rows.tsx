"use client";

import Link from "next/link";
import { memo } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";

import { ROW_LINK, useCallAgain } from "@/components/calls/callAgain";
import { ActionRow, RowActionFace } from "@/components/console/actionRow";
import { StatusPill } from "@/components/console/statusPill";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SECONDARY_BUTTON_SM, formatIST, type NoticeTone } from "@/components/ui";
import type { AttentionItem, AttentionKind } from "@/lib/api/attention";
import { useReadSaveNumberCharge } from "@/lib/api/callerMessages";
import { useActAccess } from "@/lib/api/hooks";
import { useStageLabel } from "@/lib/api/leadStages";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import type { OwnWords } from "@/lib/ownWords";
import { plainWords } from "@/lib/plainWords";
import { say, sayGiven } from "@/lib/words/say";

/**
 * Per-kind label, colour, action and urgency. Plain words, not system nouns ("Call blocked",
 * not `lead_blocked`). `Record<AttentionKind, …>` over the GENERATED union, so a new kind
 * on the server is a type error here rather than an unlabelled row nobody notices.
 *
 * `action` names what the row's link lets the owner do on the page the server points it
 * at (`crm/attention.py` sets each kind's `href`). `rank` orders the list: calls nobody
 * answers come first, things that already happened safely (a number we did not ring) last.
 */
export const KIND_COPY: Record<AttentionKind, { label: string; tone: NoticeTone; action: string; rank: number }> = {
  inbound_stopped: { get label() { return say("Calls not being answered"); }, tone: "stop", get action() { return say("Add credit"); }, rank: 0 },
  credit_low: { get label() { return say("Credit low"); }, tone: "warn", get action() { return say("Add credit"); }, rank: 1 },
  action_broken: { get label() { return say("Not working on calls"); }, tone: "stop", get action() { return say("Reconnect"); }, rank: 2 },
  // The `hot` stage is the platform's key; owners read the business's own name for it
  // (`kindLabel`) and, in the title, its own outcome (`crm/attention.goal_title`).
  lead_hot: { get label() { return say("Goal reached"); }, tone: "ok", get action() { return say("Open their page"); }, rank: 3 },
  // L3-03: a call that ended asking the business to act, not yet marked handled.
  call_needs_you: { get label() { return say("Needs you"); }, tone: "warn", get action() { return say("Open the call"); }, rank: 3 },
  // D-1332: they want another time, or did not pick up the reminder. Named by the business's own
  // word for a booking (`kindLabel`), so it is told apart from a call.
  booking_needs_you: { get label() { return say("Needs you"); }, tone: "warn", get action() { return say("See it"); }, rank: 2 },
  // D-1370: somebody cancelled on a call, and the time can still be given away.
  booking_cancelled: { get label() { return say("Cancelled"); }, tone: "warn", get action() { return say("See it"); }, rank: 3 },
  // D-1427: few free times left in a sheet agents book into. The row's button opens the sheet.
  few_times: { get label() { return say("Running low"); }, tone: "warn", get action() { return say("Open the sheet"); }, rank: 2 },
  // D-1149: a campaign call we cut short. The row has its own buttons (`CutShortRow`).
  call_cut_short: { get label() { return say("Cut short by us"); }, tone: "warn", get action() { return say("Call again"); }, rank: 3 },
  call_failed: { get label() { return say("Call failed"); }, tone: "stop", get action() { return say("Open the call"); }, rank: 4 },
  delivery_failed: { get label() { return say("Delivery failed"); }, tone: "stop", get action() { return say("See it"); }, rank: 5 },
  campaign_stalled: { get label() { return say("Campaign stalled"); }, tone: "warn", get action() { return say("Open Campaigns"); }, rank: 6 },
  lead_blocked: { get label() { return say("Call blocked"); }, tone: "warn", get action() { return say("Open their page"); }, rank: 7 },
  kb_rejected: { get label() { return say("Upload not accepted"); }, tone: "neutral", get action() { return say("See the upload"); }, rank: 8 },
  // D-746: a forwarded number that normally brings calls has had none for three days.
  forwarded_line_quiet: { get label() { return say("No calls on your number"); }, tone: "warn", get action() { return say("Test forwarding"); }, rank: 1 },
  // D-900: agents set to remember callers wait on the owner accepting the updated statement.
  caller_memory_paused: { get label() { return say("Caller memory paused"); }, tone: "warn", get action() { return say("Accept the statement"); }, rank: 2 },
  // D-1159: "save our number" is on and has no WhatsApp to go from, or goes on the owner's card.
  save_number_stopped: { get label() { return say("Message not sent"); }, tone: "warn", get action() { return say("Connect WhatsApp"); }, rank: 2 },
  save_number_charged: { get label() { return say("Good to know"); }, tone: "neutral", get action() { return say("See it"); }, rank: 8 },
  // The owner's WhatsApp, or a message switched on in it, stopped sending; `RULE_ACTION` names the fix.
  whatsapp_stopped: { get label() { return say("WhatsApp stopped"); }, tone: "stop", get action() { return say("See what's wrong"); }, rank: 2 },
  // Our review turned the business papers down. The server gives it to owners only.
  papers_refused: { get label() { return say("Papers not accepted"); }, tone: "stop", get action() { return say("Send them again"); }, rank: 2 },
  // D-943: a customer's data request near or past its 90-day deadline.
  rights_request_due: { get label() { return say("Customer data request due"); }, tone: "warn", get action() { return say("Answer it"); }, rank: 2 },
};

/** Where one cause of a kind has a fix of its own, the words its button says. */
const RULE_ACTION: Record<string, string> = {
  get number_not_on_carrier() { return say("Get a number"); },
  get number_missing() { return say("Get a number"); },
  get start_refused() { return say("Open the campaign"); },
  get a2p_declaration_missing() { return say("Confirm the number"); },
  get a2p_number_undeclared() { return say("Confirm the number"); },
  get action_spreadsheet() { return say("Choose the sheet"); },
  get action_tab() { return say("Choose the tab"); },
  get action_columns() { return say("Choose the columns"); },
  get action_calendar() { return say("Choose the calendar"); },
  get provider_setup() { return say("Set it up"); },
  get whatsapp_reconnect() { return say("Reconnect"); },
  get whatsapp_expiring() { return say("Reconnect"); },
  get whatsapp_payment() { return say("Fix payment"); },
  get whatsapp_setup() { return say("Finish set-up"); },
  get whatsapp_refused() { return say("See the message"); },
  get whatsapp_removed() { return say("Send it again"); },
  get whatsapp_unsent() { return say("Send it again"); },
};

/** Most urgent first, newest first within one kind. An unknown kind sorts after the known ones. */
export function byUrgency(items: AttentionItem[]): AttentionItem[] {
  const rank = (item: AttentionItem) => lookup(KIND_COPY, item.kind)?.rank ?? Object.keys(KIND_COPY).length;
  return [...items].sort(
    (a, b) => rank(a) - rank(b) || Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
  );
}

/** A kind's label, the goal stage and bookings by the business's own names. */
export function kindLabel(
  kind: AttentionKind,
  stageLabel: (stage: string) => string,
  own: Pick<OwnWords, "Bookings">,
): string {
  if (kind === "lead_hot") return stageLabel("hot");
  return kind === "booking_needs_you" ? own.Bookings : KIND_COPY[kind].label;
}

/** A campaign call we cut short, decided here: call them again, or no need. */
function CutShortRow({ item, to }: { item: AttentionItem; to: string | null }) {
  const again = useCallAgain(item.id, item.title);
  return (
    <ActionRow
      wide
      lead={
        <StatusPill wrap tone={KIND_COPY.call_cut_short.tone}>
          {KIND_COPY.call_cut_short.label}
        </StatusPill>
      }
      title={
        to ? (
          <Link href={to} className={ROW_LINK}>
            {sayGiven(item.title)}
          </Link>
        ) : (
          sayGiven(item.title)
        )
      }
      detail={
        <>
          {sayGiven(item.detail)}
          {again.answer}
        </>
      }
      when={formatIST(item.occurred_at)}
      action={again.buttons}
    />
  );
}

/** What Meta now charges the owner for (D-1159): read once, then off the list. */
function ChargeRow({ item, to }: { item: AttentionItem; to: string | null }) {
  const { session } = useClientRealm();
  const access = useActAccess(session, "org:manage", "integrations.connect", say("take this off the list"));
  const read = useReadSaveNumberCharge(session);
  const reading = useActionFeedback(read, { errorTitle: say("Could not take it off") });
  const copy = KIND_COPY.save_number_charged;
  return (
    <ActionRow
      wide
      lead={
        <StatusPill wrap tone={copy.tone}>
          {copy.label}
        </StatusPill>
      }
      title={sayGiven(item.title)}
      detail={sayGiven(item.detail)}
      when={formatIST(item.occurred_at)}
      action={
        <>
          {to ? (
            <Link href={to} className={SECONDARY_BUTTON_SM} aria-label={say("See the “Save our number” switch")}>
              {copy.action}
            </Link>
          ) : null}
          <ActionButton
            variant="text"
            status={reading.status}
            retryable={reading.retryable}
            successLabel={say("Done")}
            disabled={!access.allowed}
            title={access.reason ?? undefined}
            onClick={() => reading.run()}
          >
            {say("Got it")}
          </ActionButton>
        </>
      }
    />
  );
}

/**
 * One item. The whole row is the link to the fix (UX-DOCTRINE §4, one target per row), and the
 * action it leads to is named in words on the right; a row with no `href` is not a link and
 * names no action. The title is the server's own sentence, and a kind this build has never
 * heard of still gets its row, with the raw kind in place of a label.
 *
 * Drawn again only when its own item changes: up to fifty of them stand under the answers the page
 * goes on to ask for, and each of those drew them all.
 */
export const Row = memo(function Row({ item, to }: { item: AttentionItem; to: string | null }) {
  const stageLabel = useStageLabel();
  const own = useOwnWords();
  const copy = lookup(KIND_COPY, item.kind);
  if (item.kind === "call_cut_short") return <CutShortRow item={item} to={to} />;
  if (item.kind === "save_number_charged") return <ChargeRow item={item} to={to} />;
  // Mended outside the console, in a tab of its own: the button is the link, and not the row.
  const outside = item.opens && copy ? item.opens : null;
  return (
    <ActionRow
      wide
      to={outside ? undefined : (to ?? undefined)}
      lead={
        <StatusPill wrap tone={copy?.tone ?? "neutral"}>
          {copy ? kindLabel(item.kind, stageLabel, own) : plainWords(item.kind)}
        </StatusPill>
      }
      title={sayGiven(item.title)}
      detail={sayGiven(item.detail)}
      when={formatIST(item.occurred_at)}
      action={
        outside && copy ? (
          <a href={outside} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON_SM}>
            {copy.action}
            <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            <span className="sr-only"> {say("(opens in a new tab)")}</span>
          </a>
        ) : to && copy ? (
          <RowActionFace>
            {lookup(RULE_ACTION, item.rule ?? "") ?? copy.action}
            <ChevronRight aria-hidden className="h-3.5 w-3.5" />
          </RowActionFace>
        ) : undefined
      }
    />
  );
});
