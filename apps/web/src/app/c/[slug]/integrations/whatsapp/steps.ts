/**
 * Where a client's WhatsApp connection stands, as five steps and one word for the header.
 *
 * Read only from what the server holds: a state Meta has not told us is `unknown`, never a guess
 * that it is fine or still being reviewed. Every step moves by itself: Meta's webhook changes the
 * account's row, the row's live topic refetches the overview, and these are computed again.
 */
import {
  TEMPLATE_REVIEW_HOURS,
  accountAlertWords,
  nameRejection,
  type WhatsAppAccount,
} from "@/lib/api/whatsapp";
import type { NoticeTone } from "@/components/ui";

export type StepState = "done" | "waiting" | "problem" | "unknown";
export type StepId = "signed_in" | "number" | "linked" | "name" | "messages";

export type ConnectionStep = {
  id: StepId;
  label: string;
  state: StepState;
  /** One plain line: why it waits or failed, or what being done means. */
  line: string;
  /** When it happened, where the server really holds a time. */
  at: string | null;
};

const APPROVED_NAMES = new Set(["APPROVED", "AVAILABLE_WITHOUT_REVIEW"]);
/** `setup_error` codes of the link to our app; every other one is about the number. */
const LINK_ERRORS = new Set(["whatsapp_subscribe_failed"]);

function signedIn(account: WhatsAppAccount): ConnectionStep {
  const base = { id: "signed_in" as const, label: "Signed in with Meta" };
  if (account.removed_in_meta) {
    return { ...base, state: "problem", line: "You removed WHYB Voice in Meta.", at: account.account_alert_at };
  }
  if (account.token_state === "invalid") {
    return { ...base, state: "problem", line: "Meta ended the link. Sign in again.", at: null };
  }
  return { ...base, state: "done", line: "With your own Facebook login.", at: account.signed_in_at };
}

function numberStep(account: WhatsAppAccount): ConnectionStep {
  const base = { id: "number" as const, label: "Number confirmed" };
  const ready = account.registered || account.onboarding === "business_app";
  if (ready && account.display_phone_number) {
    return { ...base, state: "done", line: account.display_phone_number, at: account.connected_at };
  }
  if (account.setup_error && account.token_state !== "invalid" && !LINK_ERRORS.has(account.setup_error)) {
    return { ...base, state: "problem", line: "Meta did not finish this step.", at: null };
  }
  return { ...base, state: "waiting", line: "Meta is getting your number ready.", at: null };
}

function linked(account: WhatsAppAccount, number: ConnectionStep): ConnectionStep {
  const base = { id: "linked" as const, label: "Linked to your agents" };
  if (account.token_state === "invalid") {
    return { ...base, state: "problem", line: "Stopped until you sign in again.", at: null };
  }
  if (account.setup_error && LINK_ERRORS.has(account.setup_error)) {
    return { ...base, state: "problem", line: "Meta did not finish this step.", at: null };
  }
  if (account.webhooks_subscribed && number.state === "done") {
    return { ...base, state: "done", line: "Your agents can use this number.", at: null };
  }
  return { ...base, state: "waiting", line: "Comes after your number.", at: null };
}

/** Meta tells us nothing once our key is refused: the last answer is not shown as today's. */
const UNSEEN = { state: "unknown", line: "We cannot see this until you reconnect.", at: null } as const;

function nameStep(account: WhatsAppAccount): ConnectionStep {
  const base = { id: "name" as const, label: "Business name" };
  if (account.token_state === "invalid") return { ...base, ...UNSEEN };
  const at = account.name_decided_at;
  if (account.name_status === "DECLINED") {
    return { ...base, state: "problem", line: `Declined. ${nameRejection(account.name_rejection)}`, at };
  }
  if (account.name_status && APPROVED_NAMES.has(account.name_status)) {
    return account.name_status === "APPROVED"
      ? { ...base, state: "done", line: "Approved by Meta.", at }
      : { ...base, state: "done", line: "Ready to use. No review needed yet.", at: null };
  }
  if (account.name_status === "PENDING_REVIEW") {
    return { ...base, state: "waiting", line: "In review at Meta.", at: null };
  }
  return { ...base, state: "unknown", line: "Meta has not told us yet.", at: null };
}

