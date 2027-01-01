"use client";

/**
 * Change a WhatsApp message, or write a new one, and send it to Meta (D-1162). One primary
 * action, Send to Meta; what each part of a message is stands in `MessageFields`.
 *
 * A message in several languages is several messages at Meta, each with its own words and its own
 * review, so the owner changes and sends one language at a time; what they typed in another waits
 * while the drawer is open.
 */

import { useId, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { Drawer } from "@/components/console/drawer";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  formatIST,
} from "@/components/ui";
import { MessagePreview } from "@/components/whatsapp/MessagePreview";
import { useAgentLanguages } from "@/lib/api/agentLanguages";
import type { Session } from "@/lib/api/client";
import {
  SENT_BY_ITSELF,
  TEMPLATE_REVIEW_HOURS,
  rejectionReason,
  templateLanguageLabel,
  templateLanguages,
  templateNameFrom,
  templateState,
  useCreateTemplate,
  useEditTemplate,
  type WhatsAppAccount,
  type WhatsAppTemplate,
} from "@/lib/api/whatsapp";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { lookup } from "@/lib/lookup";
import {
  buttonProblem,
  detailsIn,
  detailsOf,
  draftOf,
  numbered,
  problemOf,
  type Detail,
  type MessageButton,
  type MessageDraft,
} from "@/lib/whatsappMessage";

import { MessageFields } from "./MessageFields";

/** Said once Meta has the message: its own answer comes later. */
const SENT = {
  successToast: "Sent to Meta",
  successDescription: `It answers in up to ${TEMPLATE_REVIEW_HOURS} hours.`,
};

/** The states whose words Meta lets us change (`whatsapp/template_edit.EDITABLE`). */
const EDITABLE = new Set(["approved", "rejected", "paused", "submit_failed"]);

/** The detail a message is pointless without (`template_edit.NEEDED`). */
const NEEDED: Record<string, string> = { payment_link: "Payment link" };
/** Messages that go out by themselves with fixed values, so nothing could fill a new detail. */
const FIXED = new Set(["payment_link", ...SENT_BY_ITSELF]);

const EMPTY: MessageDraft = { title: "", message: "", footer: "", button: null };

const same = (a: MessageDraft, b: MessageDraft) => JSON.stringify(a) === JSON.stringify(b);

function sendable(draft: MessageDraft, known: readonly Detail[], keep: readonly Detail[]): boolean {
  const { button } = draft;
  return (
    draft.message.trim().length > 0 &&
    problemOf(draft, { known, keep }) === null &&
    buttonProblem(button) === null &&
    (button === null || button.kind === "replies" || Boolean(button.text.trim() && button.value.trim()))
  );
}

const around = (draft: MessageDraft) => ({
  header: draft.title.trim() || null,
  footer: draft.footer.trim() || null,
  button: draft.button,
});

