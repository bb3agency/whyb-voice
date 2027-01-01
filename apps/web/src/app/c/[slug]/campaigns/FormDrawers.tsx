"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { CopyButton } from "@/components/interior/copy-button";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { API_BASE } from "@/lib/api/client";
import { useRotateLeadSourceSecret, useSetLeadSourceMapping } from "@/lib/api/leadSources";
import type { FormFields, LinkedForm } from "@/lib/api/linkedForms";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormReads } from "./FormReads";
import { formName } from "./formParts";

/** Which field of a linked form is the phone, the name and "May we call?". */
export function FormFieldsDrawer({ form, onClose }: { campaignId: string; form: LinkedForm; onClose: () => void }) {
  const { session } = useClientRealm();
  const save = useSetLeadSourceMapping(session);
  const saving = useActionFeedback(save, { errorDisplay: "inline", successToast: "Saved" });
  const [fields, setFields] = useState<FormFields>(form.mapping as FormFields);
  const changed = JSON.stringify(fields) !== JSON.stringify(form.mapping);
  const mapping = Object.fromEntries(Object.entries(fields).filter((pair): pair is [string, string] => Boolean(pair[1])));
  return (
    <Drawer
      open
      onClose={onClose}
      title="What it reads"
      description={formName(form)}
      initialFocus="container"
      busy={save.isPending}
      dirty={changed}
      footer={
        <>
          {save.error ? (
            <div className="basis-full">
              <ProblemNotice error={save.error} />
            </div>
          ) : null}
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            disabled={!changed || !fields.phone}
            status={saving.status}
            onClick={() => save.mutate({ webhookId: form.id, mapping }, { onSuccess: onClose })}
          >
            Save
          </ActionButton>
        </>
      }
    >
      <FormReads columns={form.fields} fields={fields} onChange={setFields} />
    </Drawer>
  );
}

/** How long the old address still works, so that nobody is lost while the new one is pasted. */
const OLD_WORKS_MINUTES = 60;

/** A new address for a website form, shown once. */
export function NewAddressDrawer({ form, onClose }: { form: LinkedForm; onClose: () => void }) {
  const { session } = useClientRealm();
  const rotate = useRotateLeadSourceSecret(session);
  const making = useActionFeedback(rotate, { errorDisplay: "inline" });
  const [copied, setCopied] = useState(false);
  const made = rotate.data?.push_path ?? null;
  const address = made ? `${API_BASE}${made}` : "";
  useUnsavedGuard(made !== null && !copied);
  return (
    <Drawer
      open
      onClose={onClose}
      title="A new address"
      description={formName(form)}
      initialFocus="container"
      busy={rotate.isPending}
      dirty={made !== null && !copied}
      footer={
        made ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            {rotate.error ? (
              <div className="basis-full">
                <ProblemNotice error={rotate.error} />
              </div>
            ) : null}
            <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <ActionButton
              status={making.status}
              pendingLabel="Making it"
              onClick={() => rotate.mutate({ webhookId: form.id, graceMinutes: OLD_WORKS_MINUTES })}
            >
              Get a new address
            </ActionButton>
          </>
        )
      }
    >
      {made ? (
        <div className="space-y-3">
          <p className="text-body font-semibold text-ink">Copy it now. We will not show it again.</p>
          <div
            onCopy={() => setCopied(true)}
            onClickCapture={(event) => (event.target as Element).closest("button") && setCopied(true)}
            className="flex items-center justify-between gap-2 rounded-xl bg-app py-1.5 pl-3.5 pr-1.5"
          >
            <span className="min-w-0 truncate font-mono text-meta text-ink-muted">{address}</span>
            <CopyButton value={address} label="Copy address" />
          </div>
          <p className="text-meta text-ink-muted">Paste it in your form. The old one works for one more hour.</p>
        </div>
      ) : (
        <p className="text-body text-ink">Your form keeps working with the old one for an hour after this.</p>
      )}
    </Drawer>
  );
}
