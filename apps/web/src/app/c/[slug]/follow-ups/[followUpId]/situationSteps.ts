/**
 * What the simple card of a situation may change, read out of a Follow-up's own steps. A card writes
 * the steps whole (`PUT /v1/follow-ups/situations/deciding`), so steps somebody has shaped by hand are
 * not offered there: saving would lose them. React-free.
 */
import type { SituationKey } from "@/lib/api/followUpPeople";
import type { FollowUpOut, FollowUpStep } from "@/lib/api/followUps";

type WhatsAppStep = Extract<FollowUpStep, { kind: "whatsapp" }>;
type WaitStep = Extract<FollowUpStep, { kind: "wait" }>;
type CallStep = Extract<FollowUpStep, { kind: "call" }>;

export interface PlannedMessage {
  /** Counted from the call. */
  afterDays: number;
  templateId: string;
  /** What fills its blanks, as it stands; null lets the server fill a message newly chosen. */
  values: WhatsAppStep["values"] | null;
  /** The steps somebody stands at while this is their next message. */
  stepIds: readonly string[];
}

/** The messages of "Still deciding", or null where its steps are no longer one wait, one message, and
 *  so on to the team being told. */
export function messagesOf(steps: readonly FollowUpStep[]): { messages: PlannedMessage[]; toldId: string } | null {
  const messages: PlannedMessage[] = [];
  let day = 0;
  for (let at = 0; at < steps.length; at += 2) {
    const wait = steps[at]!;
    const message = steps[at + 1];
    if (!message) return wait.kind === "tell_team" && !wait.next && messages.length > 0 ? { messages, toldId: wait.id } : null;
    const following = steps[at + 2]?.id;
    if (wait.kind !== "wait" || message.kind !== "whatsapp" || !onlyDays(wait) || wait.next !== message.id) return null;
    if (!following || message.next?.sent !== following || message.next?.not_sent !== following) return null;
    day += wait.days ?? 0;
    messages.push({ afterDays: day, templateId: message.template_id, values: message.values ?? [], stepIds: [wait.id, message.id] });
  }
  return null;
}

const onlyDays = (step: WaitStep) => step.until_field == null && (step.days ?? 0) > 0 && !step.hours && !step.minutes;

export const firstCall = (steps: readonly FollowUpStep[]): CallStep | undefined => steps.find((step): step is CallStep => step.kind === "call");
export const firstWait = (steps: readonly FollowUpStep[]): WaitStep | undefined => steps.find((step): step is WaitStep => step.kind === "wait");

export const waitMinutes = (step: WaitStep): number => (step.minutes ?? 0) + (step.hours ?? 0) * 60 + (step.days ?? 0) * 1440;

/**
 * Whether changes wait that the card's save would publish unseen, or be refused for (`409
 * situation_has_draft`). "Still deciding" that is off takes more: its card shows the draft itself, and
 * nothing is published before it is on.
 */
export const heldByDraft = (key: SituationKey, followUp: FollowUpOut): boolean =>
  followUp.live_version !== null && followUp.has_unpublished_changes && (key !== "deciding" || followUp.status !== "off");
