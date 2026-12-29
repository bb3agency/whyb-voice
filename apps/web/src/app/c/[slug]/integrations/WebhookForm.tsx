"use client";

import { useId, useState } from "react";
import { ExternalLink } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import type { Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import { useCreateEndpoint, type OutboundEvent } from "@/lib/api/integrations";

import { automationOf, type Automation } from "./automations";
import { SecretNeverSeen } from "../lead-sources/IssuedSecretNotice";
import { EndpointExtras, wireExtras, type ExtrasState } from "./EndpointExtras";
import { EventChoices, INPUT } from "./EventChoices";
import { EveryCallChoice } from "./EveryCallChoice";
import { FormFoot } from "@/components/formFoot";

/**
 * Register a webhook: the client's own system, or a link of `app`'s, with where to find it. Its events come from the catalogue and its extras from
 * `EndpointExtras`, the same controls the edit drawer uses.
 */
export function WebhookForm({
  app,
  session,
  catalogue,
  write,
  onSecret,
  onClose,
}: {
  app?: Automation;
  session: Session;
  catalogue: string[];
  write: WriteAccess;
  onSecret: (made: { id: string; secret: string; url: string }) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const create = useCreateEndpoint(session);
  const createFeedback = useActionFeedback(create, { errorDisplay: "inline" });
  const [url, setUrl] = useState("");
  const valid = useFormValidation();
  const [events, setEvents] = useState<OutboundEvent[]>(app ? ["lead.created", "call.completed"] : ["lead.created"]);
  const [wrongLink, setWrongLink] = useState(false);
  // One of these services is connected by its link alone; what it is sent starts as most want it.
  const [more, setMore] = useState(!app);
  const [everyCall, setEveryCall] = useState(true);
  const [extras, setExtras] = useState<ExtrasState>({
    includeRecordingUrl: false,
    includeTranscript: false,
    includeRawTranscript: false,
  });

  return (
    <div className="space-y-3">
      <form
        id={formId}
        className="space-y-3"
        noValidate
        onSubmit={valid.onSubmit(() => {
          if (app && automationOf(url)?.kind !== app.kind) {
            setWrongLink(true);
            return;
          }
          create.mutate(
            { url, events, every_call: everyCall, auto_subscribe_new_events: false, ...wireExtras(events, extras) },
            {
              onSuccess: (data) => {
                onSecret({ id: data.id, secret: data.secret, url });
                setUrl("");
              },
            },
          );
        })}
      >
        {app ? (
          <div className="rounded-card bg-surface-muted p-4">
            <ol className="list-decimal space-y-1 pl-5 text-body text-ink">
              {app.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-meta text-ink-muted">
              <a href={app.open} target="_blank" rel="noopener noreferrer" className={SECONDARY_BUTTON_SM}>
                Open {app.name}
                <ExternalLink aria-hidden className="h-3.5 w-3.5" />
              </a>
              {app.note}
            </p>
          </div>
        ) : null}
        {/* A persistent label, not the placeholder alone (WCAG 3.3.2): the placeholder
            disappears the moment somebody types. */}
        <div>
          <label className="block">
            <span className={FIELD_LABEL}>{app ? `Your ${app.name} link` : "Where should we send them?"}</span>
            <input
              {...valid.field("url", app ? `Paste the link from ${app.name}.` : "Enter the web address to send events to.")}
              required
              type="url"
              value={url}
              disabled={!write.allowed}
              onChange={(e) => {
                setUrl(e.target.value);
                setWrongLink(false);
              }}
              aria-invalid={wrongLink || valid.message("url") ? true : undefined}
              placeholder={app ? "https://" : "https://your-crm.example.com/whyb"}
              className={INPUT}
            />
          </label>
          {/* Outside the label, so the sentence is not part of the field's name. */}
          {valid.error("url")}
          {app && wrongLink ? (
            <p role="alert" className="mt-1 text-meta text-danger">
              <span className="block">This is not a link from {app.name}.</span>
              <span className="block">For any other address, choose “Your own system”.</span>
            </p>
          ) : null}
        </div>
        {more ? (
          <>
            <EventChoices
              catalogue={catalogue}
              names={!app}
              selected={events}
              disabled={!write.allowed}
              onToggle={(event, on) =>
                setEvents((current) =>
                  on ? [...current, event] : current.filter((x) => x !== event),
                )
              }
            />
            <EveryCallChoice value={everyCall} onChange={setEveryCall} disabled={!write.allowed} />
            <EndpointExtras
              events={events}
              extras={extras}
              onChange={setExtras}
              disabled={!write.allowed}
            />
          </>
        ) : (
          <p className="flex flex-wrap items-center gap-x-3 text-body text-ink-muted">
            <span>Sends every new person and finished call.</span>
            <button type="button" className={TEXT_ACTION} onClick={() => setMore(true)}>
              Change
            </button>
          </p>
        )}
        <FormFoot busy={create.isPending} problem={
            create.error && (
              <>
                <ProblemNotice error={create.error} />
                <SecretNeverSeen error={create.error}>
                  <span className="block">In your list now? Get a new signing secret from its menu.</span>
                  <span className="block">Adding it again makes a second one.</span>
                </SecretNeverSeen>
              </>
            )
          }>
          <ActionButton variant="secondary" onClick={onClose} disabled={create.isPending}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            form={formId}
            status={createFeedback.status}
            disabled={!write.allowed}
            waitingFor={events.length === 0 ? "Choose what to send first." : null}
            pendingLabel="Adding…"
            successLabel="Added"
          >
            {app ? `Connect ${app.name}` : "Send to this address"}
          </ActionButton>
        </FormFoot>
      </form>
    </div>
  );
}
