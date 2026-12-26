"use client";

import { Webhook } from "lucide-react";

import { ActionButton } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { IconTile } from "@/components/console/iconTile";
import { InfoTip } from "@/components/console/infoTip";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_DANGER_LOOK } from "@/components/console/section";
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
import { INTEGRATION_ACCOUNTS } from "./anchors";
import { automationOf } from "./automations";
import { destinationName } from "./destinationName";

/** On a phone the rest of a row stands under its name, past the icon. */
const UNDER_NAME = "max-sm:pl-13!";

/** A sheet whose Google account is gone: nothing reaches it. */
export const unlinked = (endpoint: Endpoint) =>
  endpoint.active && endpoint.kind === SHEET_KIND && !endpoint.secret_fingerprint;

/** What signs or carries its deliveries: which secret for a webhook, whether an account is
 *  attached for a sheet or a CRM. */
function Connection({ endpoint }: { endpoint: Endpoint }) {
  if (!endpoint.active) return null;
  const app = automationOf(endpoint.url);
  // What it does with them is chosen over there, not here.
  if (app) return <p className="text-meta font-normal text-ink-muted">What happens next is set in {app.name}</p>;
  const line =
    endpoint.kind === LEADSQUARED_KIND
      ? endpoint.secret_fingerprint
        ? "Its keys are saved"
        : "Its keys are gone. Add it again, then stop this one."
      : endpoint.kind !== SHEET_KIND
        ? "Signed, so you know it is us"
        : endpoint.secret_fingerprint
          ? "Google is connected"
          : "Nothing is sent. Connect Google Sheets and it carries on.";
  return (
    <p className="text-meta font-normal text-ink-muted">
      {line}
      {endpoint.kind !== SHEET_KIND && endpoint.kind !== LEADSQUARED_KIND ? (
        <InfoTip label={`the signing secret of ${endpoint.url ?? "this destination"}`} afterWords>
          <p>{`Your developer checks it with the signing secret ${endpoint.secret_fingerprint ?? "not known"}.`}</p>
        </InfoTip>
      ) : null}
      {endpoint.previous_secret_expires_at && (
        <span className="block">The old secret works until {formatIST(endpoint.previous_secret_expires_at)}</span>
      )}
    </p>
  );
}

