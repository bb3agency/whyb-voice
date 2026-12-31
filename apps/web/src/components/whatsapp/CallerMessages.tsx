"use client";

/**
 * MESSAGES TO YOUR CALLERS (D-1152): the switch of each WhatsApp a caller gets from the business's
 * own number, beside what stops it now and the one button that fixes that.
 *
 * A switch that is on says "on" only for a message that can go: when it cannot, the line under it
 * says so. What stops the whole account (not connected, sign in again, no payment) is said once
 * above the messages; what stops one message is said on its row. Each message is one sentence.
 */

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Contact, PhoneMissed, TriangleAlert, type LucideIcon } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, SentenceList, SentenceRow } from "@/components/callSentence";
import { Drawer } from "@/components/console/drawer";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { CopyButton } from "@/components/interior/copy-button";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import {
  PROVIDER_NAME,
  notSentWords,
  useCallerMessages,
  useSendCallerMessageAgain,
  useSetCallerMessageProvider,
  useSwitchCallerMessage,
  type CallerMessage,
  type CallerMessageName,
  type CallerMessageState,
} from "@/lib/api/callerMessages";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import {
  TEMPLATE_REVIEW_HOURS,
  fillTemplate,
  templateLanguageLabel,
  useWhatsApp,
  whatsappConnectPath,
} from "@/lib/api/whatsapp";
import { capabilitiesOf, offerNoun } from "@/lib/businessCapabilities";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";

type Trouble = { tone: NoticeTone; words: string; action: "connect" | "reconnect" | "section" | "meta" | "again" | null; button: string };

/** What stops the whole account. After a refused payment the next message is still tried, unless
 *  Meta has said the number cannot send (`sends`). */
const ACCOUNT_TROUBLE: Partial<Record<CallerMessageState, Trouble>> = {
  not_connected: { tone: "neutral", words: "Connect your WhatsApp to switch these on.", action: "connect", button: "Connect WhatsApp" },
  reconnect: { tone: "stop", words: "Your WhatsApp has to be connected again.", action: "reconnect", button: "Reconnect WhatsApp" },
  account_problem: { tone: "warn", words: "Your WhatsApp number cannot send yet.", action: "section", button: "See what's wrong" },
  payment: { tone: "stop", words: "Meta could not take payment.", action: "meta", button: "Fix payment in Meta" },
};

const MESSAGE_TROUBLE: Partial<Record<CallerMessageState, Trouble>> = {
  waiting: {
    tone: "neutral",
    words: `Meta is checking this message. Up to ${TEMPLATE_REVIEW_HOURS} hours.`,
    action: null,
    button: "",
  },
  unsent: { tone: "warn", words: "This message did not reach Meta.", action: "again", button: "Send it again" },
  paused: { tone: "warn", words: "Meta paused this message for a few hours. It starts by itself.", action: null, button: "" },
  refused: { tone: "stop", words: "Meta did not approve this message.", action: "meta", button: "Fix it in Meta" },
  removed: { tone: "warn", words: "This message was removed at Meta.", action: "again", button: "Send it again" },
};
/** English is also what a caller gets whose own language has no message yet. */
const ENGLISH_WORDS: Partial<Record<CallerMessageState, string>> = {
  waiting: "English callers get nothing yet. Meta is checking the English message.",
  unsent: "English callers get nothing. The English message did not reach Meta.",
  paused: "English callers get nothing for a few hours. Meta paused the English message.",
  refused: "English callers get nothing. Meta did not approve the English message.",
  removed: "English callers get nothing. The English message was removed at Meta.",
};

function englishTrouble(state: CallerMessageState | null): Trouble | undefined {
  const [same, words] = state ? [MESSAGE_TROUBLE[state], ENGLISH_WORDS[state]] : [];
  return same && words ? { ...same, words } : undefined;
}

/** Nothing could carry the message, so it cannot be switched on (`write_switch` refuses it too). */
const NOTHING_CARRIES = new Set<CallerMessageState>(["not_connected", "provider_setup"]);

