"use client";

import type { ReactNode } from "react";
import { Globe } from "lucide-react";

import { RowMenu } from "@/components/arc/menu";
import { RowEnds, RowInfo, ThingRow } from "@/components/callSentence";
import { IconTile } from "@/components/console/iconTile";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION, TEXT_ACTION_DANGER, TEXT_ACTION_SM } from "@/components/console/section";
import { SheetLink } from "@/components/spreadsheetField";
import { WrapAddress } from "@/components/wrapAddress";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST } from "@/components/ui";
import type { WriteAccess } from "@/lib/api/hooks";
import { useFreshRow } from "@/lib/useFreshRow";
import {
  LEADSQUARED_KIND,
  SHEET_KIND,
  eventLabel,
  useEndpoints,
  type Endpoint,
} from "@/lib/api/integrations";
import { StatusPill } from "@/components/console/statusPill";

import { namesOf } from "../agents/actions/sharing";
import { DELIVERIES, INTEGRATION_ACCOUNTS } from "./anchors";
import { automationOf } from "./automations";
import { destinationName } from "./destinationName";

/** A sheet whose Google account is gone: nothing reaches it. */
export const unlinked = (endpoint: Endpoint) =>
  endpoint.active && endpoint.kind === SHEET_KIND && !endpoint.secret_fingerprint;

/** What signs or carries its deliveries, behind its (i): a sentence each. */
function carriedBy(endpoint: Endpoint): string[] {
  const app = automationOf(endpoint.url);
  // What it does with them is chosen over there, not here.
  if (app) return [`What happens next is set in ${app.name}.`];
  if (endpoint.kind === LEADSQUARED_KIND) return ["Its keys are saved."];
  if (endpoint.kind === SHEET_KIND) return ["Google is connected."];
  return [
    "Signed, so your system knows it is us.",
    `Your developer checks it with the signing secret ${endpoint.secret_fingerprint ?? "not known"}.`,
  ];
}

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** "When a new lead arrives or a call finishes, only for Diwali offer". */
function sendsWords(endpoint: Endpoint): string {
  const all = endpoint.events.map((name) => lowerFirst(eventLabel(name) ?? name));
  const events = all.length > 3 ? [...all.slice(0, 2), `${all.length - 2} more`] : all;
  const when = events.length < 2 ? events.join("") : `${events.slice(0, -1).join(", ")} or ${events.at(-1)}`;
  const from = endpoint.every_call
    ? "from every campaign and line"
    : endpoint.chosen_by?.length
      ? `only for ${namesOf(endpoint.chosen_by)}`
      : "for no campaign or line yet";
  return `${when ? `When ${when}` : "Nothing"}, ${from}${endpoint.include_raw_phone ? ", with full phone numbers" : ""}`;
}

/** What stops or ends soon, in sight on the row: nothing when all is well. */
function troubleOf(endpoint: Endpoint): ReactNode {
  if (!endpoint.active) return <>Stopped. Add it again to restart.</>;
  if (unlinked(endpoint)) return <>Nothing is sent. Connect Google Sheets and it carries on.</>;
  if (endpoint.kind === LEADSQUARED_KIND && !endpoint.secret_fingerprint) return <>Its keys are gone. Add it again, then stop this one.</>;
  if (endpoint.paused_at) {
    return (
      <>
        {endpoint.pause_reason === "key_maker_left" ? "Set up by somebody who left your team. Nothing is sent." : "It failed for three days. Nothing is lost."}{" "}
        <a href={`#${DELIVERIES}`} className={`${TEXT_ACTION_SM} -mx-2 -my-1.5`}>
          Resume it
        </a>
      </>
    );
  }
  if (endpoint.previous_secret_expires_at) return <>The old secret works until {formatIST(endpoint.previous_secret_expires_at)}.</>;
  return null;
}

