"use client";

import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { useFormValidation } from "@/components/formValidation";
import type { Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import { useCreateEndpoint, type OutboundEvent } from "@/lib/api/integrations";

import { EndpointExtras, wireExtras, type ExtrasState } from "./EndpointExtras";
import { EventChoices, INPUT } from "./EventChoices";
import { EveryCallChoice } from "./EveryCallChoice";
import { FormFoot } from "@/components/formFoot";

/**
 * Register a webhook. Its events come from the catalogue and its extras from
 * `EndpointExtras`, the same controls the edit drawer uses.
 */
export function WebhookForm({
  session,
  catalogue,
  write,
  onSecret,
  onClose,
}: {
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
  const [events, setEvents] = useState<OutboundEvent[]>(["lead.created"]);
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
        {/* A persistent label, not the placeholder alone (WCAG 3.3.2): the placeholder
            disappears the moment somebody types. */}
        <div>
          <label className="block">
            <span className={FIELD_LABEL}>Where should we send them?</span>
            <input
              {...valid.field("url", "Enter the web address to send events to.")}
              required
              type="url"
              value={url}
              disabled={!write.allowed}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://your-crm.example.com/whyb"
              className={INPUT}
            />
          </label>
          {/* Outside the label, so the sentence is not part of the field's name. */}
          {valid.error("url")}
        </div>
        <EventChoices
          catalogue={catalogue}
          names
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
        {/* Last, beside the button: the form is taller than the drawer. */}
        {create.error && <ProblemNotice error={create.error} />}
        <FormFoot>
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            type="submit"
            form={formId}
            status={createFeedback.status}
            disabled={!write.allowed}
            waitingFor={events.length === 0 ? "Choose what to send first." : null}
            pendingLabel="Adding…"
            successLabel="Added"
          >
            Send to this address
          </ActionButton>
        </FormFoot>
      </form>
    </div>
  );
}
