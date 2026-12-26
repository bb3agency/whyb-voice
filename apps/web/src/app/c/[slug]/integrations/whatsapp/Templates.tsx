"use client";

/**
 * The connected WhatsApp account's message templates: WHYB Voice's standard ones, each in the
 * languages it is written in, and the owner's own (D-784).
 *
 * Every in-call WhatsApp is a template, and Meta reviews each one before it can be sent, in
 * "up to 24 hours". The list says each template's state in words; `MessageEditor` changes one or
 * writes a new one.
 */

import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ListCard } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { MessagePreview } from "@/components/whatsapp/MessagePreview";
import { Why } from "@/components/why";
import type { Session } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";
import { detailsOf, draftOf } from "@/lib/whatsappMessage";
import {
  PURPOSE_LABELS,
  TEMPLATE_REVIEW_HOURS,
  rejectionReason,
  templateLanguageLabel,
  templateState,
  useCreateTemplate,
  useFinishWhatsApp,
  useWhatsAppTemplates,
  type WhatsAppAccount,
  type WhatsAppTemplate,
} from "@/lib/api/whatsapp";

import { EditMessage, NewMessage } from "./MessageEditor";

/** One message in the languages it was written in. */
type MessageGroup = { key: string; templates: WhatsAppTemplate[] };

function grouped(templates: readonly WhatsAppTemplate[]): MessageGroup[] {
  const groups = new Map<string, MessageGroup>();
  for (const t of templates) {
    // One of ours sent again after a deletion has a new name in that language only.
    const key = t.origin === "whyb" && t.purpose ? t.purpose : `${t.origin}:${t.name}`;
    const group = groups.get(key);
    if (group) group.templates.push(t);
    else groups.set(key, { key, templates: [t] });
  }
  return [...groups.values()];
}

/** The states the owner has to act on, so they are never folded away. */
const NEEDS_OWNER = new Set(["rejected", "paused", "disabled", "submit_failed"]);

function titleOf(t: WhatsAppTemplate): string {
  return lookup(PURPOSE_LABELS, t.purpose) ?? t.name.replaceAll("_", " ");
}

export function Templates({
  session,
  account,
  canWrite,
}: {
  session: Session;
  account: WhatsAppAccount;
  canWrite: boolean;
}) {
  const templates = useWhatsAppTemplates(session);
  const [adding, setAdding] = useState(false);
  const finish = useFinishWhatsApp(session);
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });
  // Standard templates that never reached Meta are re-submitted together by the account's
  // set-up, which does it only until every one has gone once (`accounts.finish_setup`). Any
  // other unsent template is sent again from its own row.
  const sentBySetup = (t: WhatsAppTemplate) => t.origin === "whyb" && !account.templates_submitted;
  const unsent = (templates.data ?? []).some(
    (t) => t.account_id === account.id && t.status === "submit_failed" && sentBySetup(t),
  );

  return (
    <ListCard
      title="Ready-made messages"
      info={
        <>
          <p>Chats must start with one Meta has approved.</p>
          <p>{`Meta reviews each one in up to ${TEMPLATE_REVIEW_HOURS} hours.`}</p>
        </>
      }
      end={
        <button
          type="button"
          className={TEXT_ACTION}
          disabled={!canWrite || account.status !== "connected"}
          onClick={() => setAdding(true)}
        >
          Add a message
        </button>
      }
    >
      {adding && <NewMessage session={session} account={account} onClose={() => setAdding(false)} />}
      {unsent && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line py-3">
          <p className="text-body text-ink">Some standard messages did not reach Meta.</p>
          <ActionButton
            variant="secondary-sm"
            status={finishFeedback.status}
            disabled={!canWrite}
            onClick={() => finishFeedback.run(account.id)}
            pendingLabel="Sending…"
            successLabel="Sent"
          >
            Send them again
          </ActionButton>
          {finishFeedback.error != null && (
            <div className="w-full">
              <ProblemNotice error={finishFeedback.error} />
            </div>
          )}
        </div>
      )}
      {templates.error && templates.data && (
        <div className="py-3">
          <ProblemNotice what="Your ready-made messages did not load again." error={templates.error} onRetry={() => void templates.refetch()} />
        </div>
      )}
      {templates.isPending ? (
        <div className="py-3">
          <Skeleton rows={4} />
        </div>
      ) : !templates.data ? (
        <div className="py-3">
          <ProblemNotice
            what="Your ready-made messages did not load."
            error={templates.error ?? new Error("Your ready-made messages did not load.")}
            onRetry={() => void templates.refetch()}
          />
        </div>
      ) : templates.data.filter((t) => t.account_id === account.id).length === 0 ? (
        <p className="py-3 text-body text-ink-muted">
          {account.templates_submitted
            ? "No messages yet."
            : "WHYB Voice's standard messages are on their way to Meta."}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {grouped(templates.data.filter((t) => t.account_id === account.id)).map((group) => (
            <MessageRow
              key={group.key}
              session={session}
              account={account}
              group={group}
              canWrite={canWrite && account.status === "connected"}
              sentBySetup={sentBySetup}
            />
          ))}
        </ul>
      )}
    </ListCard>
  );
}

/**
 * One message: its name, its languages and one state for them all. Opened, each language has its
 * own state and its words. A language Meta refused, paused or never got shows without opening.
 */