function Destination({
  endpoint,
  rowRef,
  lit,
  saved,
  held,
  mayChange,
  onStop,
  onRotate,
  onEdit,
}: {
  endpoint: Endpoint;
  rowRef: ReturnType<typeof useFreshRow>["rowRef"] | undefined;
  lit: boolean;
  /** When it was just changed. */
  saved: number | null;
  /** A stop or a new secret is being sent, or this reader may not change it. */
  held: boolean;
  mayChange: boolean;
  onStop: () => void;
  onRotate: () => void;
  onEdit: () => void;
}) {
  const app = automationOf(endpoint.url);
  const sheet = endpoint.kind === SHEET_KIND;
  const own = !sheet && !app && endpoint.kind !== LEADSQUARED_KIND;
  const name = sheet ? (endpoint.name ?? "Google Sheet") : destinationName(endpoint);
  const trouble = troubleOf(endpoint);
  return (
    <ThingRow
      className={lit ? "bg-brand-soft" : ""}
      mark={<IconTile service={sheet ? "google_sheets" : (app?.kind ?? null)} icon={Globe} className="h-9! w-9!" />}
      endBelow
      end={
        endpoint.active ? (
          <RowEnds>
            {/* A new Google Sheets connection takes up every sheet whose own is gone, so adding
                the sheet again would write each row twice. */}
            {mayChange && unlinked(endpoint) ? (
              <a href={`#${INTEGRATION_ACCOUNTS}`} className={SECONDARY_BUTTON_SM}>
                Connect Google Sheets
              </a>
            ) : null}
            {/* These open a dialog; while it sends, its own button spins and these hold. */}
            <button type="button" className={TEXT_ACTION} disabled={held} onClick={onEdit} aria-label={`Change what is sent to ${endpoint.url}`}>
              Change
            </button>
            {/* In sight rather than in the menu: it ends the lead feed at once and cannot be undone here. */}
            <button type="button" className={TEXT_ACTION_DANGER} disabled={held} onClick={onStop} aria-label={`Stop sending events to ${endpoint.url}`}>
              Stop
            </button>
            {endpoint.kind === "webhook" ? (
              <RowMenu
                label={endpoint.url ?? "this destination"}
                items={[{ id: "rotate", label: "New signing secret", onSelect: onRotate, disabled: held }]}
              />
            ) : null}
          </RowEnds>
        ) : null
      }
    >
      <div ref={rowRef} tabIndex={rowRef ? -1 : undefined} className="outline-none">
        {sheet && endpoint.url ? <SheetLink id={endpoint.url} name={name} /> : <b className="font-semibold text-ink">{own ? "Your own system" : name}</b>}{" "}
        <span className="text-ink-muted">
          {sheet ? (endpoint.worksheet ? `${endpoint.worksheet} tab` : null) : own && endpoint.url ? <WrapAddress kind="web">{endpoint.url.replace(/^https?:\/\//, "")}</WrapAddress> : null}
        </span>{" "}
        {!endpoint.active ? <StatusPill>Off</StatusPill> : null}
        {/* A sheet with no Google credential fails every delivery. */}
        {unlinked(endpoint) ? <StatusPill tone="stop">Not connected</StatusPill> : null}
        {endpoint.active && endpoint.paused_at ? <StatusPill tone="warn">Paused</StatusPill> : null}
        {endpoint.active && !trouble ? (
          <RowInfo about={`what is sent to ${endpoint.url ?? name}`}>
            {carriedBy(endpoint).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </RowInfo>
        ) : null}
        {endpoint.active ? <span className="mt-0.5 block text-meta text-ink-muted">{sendsWords(endpoint)}</span> : null}
        {trouble ? <span className="mt-0.5 block text-meta text-ink">{trouble}</span> : null}
        {saved !== null ? <SavedTick at={saved} /> : null}
      </div>
    </ThingRow>
  );
}

/**
 * Every destination this account has registered, and the one thing you can do to each.
 *
 * "Stop" stays a visible word on the row rather than a menu item: it ends a
 * client's lead feed immediately and cannot be undone here, and a high-consequence
 * control is never tucked away (UX-DOCTRINE §3). Its confirmation carries the cost. A new signing
 * secret, which few ever need, is behind the row's menu.
 *
 * §52: a failed read AND a paused one (offline: not loading, no error, no data) are both
 * refused here, never shown as "No endpoints yet".
 */
export function EndpointList({
  endpoints,
  fresh = null,
  saved = null,
  write,
  busy,
  onStop,
  onRotate,
  onEdit,
  onRetry,
}: {
  endpoints: ReturnType<typeof useEndpoints>;
  /** The id of the one just added: its row takes focus and is lit for a moment. */
  fresh?: string | null;
  /** The one just changed, and when: its row says so. */
  saved?: { id: string; at: number } | null;
  write: WriteAccess;
  busy: boolean;
  onStop: (endpoint: Endpoint) => void;
  /** Offer a new signing secret for an active webhook (not a sheet, which has none). */
  onRotate: (endpoint: Endpoint) => void;
  /** Change the events and extras of an active destination. */
  onEdit: (endpoint: Endpoint) => void;
  /** The failed read's retry; defaults to asking for the destinations again. */
  onRetry?: () => void;
}) {
  const { rowRef, lit } = useFreshRow(fresh, endpoints.data);
  return (
    <div>
      {endpoints.isLoading ? (
        <Skeleton rows={2} />
      ) : endpoints.error || !endpoints.data ? (
        <ProblemNotice
          what="Your destinations did not load."
          error={endpoints.error ?? new Error("Your destinations did not load.")}
          onRetry={onRetry ?? (() => void endpoints.refetch())}
        />
      ) : endpoints.data.length ? (
        <ul aria-label="Your destinations" className="divide-y divide-line">
          {endpoints.data.map((endpoint) => (
            <Destination
              key={endpoint.id}
              endpoint={endpoint}
              rowRef={endpoint.id === fresh ? rowRef : undefined}
              lit={endpoint.id === lit}
              saved={saved?.id === endpoint.id ? saved.at : null}
              held={!write.allowed || busy}
              mayChange={write.allowed}
              onStop={() => onStop(endpoint)}
              onRotate={() => onRotate(endpoint)}
              onEdit={() => onEdit(endpoint)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