/** Each message as the end of a sentence: when it goes, then its name. */
function useWords(session: Session): Record<CallerMessageName, { title: string; when: string }> {
  // Named for what this business is judged to take; a call back until then (G1-1).
  const offer = offerNoun(capabilitiesOf(useBusinessCopy(session).data));
  return {
    missed_call: { title: "Missed your call", when: "After a campaign's last try, send" },
    save_number: {
      title: "Save our number",
      when: offer ? `Once, after ${offer} or a call-back, send` : "Once, after a call-back, send",
    },
  };
}

/** What a message goes to and costs, behind each one's (i). */
const MORE: Record<CallerMessageName, string> = {
  missed_call: "It goes when nobody answered.",
  save_number: "Each caller gets it one time.",
};

export function CallerMessagesPanel({
  session,
  only,
}: {
  session: Session;
  /** One message, on the screen it belongs to. Left out, both. */
  only?: CallerMessageName;
}) {
  const messages = useCallerMessages(session);
  const words = useWords(session);
  const shown = (messages.data?.messages ?? []).filter((m) => !only || m.message === only);
  // A message this account does not have: a card with nothing in it says less than none.
  if (only && messages.data && !messages.error && shown.length === 0) return null;
  const account = shown.map((m) => m.state).find((state) => ACCOUNT_TROUBLE[state]);
  // After a refused payment the next message is still tried, unless Meta has said the number cannot send.
  const nothingGoes = shown.some((m) => m.enabled) && shown.every((m) => !m.sends);
  if (!messages.data) {
    return (
      <Panel>
        {messages.isLoading ? (
          <Skeleton rows={only ? 1 : 2} label="Loading the messages" />
        ) : (
          <ProblemNotice
            what="These messages did not load."
            error={messages.error ?? new Error("These messages did not load.")}
            onRetry={() => void messages.refetch()}
          />
        )}
      </Panel>
    );
  }
  return (
    <SentenceList label="Messages to your callers">
      {/* Above the switches, never instead of them: a set-up being typed is inside one. */}
      {messages.error && (
        <li className="py-3">
          <ProblemNotice
            what="These messages did not load again."
            error={messages.error}
            onRetry={() => void messages.refetch()}
          />
        </li>
      )}
      {account && <AccountTrouble session={session} trouble={ACCOUNT_TROUBLE[account]!} nothingGoes={nothingGoes} />}
      {shown.map((message) => (
        <MessageRow key={message.message} session={session} message={message} {...words[message.message]} />
      ))}
    </SentenceList>
  );
}

function AccountTrouble({ session, trouble, nothingGoes }: { session: Session; trouble: Trouble; nothingGoes: boolean }) {
  return (
    <SentenceRow
      icon={TriangleAlert}
      place={trouble.tone === "stop" ? "sunrise" : "festival"}
      plain
      endBelow
      end={<Fix session={session} trouble={trouble} />}
    >
      <span role={trouble.tone === "stop" ? "alert" : "status"}>
        {nothingGoes ? <b className="font-semibold">Nothing is sent now. </b> : null}
        <span>{trouble.words}</span>
      </span>
    </SentenceRow>
  );
}

/** The one button of a problem: our own WhatsApp screen, or the owner's account at Meta. */
function Fix({ session, trouble }: { session: Session; trouble: Trouble }) {
  const { href } = useClientRealm();
  if (trouble.action === null || trouble.action === "again") return null;
  if (trouble.action === "meta") return <FixInMeta session={session} button={trouble.button} />;
  return (
    <Link href={href(whatsappConnectPath(session.orgSlug))} className={SECONDARY_BUTTON_SM}>
      {trouble.button}
    </Link>
  );
}

/** Opens the owner's own account at Meta; nothing until its address has been read. */
export function FixInMeta({ session, button }: { session: Session; button: string }) {
  const meta = useWhatsApp(session).data?.setup.payment_method_url;
  return meta ? (
    <a href={meta} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON_SM}>
      {button}
    </a>
  ) : null;
}

