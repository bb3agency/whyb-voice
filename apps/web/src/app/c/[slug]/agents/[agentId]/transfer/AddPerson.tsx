"use client";

/** Somebody from the business profile put on the list, or somebody new written down there first. The
 *  new one is saved to the profile at once, and what is being changed on this page stays as it is. */

import { Plus, UserPlus } from "lucide-react";
import { useId, useState, type Ref } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { Menu, type MenuItem } from "@/components/arc/menu";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, formatPhone } from "@/components/ui";
import { useChangeProfileList, type BusinessContact } from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";
import { normalizePhone } from "@/lib/phoneNumber";

export function AddPerson({
  ref,
  contacts,
  onAdd,
  canChange,
  first = false,
}: {
  ref: Ref<HTMLButtonElement>;
  /** The people of the profile who are not on the list yet. */
  contacts: readonly BusinessContact[];
  onAdd: (contactId: string) => void;
  canChange: boolean;
  /** Nobody is on the list, so this is the page's one thing to do. */
  first?: boolean;
}) {
  const [writing, setWriting] = useState(false);
  const button = (
    <button
      ref={ref}
      type="button"
      disabled={!canChange}
      className={first ? `${PRIMARY_BUTTON} w-full @2xl:w-auto` : SECONDARY_BUTTON}
      aria-label="Add a person"
      onClick={contacts.length === 0 ? () => setWriting(true) : undefined}
    >
      <Plus aria-hidden className="size-4.25" />
      {first ? (
        "Add a person"
      ) : (
        <span>
          Add<span className="max-sm:hidden"> a person</span>
        </span>
      )}
    </button>
  );
  const items: MenuItem[] = [
    ...contacts.map((contact) => ({ id: contact.id, label: contact.label, detail: formatPhone(contact.phone_e164), onSelect: () => onAdd(contact.id) })),
    { id: "new", label: "Someone new", separated: true, icon: <UserPlus className="size-4" />, onSelect: () => setWriting(true) },
  ];
  return (
    <>
      {contacts.length === 0 ? button : <Menu label="Add a person" align={first ? "start" : "end"} trigger={button} items={items} />}
      {writing ? (
        <NewPerson
          onClose={() => setWriting(false)}
          onSaved={(id) => {
            onAdd(id);
            setWriting(false);
          }}
        />
      ) : null}
    </>
  );
}

function NewPerson({ onClose, onSaved }: { onClose: () => void; onSaved: (contactId: string) => void }) {
  const session = useClientSession();
  const formId = useId();
  const save = useChangeProfileList(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const e164 = normalizePhone(phone);
  const busy = feedback.status === "pending";
  const wrong = {
    name: tried && !name.trim() ? "Write their name." : undefined,
    phone: tried && !e164 ? "Write an Indian mobile number, 10 digits." : undefined,
  };
  return (
    <ModalDialog
      title="Add a person"
      description="They are saved to your business profile, for every agent."
      initialFocus="first-tabbable"
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" form={formId} status={feedback.status} pendingLabel="Adding…" successLabel="Added">
            Add
          </ActionButton>
        </>
      }
    >
      <form
        id={formId}
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // React hands a dialog's events on to the page's own form.
          event.stopPropagation();
          setTried(true);
          if (busy || !name.trim() || !e164) return;
          save.mutate(
            {
              section: "contacts",
              // Somebody written down already is put on the list, not written twice.
              change: (people) =>
                people.some((one) => one.phone_e164 === e164) ? people : [...people, { label: name.trim(), phone_e164: e164, note: null }],
            },
            {
              onSuccess: (profile) => {
                const saved = profile.contacts.find((one) => one.phone_e164 === e164);
                if (saved) onSaved(saved.id);
              },
            },
          );
        }}
      >
        <Field label="Name" error={wrong.name}>
          {(control) => <input {...control} className={FIELD} value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Field label="Mobile number" error={wrong.phone}>
          {(control) => (
            <input
              {...control}
              type="tel"
              className={`${FIELD} tabular-nums`}
              value={phone}
              maxLength={20}
              autoComplete="off"
              placeholder="98765 43210"
              onChange={(event) => setPhone(event.target.value)}
            />
          )}
        </Field>
        {save.error ? <ProblemNotice what="They were not added." error={save.error} /> : null}
      </form>
    </ModalDialog>
  );
}
