"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { ProblemNotice, formatCount } from "@/components/ui";
import { useBringCustomers, type CustomersAdded } from "@/lib/api/leads";
import { useClientRealm } from "@/lib/api/session";
import { useOwnWords } from "@/lib/api/ownWords";
import { counted } from "@/lib/ownWords";
import { say } from "@/lib/words/say";

import { ContactEditor } from "../campaigns/ContactEditor";
import { checkContacts, type ContactEntry } from "../campaigns/contactList";

/**
 * THE CUSTOMERS A BUSINESS ALREADY HAS (D-1306), read from a file as a campaign's list is, so an
 * agent greets a regular by name on the first call. Only the name and the number are kept; nobody
 * is called.
 */
export function BringCustomers({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session } = useClientRealm();
  const own = useOwnWords();
  const [people, setPeople] = useState<ContactEntry[]>([]);
  const [total, setTotal] = useState<CustomersAdded | null>(null);
  const bring = useBringCustomers(session);
  const bringing = useActionFeedback(bring, { errorDisplay: "inline" });
  const { ready, batch } = checkContacts(people);
  const left = ready.length - batch.contacts.length;
  const send = () =>
    bring.mutate(
      batch.contacts.map(({ phone, name }) => ({ phone, name: name ?? null })),
      {
        onSuccess: (added) => {
          const settled = new Set(batch.settles);
          setPeople((now) => now.filter((entry) => !settled.has(entry)));
          setTotal((before) => ({
            added: (before?.added ?? 0) + added.added,
            named: (before?.named ?? 0) + added.named,
            already: (before?.already ?? 0) + added.already,
            deleted: (before?.deleted ?? 0) + added.deleted,
            unreadable: (before?.unreadable ?? 0) + added.unreadable,
          }));
        },
      },
    );
  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      title={`Bring in your ${own.people}`}
      description={say("Your agents then greet them by name when they call. Nobody is called.")}
      footer={
        ready.length > 0 ? (
          <ActionButton
            status={bringing.status}
            retryable={bringing.retryable}
            pendingLabel="Bringing them in"
            successLabel="Done"
            onClick={send}
          >
            {left > 0 ? `Bring in the first ${formatCount(batch.contacts.length)}` : `Bring in ${counted(formatCount(ready.length), ready.length, own.person, own.people)}`}
          </ActionButton>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <ContactEditor entries={people} onChange={setPeople} label={`Your ${own.people}`} use="customers" />
        {left > 0 ? (
          <p className="text-meta text-ink-muted">One upload takes no more. The other {formatCount(left)} stay here for your next press.</p>
        ) : null}
        {total ? (
          <p role="status" className="text-body text-ink">
            {`${counted(formatCount(total.added), total.added, own.person, own.people)} brought in.`}
            {total.named > 0 ? ` ${formatCount(total.named)} on file got a name.` : ""}
            {total.already > 0 ? ` ${formatCount(total.already)} already on file.` : ""}
            {total.deleted > 0 ? ` ${formatCount(total.deleted)} deleted from here before, so left out.` : ""}
            {total.unreadable > 0 ? ` ${formatCount(total.unreadable)} had no number we can read.` : ""}
          </p>
        ) : null}
        {bring.error ? <ProblemNotice error={bring.error} /> : null}
      </div>
    </Drawer>
  );
}