function SendAgain({ session, message, title, label, allowed }: {
  session: Session;
  message: CallerMessage;
  title: string;
  label: string;
  allowed: boolean;
}) {
  const again = useSendCallerMessageAgain(session, message.message);
  const feedback = useActionFeedback(again, { errorDisplay: "inline" });
  // Answered, and the message is still not with Meta.
  const refused = again.data !== undefined && [again.data.state, again.data.english].includes("unsent");
  return (
    <>
      <ActionButton
        variant="secondary-sm"
        status={refused && feedback.status !== "pending" ? "idle" : feedback.status}
        disabled={!allowed}
        aria-label={`${label}: ${title}`}
        onClick={() => again.mutate()}
        pendingLabel="Sending…"
        successLabel="Sent"
      >
        {label}
      </ActionButton>
      {refused && !again.isPending && (
        <p className="w-full text-meta text-warn">Meta did not take it. Try again in a few minutes.</p>
      )}
      {again.error != null && (
        <div className="w-full">
          <ProblemNotice error={again.error} />
        </div>
      )}
    </>
  );
}

const INK: Partial<Record<NoticeTone, string>> = { stop: "text-danger", warn: "text-warn" };

const ICONS: Record<CallerMessageName, { icon: LucideIcon; place: Place }> = {
  missed_call: { icon: PhoneMissed, place: "green" },
  save_number: { icon: Contact, place: "sea" },
};

/** A word in the small line under a row's sentence that opens something. */
const LINE_WORD =
  "relative rounded-sm font-semibold text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-3 touch:after:content-['']";

