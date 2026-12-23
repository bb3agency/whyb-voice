"use client";

import { useEffect, useId, useState } from "react";
import { Webhook } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { ServiceLogo } from "@/components/console/serviceLogo";
import type { Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import type { EndpointOptions } from "@/lib/api/integrations";

import { ChoiceCards } from "@/components/console/choiceCards";
import { CopyRow } from "../lead-sources/IssuedSecretNotice";
import { FootedDrawer, useFormBusy } from "@/components/formFoot";
import { DestinationAdded, type AddedDestination } from "./DestinationAdded";
import { LeadSquaredForm } from "./LeadSquaredForm";
import { OnceDrawer } from "./OnceDrawer";
import { SheetsForm, SheetsUnavailable } from "./SheetsForm";
import { WebhookForm } from "./WebhookForm";

const KINDS = [
  { value: "webhook", label: "Your own system", hint: "Your CRM or any web address." },
  { value: "sheet", label: "A Google Sheet", hint: "A row per call or lead." },
  { value: "leadsquared", label: "LeadSquared", hint: "New leads and call results." },
] as const;

/**
 * ADD A DESTINATION: your own system (a signed webhook), a Google Sheet or LeadSquared. This
 * is the one place call results leave for a client's own tools; an agent action no longer
 * writes them after the call.
 *
 * Both forms are built from ONE read (`options`), rendered by the screen only once it has
 * answered, so neither can offer a subscription the server no longer accepts. "Sheets is
 * not available" is likewise the server's selector, never a conclusion from silence. The
 * webhook's success step is the one moment its signing secret exists in plaintext.
 */
export type DestinationKind = (typeof KINDS)[number]["value"];

/** Held while a form is being saved: another kind would take the form away, and with it the
 *  signing secret in the answer. */
function KindChoice({
  name,
  value,
  onChange,
}: {
  name: string;
  value: DestinationKind;
  onChange: (kind: DestinationKind) => void;
}) {
  const busy = useFormBusy();
  return (
    <ChoiceCards
      legend="Send results to"
      legendClassName="sr-only"
      name={name}
      value={value}
      disabled={busy}
      options={KINDS.map((option) => ({
        value: option.value,
        label: (
          <span className="flex items-center gap-2">
            {option.value === "sheet" ? (
              <ServiceLogo service="google_sheets" className="h-5 w-5" />
            ) : (
              <Webhook aria-hidden className="h-5 w-5 text-ink-muted" />
            )}
            {option.label}
          </span>
        ),
        hint: option.hint,
      }))}
      onChange={onChange}
    />
  );
}

export function AddDestinationDrawer({
  open,
  startWith = "webhook",
  onClose,
  session,
  options,
  write,
}: {
  open: boolean;
  /** The kind the drawer opens on. */
  startWith?: DestinationKind;
  /** Closed: with the id of the destination added this time, if one was. */
  onClose: (addedId?: string) => void;
  session: Session;
  options: EndpointOptions;
  write: WriteAccess;
}) {
  const name = useId();
  const [kind, setKind] = useState<DestinationKind>(startWith);
  const [secret, setSecret] = useState<string | null>(null);
  const [added, setAdded] = useState<AddedDestination | null>(null);
  useEffect(() => {
    if (open) setKind(startWith);
  }, [open, startWith]);

  if (secret) {
    return (
      <OnceDrawer
        open={open}
        title="Your signing secret"
        onSaved={() => setSecret(null)}
      >
          <CopyRow label="Signing secret" value={secret} copyLabel="Copy signing secret" />
          <p className="flex items-center gap-1 text-meta text-ink-muted">
            <span>
              Check the <code>X-Whyb-Signature</code> header on every request.
            </span>
            <InfoTip label="How to verify a delivery">
              It is the HMAC-SHA256 of <code>{"{timestamp}.{body}"}</code> using this secret.
              Reject anything older than five minutes.
            </InfoTip>
          </p>
      </OnceDrawer>
    );
  }
  const close = () => {
    setAdded(null);
    onClose(added?.id);
  };
  if (added) {
    return (
      // Its own key: the drawer that held the form or the secret asks nothing when this one closes.
      <FootedDrawer key="added" open={open} onClose={close} title="Add a destination" width="md">
        <DestinationAdded session={session} added={added} onDone={close} />
      </FootedDrawer>
    );
  }
  return (
    <FootedDrawer open={open} onClose={close} title="Add a destination" width="md">
        <div className="space-y-5">
          <KindChoice name={name} value={kind} onChange={setKind} />
          {kind === "leadsquared" ? (
            <LeadSquaredForm session={session} write={write} onAdded={setAdded} onClose={close} />
          ) : kind === "webhook" ? (
            <WebhookForm
              session={session}
              catalogue={options.events}
              write={write}
              onSecret={(made) => {
                setSecret(made.secret);
                setAdded({
                  id: made.id,
                  title: "Your system is added",
                  now: <p className="[overflow-wrap:anywhere]">New events now go to {made.url}.</p>,
                  testable: true,
                });
              }}
              onClose={close}
            />
          ) : options.sheets_delivery_available ? (
            <SheetsForm session={session} catalogue={options.events} write={write} onAdded={setAdded} onClose={close} />
          ) : (
            // The server's boolean, rendered; the words name the remediation the API's own
            // refusal names, so a client who meets both hears one story.
            <SheetsUnavailable
              headline="Google Sheets delivery is not switched on for your account."
              remediation="Send to your own system, or ask us to switch it on."
              footnote="This form appears once Sheets is on."
            />
          )}
        </div>
    </FootedDrawer>
  );
}
