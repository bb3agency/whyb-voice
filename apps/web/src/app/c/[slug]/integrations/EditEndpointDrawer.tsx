"use client";

import { AskUs } from "@/components/askUs/AskUs";
import { useState } from "react";

import { ActionButton, useAsyncAction, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { SheetLink } from "@/components/spreadsheetField";
import { ProblemNotice } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import {
  EVENT_LABELS,
  LEADSQUARED_EVENTS,
  LEADSQUARED_KIND,
  SHEET_KIND,
  useSetEveryCall,
  useUpdateEndpoint,
  type Endpoint,
  type OutboundEvent,
} from "@/lib/api/integrations";
import { hasKey } from "@/lib/lookup";

import { namesOf } from "../agents/actions/sharing";
import { EndpointExtras, wireExtras, type ExtrasState } from "./EndpointExtras";
import { EventChoices } from "./EventChoices";
import { EveryCallChoice } from "./EveryCallChoice";

/**
 * CHANGE WHAT A DESTINATION IS SENT: its events, and for your own system the recording
 * link and transcripts. The address is shown, not editable — sending somewhere new is a
 * new destination, which issues its own secret behind its emailed code.
 *
 * Opens on what the endpoint holds now, so pressing Save with nothing changed changes
 * nothing. A spreadsheet takes events only: it writes a row, never a recording or a
 * transcript.
 */
export function EditEndpointDrawer({
  endpoint,
  catalogue,
  session,
  write,
  onSaved,
  onClose,
}: {
  endpoint: Endpoint;
  catalogue: string[];
  session: Session;
  write: WriteAccess;
  /** Saved: the drawer closes, and the destination's own row says so. */
  onSaved: () => void;
  onClose: () => void;
}) {
  const update = useUpdateEndpoint(session);
  const setEvery = useSetEveryCall(session);
  useActionFeedback(update, { errorDisplay: "inline" });
  useActionFeedback(setEvery, { errorDisplay: "inline" });
  const chosenBy = endpoint.chosen_by ?? [];
  const sheet = endpoint.kind === SHEET_KIND;
  const crm = endpoint.kind === LEADSQUARED_KIND;
  // Only a signed webhook carries recordings and transcripts; a sheet and LeadSquared take events.
  const eventsOnly = sheet || crm;
  const [events, setEvents] = useState<OutboundEvent[]>(
    endpoint.events.filter((name): name is OutboundEvent => hasKey(EVENT_LABELS, name)),
  );
  // Full phone numbers are switched on with our team; here they can only be switched off.
  const [rawPhone, setRawPhone] = useState(endpoint.include_raw_phone);
  const [extras, setExtras] = useState<ExtrasState>({
    includeRecordingUrl: endpoint.include_recording_url,
    includeTranscript: endpoint.include_transcript,
    includeRawTranscript: endpoint.include_raw_transcript,
  });
  const [everyCall, setEveryCall] = useState(endpoint.every_call);
  // A sheet cannot carry the recording link, so the one event that exists to send it is
  // not offered for one.
  const offered = crm
    ? catalogue.filter((name) => (LEADSQUARED_EVENTS as readonly string[]).includes(name))
    : sheet
      ? catalogue.filter((name) => name !== "call.recording_ready")
      : catalogue;

  const save = useAsyncAction(
    async () => {
      await update.mutateAsync({
        endpointId: endpoint.id,
        change: {
          ...(eventsOnly
            ? {
                events,
                include_recording_url: false,
                include_transcript: false,
                include_raw_transcript: false,
              }
            : { events, ...wireExtras(events, extras) }),
          // Sent only to switch it off; left out, the server keeps it as it is.
          ...(endpoint.include_raw_phone && !rawPhone ? { include_raw_phone: false } : {}),
        },
      });
      if (everyCall !== endpoint.every_call) await setEvery.mutateAsync({ endpointId: endpoint.id, everyCall });
      onSaved();
      onClose();
    },
    { errorDisplay: "inline" },
  );

  return (
    <Drawer
      open
      onClose={onClose}
      busy={save.status === "pending"}
      title="Change what is sent"
      width="md"
      footer={
        <>
          {save.error != null && (
            <div className="max-h-[40dvh] basis-full overflow-y-auto">
              <ProblemNotice error={save.error} />
            </div>
          )}
          <ActionButton variant="secondary" onClick={onClose} disabled={save.status === "pending"}>
            Cancel
          </ActionButton>
          <ActionButton
            type="button"
            status={save.status}
            disabled={!write.allowed || events.length === 0}
            pendingLabel="Saving…"
            successLabel="Saved"
            onClick={() => save.run()}
          >
            Save
          </ActionButton>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-body text-ink-muted">
          {sheet ? "Your spreadsheet" : crm ? "Your LeadSquared at" : "Your system at"}{" "}
          {sheet && endpoint.url ? (
            <SheetLink id={endpoint.url} name={endpoint.name ?? "Google Sheet"} />
          ) : (
            <span className="break-all font-mono text-ink">{endpoint.url}</span>
          )}
        </p>
        <EventChoices
          catalogue={offered}
          names={!eventsOnly}
          selected={events}
          disabled={!write.allowed}
          onToggle={(event, on) =>
            setEvents((current) =>
              on ? [...current, event] : current.filter((x) => x !== event),
            )
          }
        />
        {events.length === 0 && (
          <p className="text-meta text-warn">
            Choose at least one, or stop this destination.
          </p>
        )}
        <EveryCallChoice value={everyCall} onChange={setEveryCall} disabled={!write.allowed} />
        {chosenBy.length > 0 && (
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">Chosen by {namesOf(chosenBy)}.</p>
        )}
        {endpoint.include_raw_phone && (
          <label className="flex items-start gap-2 text-body">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={rawPhone}
              disabled={!write.allowed}
              onChange={(e) => setRawPhone(e.target.checked)}
            />
            <span className="text-ink-muted">
              Full phone numbers
              <span className="block text-meta text-ink-faint">
                {rawPhone
                  ? "Untick to send numbers masked from now on."
                  : "Numbers go masked, even on resends. You can ask us to undo."}
              </span>
            </span>
          </label>
        )}
        {!eventsOnly && !endpoint.include_raw_phone && (
          <p className="text-meta text-ink-muted">
            Phone numbers go masked.{" "}
            <AskUs session={session} kind="full_numbers" subject={endpoint.id}>
              Ask us for full numbers
            </AskUs>
          </p>
        )}
        {!eventsOnly && (
          <EndpointExtras
            events={events}
            extras={extras}
            onChange={setExtras}
            disabled={!write.allowed}
          />
        )}
      </div>
    </Drawer>
  );
}
