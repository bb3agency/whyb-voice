"use client";

/**
 * The team half of "Who hears about hot leads" (D-904, D-967): the business's own addresses
 * that hear beside the owner. Each must be confirmed once with the code sent to it, because
 * its alert carries the caller's full number. WhatsApp is offered only when the account has its
 * own WhatsApp connected, and goes out through it.
 *
 * Writes are the owner's (`org:manage`); the server's refusal is shown in its own words.
 */

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useFormValidation } from "@/components/formValidation";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD, FIELD_HINT, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import {
  useAddTeamContact,
  useRemoveTeamContact,
  useResendTeamCode,
  useTeamContacts,
  useVerifyTeamContact,
  type TeamContact,
  type TeamContacts,
} from "@/lib/api/teamAlerts";
import { templateBlanks, templateLanguageLabel, useWhatsAppTemplates } from "@/lib/api/whatsapp";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

/** What fills a WhatsApp message's blanks, in order, by how many it has. */
const FILLS: Record<number, { slots: ("name" | "phone" | "why" | "link")[]; said: string }> = {
  3: { slots: ["name", "phone", "why"], said: "the caller's name, number and why" },
  4: { slots: ["name", "phone", "why", "link"], said: "the caller's name, number, why, and a link to the call" },
};

export function TeamList({
  canWrite,
  reason,
  adding: addFirst = false,
}: {
  canWrite: boolean;
  reason: string | null;
  /** Opened to add somebody, so the form stands there at once. */
  adding?: boolean;
}) {
  const session = useClientSession();
  const contacts = useTeamContacts(session);
  const [adding, setAdding] = useState(addFirst);
  // Held by the list, not the form: the form closes on success, and "Code sent" is said
  // after it has gone.
  const add = useAddTeamContact(session);
  const addFeedback = useActionFeedback(add, { errorDisplay: "inline", successToast: (_, added) => `Code sent to ${added.address}` });
  // The person just added: the code is the next thing to type, so its box takes the focus.
  const [justAdded, setJustAdded] = useState<string | null>(null);

  if (contacts.isLoading) {
    return (
      <li className="py-4">
        <Skeleton rows={10} label="Checking your team" />
      </li>
    );
  }
  // A later read that fails keeps the list, and with it a code or an address being typed.
  if (!contacts.data) {
    return (
      <li className="py-4">
        <ProblemNotice
          error={contacts.error ?? new Error("Your team could not be read just now.")}
          what={say("Your team did not load.")}
          onRetry={() => void contacts.refetch()}
        />
      </li>
    );
  }
  const data = contacts.data;
  const room = data.contacts.length < data.max_contacts;
  return (
    <>
      {data.contacts.map((contact) => (
        <ContactRow
          key={contact.id}
          contact={contact}
          canWrite={canWrite}
          reason={reason}
          askCode={contact.id === justAdded}
        />
      ))}
      <li className="pt-4">
        {adding && room ? (
          <AddContact
            add={add}
            status={addFeedback.status}
            accounts={data.whatsapp_accounts}
            canWrite={canWrite}
            reason={reason}
            onAdded={(after) => {
              const before = new Set(data.contacts.map((c) => c.id));
              setJustAdded(after?.contacts.find((c) => !before.has(c.id))?.id ?? null);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : room ? (
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={!canWrite}
            title={reason ?? undefined}
            onClick={() => {
              if (!add.isPending) add.reset();
              setAdding(true);
            }}
          >
            Add someone from your team
          </button>
        ) : (
          <p className="text-meta text-ink-muted">The list is full. Remove someone to add another.</p>
        )}
      </li>
    </>
  );
}

function ContactRow({
  contact,
  canWrite,
  reason,
  askCode,
}: {
  contact: TeamContact;
  canWrite: boolean;
  reason: string | null;
  askCode: boolean;
}) {
  const session = useClientSession();
  const verify = useVerifyTeamContact(session);
  const resend = useResendTeamCode(session);
  const remove = useRemoveTeamContact(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: `${contact.address} removed` });
  const verifyFeedback = useActionFeedback(verify, { errorDisplay: "inline", successToast: `${contact.address} now gets the alerts` });
  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState("");
  const valid = useFormValidation();
  const codeForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (askCode) codeForm.current?.querySelector("input")?.focus();
  }, [askCode]);
  const codeField = valid.field("code", "Enter the code.");
  // One notice for the row, so it says the latest press only.
  const error = verify.error ?? resend.error;
  const unplugged = contact.channel === "whatsapp" && !contact.whatsapp_account_id;
  return (
    <li className="space-y-2 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{contact.address}</p>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-ink-muted">
            <span>{contact.channel === "whatsapp" ? "WhatsApp" : "Email"}</span>
            {!contact.verified ? (
              <StatusPill tone="warn">Waiting for the code</StatusPill>
            ) : unplugged ? (
              <StatusPill tone="stop">Its WhatsApp was disconnected</StatusPill>
            ) : (
              <StatusPill tone="ok">Gets alerts</StatusPill>
            )}
          </p>
        </div>
        <button
          type="button"
          className={TEXT_ACTION_DANGER}
          disabled={!canWrite}
          title={reason ?? undefined}
          aria-label={`Remove ${contact.address}`}
          onClick={() => {
            remove.reset();
            setRemoving(true);
          }}
        >
          Remove
        </button>
      </div>
      {!contact.verified ? (
        <form
          ref={codeForm}
          noValidate
          className="flex flex-wrap items-end gap-2"
          onSubmit={valid.onSubmit(() => {
            resend.reset();
            verifyFeedback.run({ id: contact.id, code: code.trim() });
          })}
        >
          <div>
            <label htmlFor={codeField.id} className={FIELD_LABEL}>
              Code we sent there
            </label>
            <input
              {...codeField}
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className={`${FIELD} w-32`}
              disabled={!canWrite}
            />
            {valid.error("code")}
          </div>
          <ActionButton type="submit" variant="secondary-sm" status={verifyFeedback.status} successLabel="Confirmed" disabled={!canWrite} title={reason ?? undefined}>
            Confirm
          </ActionButton>
          <ActionButton
            variant="secondary-sm"
            status={resendFeedback.status}
            successLabel="Sent"
            disabled={!canWrite}
            onClick={() => {
              verify.reset();
              resendFeedback.run(contact.id);
            }}
          >
            Send a new code
          </ActionButton>
        </form>
      ) : null}
      {error ? <ProblemNotice error={error} /> : null}
      {removing ? (
        <ConfirmDialog
          title={`Remove ${contact.address}?`}
          confirmLabel="Remove"
          pendingLabel="Removing…"
          successLabel="Removed"
          status={removeFeedback.status}
          pending={remove.isPending}
          error={remove.error}
          onCancel={() => setRemoving(false)}
          onConfirm={() => removeFeedback.run(contact.id)}
        >
          <p>They stop getting these alerts. To add them again, they need a new code.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function AddContact({
  add,
  status,
  accounts,
  canWrite,
  reason,
  onAdded,
  onCancel,
}: {
  add: ReturnType<typeof useAddTeamContact>;
  status: FeedbackStatus;
  accounts: TeamContacts["whatsapp_accounts"];
  canWrite: boolean;
  reason: string | null;
  onAdded: (after: TeamContacts | undefined) => void;
  onCancel: () => void;
}) {
  const { session, href } = useClientRealm();
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [address, setAddress] = useState("");
  useUnsavedGuard(address.trim() !== "");
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [chosen, setChosen] = useState("");
  const accountId = useId();
  const valid = useFormValidation();
  const whatsapp = channel === "whatsapp";
  const templates = useWhatsAppTemplates(session, whatsapp);
  const usable = (templates.data ?? []).filter(
    (t) => t.account_id === account && t.status === "approved" && FILLS[templateBlanks(t.body).length],
  );
  const template = usable.find((t) => t.id === chosen) ?? (usable.length === 1 ? usable[0] : undefined);
  const fill = template ? FILLS[templateBlanks(template.body).length] : undefined;
  const connect = `${href(`/c/${session.orgSlug}/integrations`)}#whatsapp`;
  const addressField = valid.field("address", whatsapp ? "Enter their WhatsApp number." : "Enter their email.");
  const messageField = valid.field("message", "Choose the message to send.");

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={valid.onSubmit(() => {
        if (whatsapp && !(template && fill)) return;
        add.mutate(
          whatsapp && template && fill
            ? {
                channel,
                address: address.trim(),
                whatsapp: {
                  account_id: account,
                  template: template.name,
                  language: template.language,
                  body_values: fill.slots,
                },
              }
            : { channel: "email", address: address.trim() },
          { onSuccess: onAdded },
        );
      })}
    >
      {accounts.length > 0 ? (
        <SegmentedControl
          label="Send by"
          fill
          options={[
            { value: "email", label: "Email" },
            { value: "whatsapp", label: "WhatsApp" },
          ]}
          value={channel}
          onValueChange={(next) => {
            valid.reset();
            add.reset();
            setAddress("");
            setChannel(next === "whatsapp" ? "whatsapp" : "email");
          }}
        />
      ) : (
        <p className={`${FIELD_HINT} flex flex-wrap items-center gap-x-3`}>
          <span>WhatsApp needs your own account.</span>
          <Link href={connect} className={TEXT_ACTION}>
            Connect WhatsApp
          </Link>
        </p>
      )}
      <div>
        <label htmlFor={addressField.id} className={FIELD_LABEL}>
          {whatsapp ? "Their WhatsApp number" : "Their email"}
        </label>
        <input
          {...addressField}
          required
          type={whatsapp ? "tel" : "email"}
          autoComplete="off"
          maxLength={254}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          className={FIELD}
          disabled={!canWrite}
        />
        {valid.error("address")}
        <span className={FIELD_HINT}>
          {whatsapp ? "With the country code, for example +91 98765 43210." : "We send it a code to confirm it."}
        </span>
      </div>
      {whatsapp ? (
        <>
          {accounts.length > 1 ? (
            <div>
              <label htmlFor={accountId} className={FIELD_LABEL}>
                Your WhatsApp account
              </label>
              <select id={accountId} value={account} onChange={(event) => setAccount(event.target.value)} className={FIELD}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {templates.error != null ? (
            <ProblemNotice error={templates.error} what="Your WhatsApp messages did not load." onRetry={() => void templates.refetch()} />
          ) : !templates.data ? (
            <Skeleton rows={1} label="Loading your WhatsApp messages" />
          ) : (
            <div>
              <label htmlFor={messageField.id} className={FIELD_LABEL}>
                Message to send
              </label>
              <select
                {...messageField}
                required
                value={template?.id ?? ""}
                onChange={(event) => setChosen(event.target.value)}
                className={FIELD}
              >
                <option value="">{usable.length === 0 ? "No message fits yet" : "Choose a message"}</option>
                {usable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {`${t.name} (${templateLanguageLabel(t.language)})`}
                  </option>
                ))}
              </select>
              {valid.error("message")}
              {template && fill ? (
                <span className={FIELD_HINT}>
                  {`"${template.body}" We fill in ${fill.said}. Their code comes as the "why".`}
                </span>
              ) : usable.length === 0 ? (
                <span className={`${FIELD_HINT} flex flex-wrap items-center gap-x-3`}>
                  <span>It needs a message Meta approved, with 3 or 4 blanks.</span>
                  <Link href={connect} className={TEXT_ACTION}>
                    Write one
                  </Link>
                </span>
              ) : null}
            </div>
          )}
        </>
      ) : null}
      {add.error ? <ProblemNotice error={add.error} /> : null}
      <div className="flex flex-wrap gap-2">
        <ActionButton type="submit" variant="primary-sm" status={status} successLabel="Code sent" disabled={!canWrite} title={reason ?? undefined}>
          Add and send code
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