/**
 * Every destination this account has registered, and the one thing you can do to each.
 *
 * "Stop sending events" stays a visible row button rather than a menu item: it ends a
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
  /** `someMenu`: a row in the list has a menu, so rows without one keep its width and every row's
   *  buttons share their edges. */
  const columnsFor = (someMenu: boolean): DataColumn<Endpoint>[] => [
    {
      id: "url",
      header: "Destination",
      cell: (endpoint) => (
        <div
          ref={endpoint.id === fresh ? rowRef : undefined}
          tabIndex={endpoint.id === fresh ? -1 : undefined}
          className="flex min-w-0 items-start gap-3 sm:min-w-60"
        >
          <IconTile
            service={endpoint.kind === SHEET_KIND ? "google_sheets" : (automationOf(endpoint.url)?.kind ?? null)}
            icon={Webhook}
          />
          <div className="min-w-0 space-y-1">
            {endpoint.kind === SHEET_KIND && endpoint.url ? (
              <p className="text-body [overflow-wrap:anywhere]">
                <SheetLink id={endpoint.url} name={endpoint.name ?? "Google Sheet"} />
              </p>
            ) : automationOf(endpoint.url) ? (
              <p className="text-body font-semibold text-ink">{destinationName(endpoint)}</p>
            ) : (
              <p className="font-mono text-meta text-ink">
                {endpoint.url ? <WrapAddress kind="web">{endpoint.url}</WrapAddress> : destinationName(endpoint)}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-normal empty:hidden">
              {endpoint.kind === SHEET_KIND && <span className="text-meta text-ink-muted">{endpoint.worksheet ? `${endpoint.worksheet} tab` : "Google Sheet"}</span>}
              {endpoint.kind === LEADSQUARED_KIND && (
                <span className="text-meta text-ink-muted">LeadSquared</span>
              )}
              {!endpoint.active && <StatusPill>Off</StatusPill>}
              {/* A sheet with no Google credential fails every delivery. */}
              {unlinked(endpoint) && <StatusPill tone="stop">Not connected</StatusPill>}
              {endpoint.active && endpoint.paused_at ? <StatusPill tone="warn">Paused</StatusPill> : null}
            </div>
            <Connection endpoint={endpoint} />
            {endpoint.active && endpoint.pause_reason === "key_maker_left" ? (
              <p className="text-meta font-normal text-ink-muted">
                <span className="block">Set up by somebody who left your team. Nothing is sent.</span>
                <span className="block">To send again, press Resume in Recent deliveries.</span>
              </p>
            ) : null}
            {saved?.id === endpoint.id ? <SavedTick at={saved.at} /> : null}
          </div>
        </div>
      ),
    },
    {
      id: "events",
      header: "Sends",
      hideBelow: "md",
      card: "block",
      className: UNDER_NAME,
      cell: (endpoint) => (
        <span className="text-meta text-ink-muted">
          {endpoint.events.map((name) => eventLabel(name) ?? name).join(", ")}
          <span className="block [overflow-wrap:anywhere]">
            {endpoint.every_call
              ? "for every call and lead"
              : endpoint.chosen_by?.length
                ? `only for ${namesOf(endpoint.chosen_by)}`
                : "for no campaign or line yet"}
          </span>
          {endpoint.include_raw_phone && <span className="block">with full phone numbers</span>}
        </span>
      ),
    },
    {
      id: "action",
      header: "Action",
      align: "right",
      card: "block",
      className: UNDER_NAME,
      cell: (endpoint) =>
        endpoint.active ? (
          // These open a dialog; while a stop or a new secret is being sent, the dialog's own
          // button spins and these hold (native `disabled`, the held-secondary case).
          <div
            className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:justify-end sm:gap-x-4 ${unlinked(endpoint) ? "" : "xl:flex-nowrap"}`}
          >
            {/* A new Google Sheets connection takes up every sheet whose own is gone, so adding
                the sheet again would write each row twice. */}
            {write.allowed && unlinked(endpoint) && (
              <a href={`#${INTEGRATION_ACCOUNTS}`} className={SECONDARY_BUTTON_SM}>
                Connect Google Sheets
              </a>
            )}
            <ActionButton
              variant="secondary-sm"
              disabled={!write.allowed || busy}
              onClick={() => onEdit(endpoint)}
              aria-label={`Change what is sent to ${endpoint.url}`}
            >
              Change
            </ActionButton>
            <ActionButton
              variant="text"
              className={TEXT_DANGER_LOOK}
              disabled={!write.allowed || busy}
              onClick={() => onStop(endpoint)}
              aria-label={`Stop sending events to ${endpoint.url}`}
            >
              <span>
                Stop<span className="max-sm:hidden"> sending events</span>
              </span>
            </ActionButton>
            {endpoint.kind === "webhook" ? (
              <RowMenu
                label={endpoint.url ?? "this destination"}
                items={[
                  {
                    id: "rotate",
                    label: "New signing secret",
                    onSelect: () => onRotate(endpoint),
                    disabled: !write.allowed || busy,
                  },
                ]}
              />
            ) : someMenu ? (
              <span aria-hidden className="hidden w-8 sm:block" />
            ) : null}
          </div>
        ) : (
          // There is no re-activate route, so a stopped row says how to resume.
          <span className="text-meta text-ink-muted">Stopped. Add it again to restart.</span>
        ),
    },
  ];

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
        <DataTable
          label="Your destinations"
          rows={endpoints.data}
          columns={columnsFor(endpoints.data.some((e) => e.active && e.kind === "webhook"))}
          getRowId={(e) => e.id}
          rowClassName={(e) => (e.id === lit ? "bg-brand-soft" : "")}
        />
      ) : null}
    </div>
  );
}