function EditorDrawer({
  title,
  description,
  error,
  dirty,
  ready,
  missing = null,
  status,
  onClose,
  onSend,
  children,
}: {
  title: string;
  description: string;
  error: unknown;
  dirty: boolean;
  ready: boolean;
  /** What is still missing, once it is one plain thing. */
  missing?: string | null;
  status: FeedbackStatus;
  onClose: () => void;
  onSend: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={title}
      description={description}
      dirty={dirty && status !== "pending"}
      footer={
        <>
          {error != null && (
            <div className="max-h-[40dvh] basis-full overflow-y-auto">
              <ProblemNotice error={error} />
            </div>
          )}
          {!ready && missing ? <p className="mr-auto text-meta text-ink-muted max-sm:basis-full">{missing}</p> : null}
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton type="submit" form={formId} status={status} disabled={!ready} pendingLabel="Sending…">
            Send to Meta
          </ActionButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        {children}
      </form>
    </Drawer>
  );
}

function lockedWords(t: WhatsAppTemplate): string | null {
  if (t.edit_from) return `Meta allows one change a day. Change it from ${formatIST(t.edit_from)}.`;
  if (EDITABLE.has(t.status)) return null;
  if (t.status === "disabled") return "Meta switched this message off. Write a new one instead.";
  return "Meta is checking this message. Change it after that.";
}

export function EditMessage({
  session,
  account,
  title,
  templates,
  startWith,
  onClose,
}: {
  session: Session;
  account: WhatsAppAccount;
  title: string;
  /** The message in each language it has. */
  templates: readonly WhatsAppTemplate[];
  startWith: string;
  onClose: () => void;
}) {
  // Read once: a live update behind the drawer must not change what is being typed.
  const [held] = useState(() =>
    templates.map((template) => {
      const details = detailsOf(template);
      return { template, details, first: draftOf(template, details) };
    }),
  );
  const [chosen, setChosen] = useState(startWith);
  const [drafts, setDrafts] = useState<Record<string, MessageDraft>>({});
  const [added, setAdded] = useState<Record<string, Detail[]>>({});
  const edit = useEditTemplate(session);
  const feedback = useActionFeedback(edit, { errorDisplay: "inline", ...SENT });

  const { template, details, first } = held.find((h) => h.template.id === chosen) ?? held[0];
  const known = [...details, ...(added[template.id] ?? [])];
  const keep = known.filter((d) => d.label === lookup(NEEDED, template.purpose));
  const draft = drafts[template.id] ?? first;
  const changed = !same(draft, first);
  const locked = lockedWords(template);
  const previous = template.status === "rejected" ? template.previous : null;
  const set = (next: MessageDraft) => setDrafts((all) => ({ ...all, [template.id]: next }));
  const send = () =>
    edit.mutate(
      {
        id: template.id,
        change: {
          ...around(draft),
          body: numbered(draft.message.trim(), known),
          // Under the names the server holds, which ours may tell apart.
          details: known.map((d, i) => ({
            label: template.variables[i]?.label ?? d.label,
            example: d.example || d.label,
          })),
        },
      },
      { onSuccess: onClose },
    );

  return (
    <EditorDrawer
      title={title}
      description="Every change goes to Meta to check."
      error={feedback.error}
      dirty={held.some((h) => !same(drafts[h.template.id] ?? h.first, h.first))}
      ready={!locked && (changed || template.status === "submit_failed") && sendable(draft, known, keep)}
      status={feedback.status}
      onClose={onClose}
      onSend={send}
    >
      {held.length > 1 && (
        <label className="block">
          <span className={FIELD_LABEL}>Language</span>
          <select
            className={FIELD}
            value={template.id}
            onChange={(e) => {
              edit.reset();
              setChosen(e.target.value);
            }}
          >
            {held.map((h) => (
              <option key={h.template.id} value={h.template.id}>
                {`${templateLanguageLabel(h.template.language)}: ${templateState(h.template.status).text}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {locked ? (
        <>
          <NoticeBox tone="neutral" title={locked} role="status" />
          <MessagePreview draft={first} details={details} />
        </>
      ) : (
        <MessageFields
          session={session}
          account={account}
          draft={draft}
          onDraft={set}
          known={known}
          keep={keep}
          takenOut={detailsIn(first.message, known).filter((d) => !detailsIn(draft.message, known).includes(d))}
          category={template.category === "MARKETING" ? "MARKETING" : "UTILITY"}
          onAddDetail={
            FIXED.has(template.purpose ?? "")
              ? undefined
              : (detail) =>
                  setAdded((all) => ({ ...all, [template.id]: [...(all[template.id] ?? []), detail] }))
          }
          // The two the owner gave it; those of a booking's message have jobs of their own.
          replies={template.origin === "client" && template.button?.kind === "replies" && template.button.texts.length === 2 ? "held" : null}
          language={template.language}
          purpose={title}
          refused={template.status === "rejected" && !changed ? rejectionReason(template.rejection_code) : null}
          before={
            previous && (
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                onClick={() =>
                  set(
                    draftOf(
                      {
                        header: previous.header ?? null,
                        body: previous.body,
                        footer: previous.footer ?? null,
                        button: previous.button ?? null,
                      },
                      details,
                    ),
                  )
                }
              >
                Bring back the approved words
              </button>
            )
          }
        />
      )}
    </EditorDrawer>
  );
}

export function NewMessage({
  session,
  account,
  button = null,
  onMade,
  onClose,
}: {
  session: Session;
  account: WhatsAppAccount;
  /** What stands under it to begin with: a Follow-up's card starts with the two replies. */
  button?: MessageButton | null;
  /** It is at Meta: what it is called, and how Meta answered so far. */
  onMade?: (made: WhatsAppTemplate) => void;
  onClose: () => void;
}) {
  const create = useCreateTemplate(session);
  const feedback = useActionFeedback(create, { errorDisplay: "inline", ...SENT });
  const eg = useVerticalExamples();
  const languages = templateLanguages(useAgentLanguages(session).tags);
  const [purpose, setPurpose] = useState("");
  const [category, setCategory] = useState<"UTILITY" | "MARKETING">("UTILITY");
  // English, which every account is offered, until the owner picks another of its languages.
  const [language, setLanguage] = useState("en");
  const [empty] = useState<MessageDraft>({ ...EMPTY, button });
  const [draft, setDraft] = useState<MessageDraft>(empty);
  const [known, setKnown] = useState<Detail[]>(() => [
    { label: "Customer's name", example: "Ravi" },
    { label: "Date and time", example: "Friday 18 October, 4 pm" },
    { label: "Your business name", example: account.verified_name ?? "Your business" },
    { label: "Your phone number", example: account.display_phone_number ?? "+91 98765 43210" },
    { label: "Amount in rupees", example: "1500" },
  ]);
  const name = templateNameFrom(purpose);
  const used = detailsIn(draft.message, known);
  const send = () =>
    create.mutate(
      {
        account_id: account.id,
        name,
        language,
        category,
        ...around(draft),
        body: numbered(draft.message.trim(), used),
        variables: used.map((d) => ({ label: d.label, example: d.example })),
      },
      {
        onSuccess: (made) => {
          onMade?.(made);
          onClose();
        },
      },
    );

  return (
    <EditorDrawer
      title="New message"
      description={`Meta checks it in up to ${TEMPLATE_REVIEW_HOURS} hours.`}
      error={feedback.error}
      dirty={purpose !== "" || !same(draft, empty)}
      ready={name.length > 0 && sendable(draft, known, [])}
      missing={name.length === 0 ? "Say what it is for first." : draft.message.trim() ? null : "Write the message first."}
      status={feedback.status}
      onClose={onClose}
      onSend={send}
    >
      <MessageFields
        session={session}
        account={account}
        draft={draft}
        onDraft={setDraft}
        known={known}
        keep={[]}
        category={category}
        language={language}
        replies="new"
        purpose={purpose.trim()}
        refused={null}
        onAddDetail={(detail) => setKnown((all) => [...all, detail])}
        before={
          <>
            <label className="block">
              <span className={FIELD_LABEL}>What is this message for?</span>
              <input
                className={FIELD}
                value={purpose}
                maxLength={60}
                placeholder={eg.messageTitle}
                onChange={(e) => setPurpose(e.target.value)}
              />
              {/* Meta's names are a-z, 0-9 and _ only, so a title in Telugu or Hindi leaves none. */}
              {purpose.trim() && !name && (
                <span className={FIELD_HINT}>Use English letters. The message can be in any language.</span>
              )}
            </label>
            <RadioGroup
              label="Kind of message"
              name="category"
              options={[
                { value: "UTILITY", label: "About an order, booking or payment." },
                { value: "MARKETING", label: "An offer or promotion.", hint: "Meta charges more for it." },
              ]}
              value={category}
              onChange={(value) => setCategory(value === "MARKETING" ? "MARKETING" : "UTILITY")}
            />
            <label className="block">
              <span className={FIELD_LABEL}>Language</span>
              <select className={FIELD} value={language} onChange={(e) => setLanguage(e.target.value)}>
                {languages.map((l) => (
                  <option key={l} value={l}>
                    {templateLanguageLabel(l)}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
    </EditorDrawer>
  );
}
