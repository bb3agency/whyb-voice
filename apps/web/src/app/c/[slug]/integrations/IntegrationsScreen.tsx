"use client";

import { Code, Plus, Send } from "lucide-react";
import { useEffect, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowCards } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { LinkRow } from "@/components/console/linkRows";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { useActAccess, useOwnAccess, useWriteAccess } from "@/lib/api/hooks";
import {
  LEADSQUARED_KIND,
  SHEET_KIND,
  useDeactivateEndpoint,
  useDeliveries,
  useDeliveryPayload,
  useEndpointOptions,
  useEndpoints,
  useResendDelivery,
  useRotateEndpointSecret,
  type Endpoint,
  type SecretRotation,
} from "@/lib/api/integrations";
import { useClientRealm } from "@/lib/api/session";
import { useWhatsApp } from "@/lib/api/whatsapp";

import { RowValue } from "@/components/console/rowValue";
import { useOwnWords } from "@/lib/api/ownWords";
import { FoldSection, NOT_LOADED, openFold } from "../campaigns/FoldSection";
import { CopyRow } from "../lead-sources/IssuedSecretNotice";
import { AddDestinationDrawer, type DestinationKind } from "./AddDestinationDrawer";
import { SEND_RESULTS } from "./anchors";
import { AutomationBoxes } from "./AutomationBoxes";
import { automationOf } from "./automations";
import { ConnectedAccounts } from "./ConnectedAccounts";
import { DeliveryLog } from "./DeliveryLog";
import { EditEndpointDrawer } from "./EditEndpointDrawer";
import { EndpointList, unlinked } from "./EndpointList";
import { OnceDrawer } from "./OnceDrawer";
import { PlaceChoices } from "./PlaceChoices";
import { SectionBoundary } from "./SectionBoundary";
import { SharedSetups } from "./SharedSetups";
import { useIntegrationsCopilot } from "./copilot";
import { destinationName } from "./destinationName";

/**
 * The account's connections (D-700: the accounts agents act in during calls) and outbound
 * sync (D-23) with its delivery log (SURFACES §2b).
 *
 * PRIMARY JOB: send leads and call results to the client's own system, and see that they
 * arrive. The destinations are rows; adding one opens a drawer, so the list stays the
 * screen. What stays here is the state the panels share: which endpoint is being
 * stopped, which delivered body is open.
 *
 * **The signing secret appears once**, in the drawer's success step, and is never
 * re-fetchable: a settings page that re-displays a shared secret turns every screenshot
 * into a key disclosure. The list shows a fingerprint so two endpoints can be told apart.
 *
 * The accounts are boxes, and everything else is the rows of one card (D-1205): what agents do with
 * the accounts on calls, where results go, WhatsApp, messages to callers, keys, and what was sent.
 *
 * No `<h1>`: the shell prints "Integrations".
 */