function MessageRow({
  session,
  message,
  title,
  when,
}: {
  session: Session;
  message: CallerMessage;
  title: string;
  when: string;
}) {
  const flip = useSwitchCallerMessage(session, message.message);
  // The switch says it is saving; a refusal is drawn under it.
  const flipped = useActionFeedback(flip, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change the messages your callers get");
  const [reading, setReading] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const trouble = MESSAGE_TROUBLE[message.state] ?? englishTrouble(message.english);
  const stuck = message.enabled && !message.sends;
  // Waiting at Meta, or paused by it, says so in its own words below.
  const heldUp = stuck && message.state !== "waiting" && message.state !== "paused";
  const provider = message.provider;
  return (
    <SentenceRow
      {...ICONS[message.message]}
      plain
      end={
        <ToggleSwitch
          label={<span className="sr-only">{title}</span>}
          checked={flip.isPending ? flip.variables : message.enabled}
          status={flipped.status}
          disabled={!write.allowed || (!message.enabled && NOTHING_CARRIES.has(message.state))}
          onChange={(next) => flip.mutate(next)}
        />
      }
    >
      {when} <b className="font-semibold">{title}</b>
      {heldUp && (
        <>
          {" "}
          <StatusPill tone="warn">Paused</StatusPill>
        </>
      )}
      <RowInfo about={title}>
        <p>{MORE[message.message]}</p>
        <p>
          It is sent from your own WhatsApp number, only to people who agreed to messages, and never to a number on your
          do-not-call list. Meta charges you for each.
        </p>
      </RowInfo>
      {trouble && trouble.action !== null && (
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5" role="status">
          <span className={`text-meta ${INK[trouble.tone] ?? "text-ink-muted"}`}>
            {trouble.words}
          </span>
          {trouble.action === "again" ? (
            <SendAgain session={session} message={message} title={title} label={trouble.button} allowed={write.allowed} />
          ) : (
            <Fix session={session} trouble={trouble} />
          )}
        </span>
      )}
      {message.state === "provider_setup" && (
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5" role="status">
          <span className="text-meta text-ink">Add this message at {providerList(message)} first.</span>
          <button type="button" className={SECONDARY_BUTTON_SM} disabled={!write.allowed} onClick={() => setSettingUp(true)}>
            Show me how
          </button>
        </span>
      )}
      {heldUp && <span className="mt-0.5 block text-meta text-ink">On, but nothing is sent until this is fixed.</span>}
      <span className="mt-0.5 block text-meta text-ink-muted">
        {/* Nothing to press: it goes on by itself, so it stands in the line. */}
        {trouble?.action === null && (
          <>
            <span role="status" className={INK[trouble.tone]}>
              {trouble.words}
              {message.state === "waiting" && message.enabled ? " It starts by itself." : ""}
            </span>{" "}
          </>
        )}
        {message.sends && (
          <>
            <span>
              {provider
                ? `Through ${PROVIDER_NAME[provider.kind]}, in ${templateLanguageLabel(provider.language)}.`
                : `Goes in ${languageList(message.languages)}.`}
            </span>
            {message.last && message.state === "ready"
              ? ` ${
                  message.last.sent
                    ? `Last sent ${formatIST(message.last.at)}.`
                    : `Last one not sent, ${formatIST(message.last.at)}. ${notSentWords(message.last.reason)}`
                }`
              : null}{" "}
          </>
        )}
        <button
          type="button"
          className={`${LINE_WORD} mr-2`}
          aria-expanded={reading}
          aria-label={`${reading ? "Hide" : "Read"} the message ${title}`}
          onClick={() => setReading((was) => !was)}
        >
          {reading ? "Hide it" : "Read it"}
        </button>
        {provider && (
          <>
            {" "}
            <button type="button" className={LINE_WORD} disabled={!write.allowed} onClick={() => setSettingUp(true)}>
              Change where it goes from
            </button>
          </>
        )}
      </span>
      <OpenUnder open={flip.error != null}>
        <ProblemNotice error={flip.error} />
      </OpenUnder>
      <OpenUnder open={reading}>
        <div className="space-y-2">
          {message.words.map((w) => (
            <Words key={w.language} language={w.language} text={sample(message, w.body)} />
          ))}
        </div>
      </OpenUnder>
      {settingUp && (
        <ProviderSetUp session={session} message={message} title={title} onClose={() => setSettingUp(false)} />
      )}
    </SentenceRow>
  );
}

/** The message as a caller reads it, each blank named for what fills it. */
function sample(message: CallerMessage, body: string): string {
  return fillTemplate(
    body,
    message.blanks.map((blank) => `[${blank.charAt(0).toLowerCase()}${blank.slice(1)}]`),
  );
}

function languageList(codes: readonly string[]): string {
  const names = codes.map(templateLanguageLabel);
  return names.length < 2 ? (names[0] ?? "English") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function providerList(message: CallerMessage): string {
  const names = [...new Set(message.keys.map((key) => lookup(PROVIDER_NAME, key.kind) ?? key.label))];
  return names.length === 1 ? names[0] : "your WhatsApp provider";
}

function Words({ language, text, action }: { language: string; text: string; action?: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-meta text-ink-muted">{templateLanguageLabel(language)}</p>
        {action}
      </div>
      <p
        lang={language}
        className="mt-1 max-w-prose whitespace-pre-wrap rounded-md bg-ink/[0.04] px-3 py-2 text-body text-ink [overflow-wrap:anywhere]"
      >
        {text}
      </p>
    </div>
  );
}

/**
 * What the owner does at each company, because none of them lets us add a template for them: the
 * menus and names are the providers' own pages', read 19 Dec 2026 (aisensy.com/tutorials/
 * api-reference-docs; interakt.shop/resource-center/how-to-send-whatsapp-templates-using-apis-
 * webhooks).
 */
const STEPS: Record<string, { steps: string[]; name: string; hint: string }> = {
  aisensy: {
    steps: [
      "In AiSensy, make a Utility template with the words below.",
      "Once it is approved: Campaigns, Launch, API Campaign. Pick the template and set it Live.",
    ],
    name: "Campaign name",
    hint: "Exactly as it is in AiSensy.",
  },
  interakt: {
    steps: ["In Interakt, make a Utility template with the words below.", "Once it is approved, open it and copy its code name."],
    name: "Template code name",
    hint: "The part of its web address between template/ and /view.",
  },
  meta_cloud: {
    steps: ["In WhatsApp Manager, make a Utility template with the words below.", "Wait until Meta approves it."],
    name: "Template name",
    hint: "Exactly as it is in WhatsApp Manager.",
  },
};

function ProviderSetUp({
  session,
  message,
  title,
  onClose,
}: {
  session: Session;
  message: CallerMessage;
  title: string;
  onClose: () => void;
}) {
  const save = useSetCallerMessageProvider(session, message.message);
  const saveFeedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (_message, sent) =>
      `Sent through ${lookup(PROVIDER_NAME, message.keys.find((k) => k.id === sent.credential_id)?.kind) ?? "your provider"} from now on`,
  });
  const held = message.provider;
  const [keyId, setKeyId] = useState(held?.credential_id ?? message.keys[0]?.id ?? "");
  const [language, setLanguage] = useState(held?.language ?? message.words[0]?.language ?? "en");
  const [name, setName] = useState(held?.template ?? message.suggested_name);
  const [numberId, setNumberId] = useState(held?.phone_number_id ?? "");
  const formId = useId();
  const key = message.keys.find((k) => k.id === keyId);
  const guide = lookup(STEPS, key?.kind) ?? STEPS.aisensy;
  const body = message.words.find((w) => w.language === language)?.body ?? "";
  const ownMeta = key?.kind === "meta_cloud";
  const ready = Boolean(key) && name.trim() !== "" && (!ownMeta || /^[0-9]+$/.test(numberId.trim()));
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      description={`Add it at ${lookup(PROVIDER_NAME, key?.kind) ?? "your provider"}, then tell us its name.`}
      footer={
        <>
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            type="submit"
            form={formId}
            status={saveFeedback.status}
            retryable={saveFeedback.retryable}
            disabled={!ready}
            pendingLabel="Saving…"
          >
            It&apos;s approved, use it
          </ActionButton>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          save.mutate(
            {
              credential_id: keyId,
              template: name.trim(),
              language,
              phone_number_id: ownMeta ? numberId.trim() : null,
            },
            { onSuccess: onClose },
          );
        }}
      >
        {message.keys.length > 1 && (
          <label className="block">
            <span className={FIELD_LABEL}>Send it through</span>
            <select className={FIELD} value={keyId} onChange={(e) => setKeyId(e.target.value)}>
              {message.keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {`${lookup(PROVIDER_NAME, k.kind) ?? k.kind}, ${k.label}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <ol className="list-decimal space-y-1 pl-5 text-body text-ink">
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <label className="block">
          <span className={FIELD_LABEL}>Language</span>
          <select className={FIELD} value={language} onChange={(e) => setLanguage(e.target.value)}>
            {message.words.map((w) => (
              <option key={w.language} value={w.language}>
                {templateLanguageLabel(w.language)}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-2">
          <Words language={language} text={body} action={<CopyButton value={body} label="Copy the words" variant="text" />} />
          <p className="text-meta text-ink-muted">
            {message.blanks.map((blank, i) => `{{${i + 1}}} is ${blank.charAt(0).toLowerCase()}${blank.slice(1)}.`).join(" ")}
          </p>
        </div>
        <label className="block">
          <span className={FIELD_LABEL}>{guide.name}</span>
          <input className={FIELD} value={name} maxLength={512} onChange={(e) => setName(e.target.value)} />
          <span className={FIELD_HINT}>{guide.hint}</span>
        </label>
        {ownMeta && (
          <label className="block">
            <span className={FIELD_LABEL}>Phone number ID</span>
            <input
              className={FIELD}
              inputMode="numeric"
              value={numberId}
              maxLength={64}
              onChange={(e) => setNumberId(e.target.value)}
            />
            <span className={FIELD_HINT}>WhatsApp Manager, API Setup.</span>
          </label>
        )}
        {save.error != null && <ProblemNotice error={save.error} />}
      </form>
    </Drawer>
  );
}