function messagesStep(account: WhatsAppAccount): ConnectionStep {
  // Optional here only: during a release this page can be served beside the API of the one before.
  const messages: WhatsAppAccount["messages"] | undefined = account.messages;
  const base = { id: "messages" as const, label: "Ready-made messages", at: messages?.last_decided_at ?? null };
  if (account.token_state === "invalid") return { ...base, ...UNSEEN };
  if (!messages) return { ...base, state: "unknown", line: "Meta has not told us yet." };
  const { total, approved, waiting } = messages;
  if (total === 0) {
    return { ...base, state: "waiting", line: "On their way to Meta for approval." };
  }
  const count = `${approved} of ${total} approved.`;
  const refused = total - approved - waiting;
  if (refused > 0) return { ...base, state: "problem", line: `${count} ${refused} need you.` };
  if (waiting > 0) {
    return { ...base, state: "waiting", line: `${count} Meta takes up to ${TEMPLATE_REVIEW_HOURS} hours.` };
  }
  return { ...base, state: "done", line: count };
}

export function connectionSteps(account: WhatsAppAccount): ConnectionStep[] {
  const number = numberStep(account);
  return [signedIn(account), number, linked(account, number), nameStep(account), messagesStep(account)];
}

/** The header's one word. The first thing the owner has to act on wins; refused messages do not
 *  count, because the number works without them and their own row says so. */
export function headline(account: WhatsAppAccount, steps: ConnectionStep[]): { text: string; tone: NoticeTone } {
  if (account.removed_in_meta) return { text: "Removed in Meta", tone: "stop" };
  if (account.token_state === "invalid") return { text: "Reconnect needed", tone: "stop" };
  if (accountAlertWords(account.account_alert)) return { text: "Needs attention", tone: "warn" };
  if (account.setup_error) return { text: "One step not finished", tone: "warn" };
  if (account.status === "needs_attention") return { text: "Needs attention", tone: "warn" };
  if (account.payment === "problem") return { text: "Payment problem", tone: "stop" };
  if (account.send_block_code) return { text: "Cannot send yet", tone: "warn" };
  if (account.name_status === "DECLINED") return { text: "Name declined", tone: "warn" };
  const open = steps.some((step) => step.state === "waiting" || step.state === "unknown");
  if (!open) return { text: "Connected", tone: "ok" };
  const done = steps.filter((step) => step.state === "done").length;
  return { text: `Setting up, ${done} of ${steps.length} done`, tone: "neutral" };
}

/** A later message arrived since the last one that did not: the failure is no longer news. */
export function lastSendFailed(account: WhatsAppAccount): boolean {
  return (
    account.last_send_error !== null &&
    (account.last_delivered_at === null ||
      (account.last_send_error_at !== null &&
        Date.parse(account.last_send_error_at) > Date.parse(account.last_delivered_at)))
  );
}

/**
 * What the folded WhatsApp row says beside the number, or null when nothing waits on anybody. The
 * header's own word first; then what the header leaves to a notice inside the row, which nobody
 * sees while it is folded: a link that is about to expire, a message that did not arrive, details or
 * ready-made messages Meta did not take.
 */
export function rowState(account: WhatsAppAccount): { text: string; tone: NoticeTone } | null {
  const steps = connectionSteps(account);
  const head = headline(account, steps);
  if (head.tone === "stop" || head.tone === "warn") return head;
  if (account.token_state !== "ok") return { text: "Reconnect soon", tone: "warn" };
  if (lastSendFailed(account)) return { text: "Last message failed", tone: "warn" };
  if (account.profile_error) return { text: "Details not saved", tone: "warn" };
  if (steps.some((step) => step.id === "messages" && step.state === "problem")) return { text: "Messages need you", tone: "warn" };
  if (head.tone === "ok") return null;
  const done = steps.filter((step) => step.state === "done").length;
  return { text: `${done} of ${steps.length} done`, tone: "warn" };
}