export function IntegrationsScreen() {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const endpoints = useEndpoints(session);
  const deliveries = useDeliveries(session);
  const deactivate = useDeactivateEndpoint(session);
  // The dialog shows the refusal while open, the notice above the list after it closes.
  const deactivateFeedback = useActionFeedback(deactivate, { errorDisplay: "inline" });
  const options = useEndpointOptions(session);
  const write = useWriteAccess(session, "org:manage", "change these connections");
  // Where this business's leads and calls are sent is the client's own to add or change.
  const send = useOwnAccess(session, "org:manage", "change where results go");
  // Accounts and keys are the owner's to connect (`integrations.connect`), even when a
  // view-as operator may manage where events go.
  const connect = useActAccess(session, "org:manage", "integrations.connect", "connect or remove an account");
  const [adding, setAdding] = useState<DestinationKind | null>(null);
  // From the page's one general button: only then the drawer asks which place.
  const [asking, setAsking] = useState(false);
  const addTo = (kind: DestinationKind) => {
    setAsking(false);
    setAdding(kind);
  };
  // The one just added: its row is brought into view and lit for a moment.
  const [fresh, setFresh] = useState<string | null>(null);
  // While an account needs reconnecting, that is the page's one filled button.
  const [broken, setBroken] = useState(false);
  const signedOut = useWhatsApp(session).data?.accounts.some((a) => a.status !== "disconnected" && a.token_state === "invalid");
  const [stopping, setStopping] = useState<Endpoint | null>(null);
  const [editing, setEditing] = useState<Endpoint | null>(null);
  const [saved, setSaved] = useState<{ id: string; at: number } | null>(null);
  // A new signing secret: which endpoint is being asked about, then the secret, shown once.
  const rotate = useRotateEndpointSecret(session);
  const rotateFeedback = useActionFeedback(rotate, { errorDisplay: "inline" });
  const [rotating, setRotating] = useState<Endpoint | null>(null);
  const [issued, setIssued] = useState<SecretRotation | null>(null);
  // "Send again" on a delivery that finally failed. The row says it was sent; a refusal shows
  // above the log.
  const resend = useResendDelivery(session);
  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });

  /**
   * Opening a delivered body is gated on reading RAW call data, not on managing the
   * integration: the body can carry the unredacted transcript, so the column exists only
   * for a reader the server would serve.
   */
  const payloadAccess = useWriteAccess(session, "calls:read_raw", "open a delivered payload");
  const mayReadPayload = payloadAccess.allowed;
  const [openPayload, setOpenPayload] = useState<string | null>(null);
  const payload = useDeliveryPayload(session);
  // The body's own panel shows a refusal in place of the body, so nothing toasts.
  const payloadFeedback = useActionFeedback(payload, { errorDisplay: "inline" });

  useIntegrationsCopilot({ endpoints, deliveries, options, write: send, mayReadPayload });

  /** Each open asks again, so every look at a raw body is audited server-side. */
  const togglePayload = (deliveryId: string) => {
    payload.reset();
    if (openPayload === deliveryId) {
      setOpenPayload(null);
      return;
    }
    setOpenPayload(deliveryId);
    payload.mutate(deliveryId);
  };

  // Both forms are built from the options read: no answer, no forms.
  const mayAdd = send.allowed && options.data !== undefined;
  const live = endpoints.data?.filter((endpoint) => endpoint.active) ?? [];
  const paused = live.filter((endpoint) => endpoint.paused_at).length;
  const cutOff = live.some(unlinked);

  /* A link to a part of this page (`#keys`, `#whatsapp`), here or in a drawer over it, opens the row
     it names. The browser's own jump finds the row and leaves it folded. */
  useEffect(() => {
    const show = (id: string) => {
      if (!id) return;
      openFold(id);
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: "start" }));
    };
    const pressed = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.hash && link.pathname === window.location.pathname) show(link.hash.slice(1));
    };
    const moved = () => show(window.location.hash.slice(1));
    document.addEventListener("click", pressed);
    window.addEventListener("hashchange", moved);
    return () => {
      document.removeEventListener("click", pressed);
      window.removeEventListener("hashchange", moved);
    };
  }, []);

  return (
    <PageStack>
      <PageTop
        actions={
          <button
            type="button"
            onClick={() => {
              setAsking(true);
              setAdding("sheet");
            }}
            disabled={!mayAdd}
            title={send.reason ?? undefined}
            className={broken || signedOut ? SECONDARY_BUTTON : PRIMARY_BUTTON}
          >
            <Plus aria-hidden className="h-4 w-4" />
            Send results somewhere
          </button>
        }
      />
      <RestrictionNote reason={write.reason} />

      {/* One note: a reader who may change nothing needs no second one about accounts. */}
      {write.allowed && <RestrictionNote reason={connect.reason} />}
      <ConnectedAccounts
        session={session}
        canWrite={write.allowed}
        canConnect={connect.allowed}
        onBroken={setBroken}
        boxes={<AutomationBoxes endpoints={endpoints.data} disabled={!mayAdd} onConnect={addTo} />}
        after={
          <>
            <SectionBoundary name="your recent deliveries">
              <DeliveryLog
                deliveries={deliveries}
                payloadAccess={payloadAccess}
                mayReadPayload={mayReadPayload}
                openPayload={openPayload}
                onTogglePayload={togglePayload}
                payload={payload}
                payloadStatus={payloadFeedback.status}
                canResend={send.allowed}
                resend={resend}
                resendStatus={resendFeedback.status}
              />
            </SectionBoundary>
            {/* A page of its own, as the last row of the card. */}
            <ul data-fold-row className="border-line bg-surface">
              <LinkRow
                href={href(`/c/${session.orgSlug}/integrations/developers`)}
                icon={Code}
                place="green"
                title="For developers"
                value="API keys and webhooks"
              />
            </ul>
          </>
        }
      >
        <SectionBoundary name="what your agents use on calls">
          <SharedSetups session={session} canWrite={write.allowed} />
        </SectionBoundary>
        <SectionBoundary name="your destinations">
        <FoldSection
          id={SEND_RESULTS}
          title="Results go to"
          tone="details"
          icon={Send}
          hint={`${own.People} and call results, to a sheet or your CRM.`}
          info={<p>Each destination gets them as they happen, signed so your system knows they came from us.</p>}
          value={
            <RowValue
              chip={cutOff ? "Not connected" : paused > 0 ? `${formatCount(paused)} paused` : options.isError && !options.data ? NOT_LOADED() : null}
              tone={cutOff ? "stop" : "warn"}
            >
              {endpoints.data ? placesInWords(live) : endpoints.isLoading ? null : NOT_LOADED()}
            </RowValue>
          }
          done={live.length > 0 && !cutOff && paused === 0}
        >
          <RowCards>
          {/* §52: the forms are withheld until the options read answers, and a failed (or
              paused) read is a refusal here rather than four plausible checkboxes. */}
          {/* When the destinations failed too, their one notice speaks for both reads and
              its retry asks again for both: two identical refusals read as two faults. */}
          {!options.isLoading && (options.error || !options.data) && !endpoints.error && (
            <ProblemNotice
              what="What a destination can be sent did not load."
              error={options.error ?? new Error("The list of events did not load.")}
              onRetry={() => void options.refetch()}
            />
          )}
          {deactivate.error && !stopping && <ProblemNotice error={deactivate.error} />}
          <Panel className="py-1!">
          <EndpointList
            endpoints={endpoints}
            fresh={fresh}
            saved={saved}
            write={send}
            busy={deactivate.isPending || rotate.isPending}
            onStop={setStopping}
            onRotate={setRotating}
            onEdit={setEditing}
            onRetry={() => {
              void endpoints.refetch();
              if (options.error) void options.refetch();
            }}
          />
          {send.allowed && endpoints.data ? (
            <div className={endpoints.data.length > 0 ? "border-t border-line" : ""}>
              <PlaceChoices first={endpoints.data.length === 0} disabled={!mayAdd} onChoose={addTo} />
            </div>
          ) : null}
          </Panel>
          </RowCards>
        </FoldSection>
        </SectionBoundary>
      </ConnectedAccounts>

      {rotating && (
        <ConfirmDialog
          title="Issue a new signing secret?"
          confirmLabel="Issue a new secret"
          pendingLabel="Issuing…"
          cancelLabel="Keep the current one"
          status={rotateFeedback.status}
          error={rotate.error}
          onCancel={() => {
            rotate.reset();
            setRotating(null);
          }}
          onConfirm={() =>
            rotate.mutate(
              { endpointId: rotating.id },
              {
                onSuccess: (result) => {
                  setRotating(null);
                  setIssued(result);
                },
              },
            )
          }
        >
          <p>
            Your system at <span className="break-all font-mono text-ink">{rotating.url}</span>{" "}
            gets a new secret to check our signature with.
          </p>
          <p>Both secrets work for 24 hours. Then only the new one.</p>
        </ConfirmDialog>
      )}

      <OnceDrawer open={issued !== null} title="Your new signing secret" onSaved={() => setIssued(null)}>
        {issued && (
          <>
            <CopyRow label="Signing secret" value={issued.secret} copyLabel="Copy signing secret" />
            <p className="text-meta text-ink-muted">
              {issued.previous_secret_expires_at
                ? `Old secret works until ${formatIST(issued.previous_secret_expires_at)}. Switch before then.`
                : "The old secret has stopped. Use the new one now."}
            </p>
          </>
        )}
      </OnceDrawer>

      {editing && options.data && (
        <EditEndpointDrawer
          endpoint={editing}
          catalogue={options.data.events}
          session={session}
          write={send}
          onSaved={() => setSaved({ id: editing.id, at: Date.now() })}
          onClose={() => setEditing(null)}
        />
      )}

      {options.data && (
        <AddDestinationDrawer
          open={adding !== null}
          startWith={adding ?? undefined}
          choose={asking}
          onClose={(addedId) => {
            setAdding(null);
            setFresh(addedId ?? null);
          }}
          session={session}
          options={options.data}
          write={send}
        />
      )}

      {/* WHICH endpoint, that the feed stops at once, and what coming back costs. The
          refusal renders inside the dialog, and it closes only on success: a failed
          DELETE leaves the endpoint live. */}
      {stopping && (
        <ConfirmDialog
          title="Stop sending to this destination?"
          confirmLabel="Stop sending"
          pendingLabel="Stopping…"
          successLabel="Stopped"
          cancelLabel="Keep sending"
          status={deactivateFeedback.status}
          error={deactivate.error}
          onCancel={() => {
            deactivate.reset();
            setStopping(null);
          }}
          onConfirm={() => deactivate.mutate(stopping.id, { onSuccess: () => setStopping(null) })}
        >
          <p>
            <span className="font-semibold text-ink [overflow-wrap:anywhere]">{stopping.kind === "webhook" && !automationOf(stopping.url) ? stopping.url : destinationName(stopping)}</span> will stop
            receiving {own.people} and call results immediately.
          </p>
          <p>
            <strong className="font-semibold text-ink">This cannot be undone here.</strong>
            {/* Only a webhook has a signing secret; a sheet has none to renew, and a
                LeadSquared connection's keys are deleted with it. */}
            {stopping.kind === "webhook"
              ? automationOf(stopping.url)
                ? " Connect it again with the same link."
                : " Adding it again gives your CRM a new secret."
              : stopping.kind === LEADSQUARED_KIND
                ? " Its LeadSquared keys are deleted too."
                : " You can add it again."}
          </p>
        </ConfirmDialog>
      )}
    </PageStack>
  );
}

/** "2 sheets, 1 web address": the places by what they are. */
function placesInWords(live: readonly Endpoint[]): string {
  const of = (kind: string) => live.filter((endpoint) => endpoint.kind === kind).length;
  const [sheets, crm] = [of(SHEET_KIND), of(LEADSQUARED_KIND)];
  const apps = [...new Set(live.flatMap((endpoint) => (endpoint.kind === "webhook" ? (automationOf(endpoint.url)?.name ?? []) : [])))];
  const addresses = live.filter((endpoint) => endpoint.kind === "webhook" && !automationOf(endpoint.url)).length;
  const parts = [
    sheets > 0 ? formatCountOf(sheets, "sheet") : null,
    ...apps,
    crm > 0 ? "LeadSquared" : null,
    addresses > 0 ? `${formatCount(addresses)} web ${addresses === 1 ? "address" : "addresses"}` : null,
  ].filter((part) => part !== null);
  return parts.join(", ") || "Results stay in WHYB Voice";
}