function MessageRow({
  session,
  account,
  group,
  canWrite,
  sentBySetup,
}: {
  session: Session;
  account: WhatsAppAccount;
  group: MessageGroup;
  canWrite: boolean;
  sentBySetup: (t: WhatsAppTemplate) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const listId = useId();
  const [first] = group.templates;
  const approved = group.templates.filter((t) => t.status === "approved").length;
  const same = group.templates.every((t) => t.status === first.status);
  const shown = open ? group.templates : group.templates.filter((t) => NEEDS_OWNER.has(t.status) || t.category_changed_to);
  const state = templateState(first.status);
  // Opened on the language that needs the owner, when one does.
  const startWith = group.templates.find((t) => NEEDS_OWNER.has(t.status)) ?? first;
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-body leading-snug text-ink [overflow-wrap:anywhere]">
          <b className="font-semibold">{titleOf(first)}</b>{" "}
          <span className="text-ink-muted">{group.templates.map((t) => templateLanguageLabel(t.language)).join(", ")}</span>{" "}
          {same ? (
            <StatusPill tone={state.tone}>{state.text}</StatusPill>
          ) : (
            <StatusPill tone="neutral">{`${approved} of ${group.templates.length} approved`}</StatusPill>
          )}
        </p>
        <span className="-mr-2 flex shrink-0 items-center gap-x-1 sm:gap-x-2 [&>*]:mx-0">
          <button
            type="button"
            className={TEXT_ACTION}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${open ? "Hide" : "Read"} ${titleOf(first)}`}
            onClick={() => setOpen((was) => !was)}
          >
            {open ? "Hide" : "Read"}
          </button>
          <button
            type="button"
            className={TEXT_ACTION}
            disabled={!canWrite}
            aria-label={`Edit ${titleOf(first)}`}
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        </span>
      </div>
      <ul id={listId} className="space-y-3">
        {shown.map((t) => (
          <LanguageRow
            key={t.id}
            session={session}
            template={t}
            // With one language the message's own row has already said its state.
            named={group.templates.length > 1}
            open={open}
            canWrite={canWrite}
            sentBySetup={sentBySetup(t)}
          />
        ))}
      </ul>
      {editing && (
        <EditMessage
          session={session}
          account={account}
          title={titleOf(first)}
          templates={group.templates}
          startWith={startWith.id}
          onClose={() => setEditing(false)}
        />
      )}
    </li>
  );
}

function LanguageRow({
  session,
  template: t,
  named,
  open,
  canWrite,
  sentBySetup,
}: {
  session: Session;
  template: WhatsAppTemplate;
  named: boolean;
  open: boolean;
  canWrite: boolean;
  sentBySetup: boolean;
}) {
  const state = templateState(t.status);
  const details = detailsOf(t);
  return (
    <li className="mt-1.5">
      {named && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink">
          {templateLanguageLabel(t.language)}
          <StatusPill tone={state.tone}>{state.text}</StatusPill>
        </p>
      )}
      {(t.status === "rejected" || t.status === "paused" || t.status === "disabled") && (
        <p className={`mt-1 text-meta ${t.status === "paused" ? "text-ink" : "text-danger"}`}>
          {rejectionReason(t.rejection_code)}
        </p>
      )}
      {t.category_changed_to && (
        <p className="mt-1 text-meta text-ink-muted">
          Meta now counts this as {t.category_changed_to.toLowerCase()}.{" "}
          <Why inline>
            Meta decides each template&rsquo;s type from its words and charges by type. You can ask
            Meta to look again in WhatsApp Manager.
          </Why>
        </p>
      )}
      {t.status === "submit_failed" && !sentBySetup && (
        <SendAgain session={session} template={t} canWrite={canWrite} />
      )}
      {open && (
        <div className="mt-2 max-w-sm">
          <MessagePreview draft={draftOf(t, details)} details={details} label={null} />
        </div>
      )}
    </li>
  );
}

/**
 * Sends a template Meta never received again, as it was written. Meta being unreachable is
 * not a refusal of the words, so nothing has to be typed again; the server takes the same
 * name back only while the stored copy is unsent (`templates.insert_template`).
 */
function SendAgain({
  session,
  template,
  canWrite,
}: {
  session: Session;
  template: WhatsAppTemplate;
  canWrite: boolean;
}) {
  const create = useCreateTemplate(session);
  const feedback = useActionFeedback(create, { errorDisplay: "inline" });
  const stillUnsent = create.data?.status === "submit_failed";
  return (
    <div className="mt-2 space-y-2">
      <ActionButton
        variant="secondary-sm"
        status={stillUnsent ? "idle" : feedback.status}
        disabled={!canWrite}
        aria-label={`Send ${titleOf(template)} to Meta again`}
        onClick={() =>
          feedback.run({
            account_id: template.account_id,
            name: template.name,
            language: template.language,
            category: template.category === "MARKETING" ? "MARKETING" : "UTILITY",
            body: template.body,
            header: template.header,
            footer: template.footer,
            button: template.button,
            variables: template.variables.map((v) => ({ label: v.label, example: v.example })),
          })
        }
        pendingLabel="Sending…"
        successLabel="Sent"
      >
        Send again
      </ActionButton>
      {stillUnsent && (
        <p role="status" className="text-meta text-warn">
          Meta did not take it. Try again in a few minutes.
        </p>
      )}
      {feedback.error != null && <ProblemNotice error={feedback.error} />}
    </div>
  );
}
