import { StatusPill } from "@/components/console/statusPill";
import { type NoticeTone } from "@/components/ui";
import type { PauseReason } from "@/lib/api/campaigns";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";
import { formatISTDayShort } from "@/lib/istTime";

import { OUTAGE_WAIT, PAUSE_COPY } from "./blockerCopy";

/**
 * A campaign's status as a pill, and the slim progress bar its row carries.
 *
 * The status words are the server's own (`campaigns.status`), only capitalised. An unknown
 * value prints as it came rather than vanishing (`lookup`), because a status this build has
 * not heard of is still a fact about the campaign.
 */
const TONE: Record<string, NoticeTone> = {
  draft: "neutral",
  scheduled: "neutral",
  running: "ok",
  paused: "warn",
  completed: "neutral",
  cancelled: "neutral",
};

/** The words a status is shown in: the list's own filters say the same. `cancelled` is what Stop does. */
const WORDS: Record<string, string> = { cancelled: "Stopped", completed: "Finished" };

/**
 * The state of a campaign in one mark. A paused campaign names why when an automatic
 * safety paused it (`PAUSE_COPY`), and a running campaign that will ring nobody says
 * "Not calling" in the stop tone rather than "Running" (`notCalling`, from
 * `ProgressOut.not_calling`).
 */
export function CampaignStatusPill({
  status,
  pauseReason,
  startsAt,
  notCalling = false,
  phoneServiceDown = false,
  waitingForPeople = false,
}: {
  status: string;
  pauseReason?: PauseReason | null;
  /** When a scheduled one starts, said in place of the word. */
  startsAt?: string | null;
  notCalling?: boolean;
  /** The phone service is not answering (`usePhoneServiceDown`): a running campaign waits,
   *  which is not the owner's pause and needs nothing from them. */
  phoneServiceDown?: boolean;
  /** Running with nobody left to call, and a linked form may still bring somebody (D-1416). */
  waitingForPeople?: boolean;
}) {
  if (status === "running" && phoneServiceDown) {
    return <StatusPill tone="warn">{OUTAGE_WAIT.title}</StatusPill>;
  }
  if (status === "running" && notCalling) return <StatusPill tone="stop">Not calling</StatusPill>;
  if (status === "running" && waitingForPeople) return <StatusPill tone="ok">Waiting for new people</StatusPill>;
  if (status === "paused" && pauseReason && pauseReason !== "person") {
    return <StatusPill tone="warn">{lookup(PAUSE_COPY, pauseReason)?.title ?? "Paused"}</StatusPill>;
  }
  return (
    <StatusPill tone={lookup(TONE, status) ?? "neutral"}>
      {status === "scheduled" && startsAt ? startsWords(startsAt) : campaignStatusWord(status)}
    </StatusPill>
  );
}

/** "14 Dec, 9 am", "1 Jan 2027, 9 am" of another year: when a scheduled campaign starts, in India. */
function startsWords(at: string): string {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const minutes = part("minute") === "00" ? "" : `:${part("minute")}`;
  return `${formatISTDayShort(at)}, ${part("hour")}${minutes} ${part("dayPeriod").toLowerCase()}`;
}

/** The kind of call a campaign or message template is filed under, in an owner's words. */
const CALL_KIND_WORDS: Record<string, string> = {
  promotional: "Promotional calls",
  service: "Service calls",
  transactional: "Transactional calls",
};

export function callKindWord(classification: string): string {
  return wordsFor(CALL_KIND_WORDS, classification);
}

/** A registered message template's review state. */
export const TEMPLATE_STATUS_WORDS: Record<string, string> = {
  draft: "Not sent yet",
  submitted: "Being checked",
  approved: "Approved",
  rejected: "Turned down",
};

/** A status in the words the pill shows, for a place that has room for the word alone. */
export function campaignStatusWord(status: string): string {
  const label = wordsFor(WORDS, status);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
