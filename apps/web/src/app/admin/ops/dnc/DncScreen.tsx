"use client";

import { SavedNote } from "@/components/admin/kit";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { useMemo, useState, type ReactNode } from "react";
import { ListPlus } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { MonoValue, dncSourceCopy } from "@/app/admin/ops/opsLanguage";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Drawer } from "@/components/console/drawer";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { SearchField } from "@/components/arc/search-field";
import { CopyButton } from "@/components/interior/copy-button";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatIST,
  formatPhone,
} from "@/components/ui";
import { DNC_LIST_LIMIT } from "@/lib/api/dnc";
import {
  useFindGlobally,
  useGlobalDncList,
  useReleaseGlobally,
  useSuppressGlobally,
  type GlobalDncEntry,
} from "@/lib/api/opsDnc";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { noFill } from "@/lib/copilot/types";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { ReleaseConfirm, SuppressForm } from "./dncDrawers";

/**
 * The platform-wide do-not-call list: `dnc_list.scope='global'` rows (D-107), an absolute
 * suppression true for every tenant at once and removable by no client.
 *
 * The two directions are not symmetrical. Suppressing costs calls that would have been
 * placed; releasing re-permits dialling somebody who asked not to be dialled, for every
 * client, at the next dispatch tick. So:
 *
 * 1. There is no default state. The list stays `GlobalDncEntry[] | undefined`: a failed
 *    read is a refusal and no rows, never "nothing is suppressed" (§52).
 * 2. Each write carries its own typed word and its own `X-Confirm-Action` header, which the
 *    API binds separately — the release header names the row.
 * 3. Release is confirmed per row, in a drawer mounted for that one entry.
 * 4. The list shows numbers in full (D-436): releasing means reading the number back to the
 *    regulator or telecom operator who asked. Display is grouped (`formatPhone`); copying
 *    and searching use E.164.
 *
 * The preference-register scrub (`POST …/campaigns/{id}/preference-scrub`) is a different
 * fact — per campaign, on an access provider's DLT platform, expiring that day — and needs
 * the Registered Telemarketer relationship (R-01) this company does not hold yet;
 * `runbooks/dnc-complaint.md` §8 carries the procedure meanwhile.
 */
export function DncScreen() {
  const entries = useGlobalDncList();
  const suppress = useSuppressGlobally();
  const release = useReleaseGlobally();
  // Inline: both drawers print the refusal over their buttons, and both successes are said on
  // screen (the counts, the released note).
  const suppressFeedback = useActionFeedback(suppress, { errorDisplay: "inline" });
  const releaseFeedback = useActionFeedback(release, { errorDisplay: "inline" });
  /*
   * `ops:manage` (superadmin only), asked of `GET /v1/admin/me` so the controls disable
   * themselves with the reason. Gated on the permission alone, not on the list read:
   * suppressing a number the list could not be shown for is still right when a regulator
   * is on the phone.
   */
  const write = useAdminAccess("ops:manage", "change the platform-wide do-not-call list");
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState(false);
  const [releasingId, setReleasingId] = useState<string | null>(null);
  // The last release, acknowledged on the page: its row has left the list.
  const [released, setReleased] = useState<string | null>(null);
  // The row and its menu, which had focus, leave with a release.
  const note = useArrivalFocus<HTMLDivElement>();
  const [query, setQuery] = useState("");
  // Past the list's ceiling a miss in the filter below is no answer, so the server is asked.
  const lookup = useFindGlobally();
  // The answer and any failure are shown in place under the search, so no toast.
  const lookupFeedback = useActionFeedback(lookup, { errorDisplay: "inline" });
  const changeQuery = (next: string) => {
    setQuery(next);
    lookup.reset();
  };

  // `entries.data`, never `?? []`: "the server said none" and "the server did not answer"
  // are opposite facts about our compliance posture.
  const rows = entries.data;
  // At the endpoint's ceiling the count stops being a total (it clamps, with no offset).
  const truncated = rows !== undefined && rows.length >= DNC_LIST_LIMIT;
  const digits = query.replace(/\D/g, "");
  const shown = useMemo(
    () => (rows && digits ? rows.filter((entry) => entry.phone_e164.replace(/\D/g, "").includes(digits)) : rows),
    [rows, digits],
  );
  // A number the server found past the list's ceiling is released the same way as a listed one.
  const found = lookup.data?.entry ?? undefined;
  const releasingEntry =
    rows?.find((entry) => entry.id === releasingId) ?? (found?.id === releasingId ? found : undefined);

  /*
   * Every row is a phone number, so this declaration carries none of them and no field.
   * The two controls a field would cover are the paste box — a bulk write against every
   * client's dialler, behind a typed confirmation whose purpose is that a human read the
   * numbers — and the reason, free text where a complainant's name lands. Neither should
   * be reachable from a sentence. The counts identify nobody.
   */
  useCopilotSurface({
    route: "/admin/ops/dnc",
    title: "Do-not-call, platform-wide",
    realm: "admin",
    fields: [],
    facts: rows
      ? [
          {
            key: "entries",
            label: truncated
              ? `Entries listed (clamped at the endpoint's ceiling of ${DNC_LIST_LIMIT}, so this is not the total)`
              : "Numbers suppressed for every client",
            value: String(rows.length),
          },
          {
            key: "sources",
            label: "Where the listed entries came from",
            value:
              [...new Set(rows.map((entry) => entry.source ?? "unrecorded"))].sort().join(", ") ||
              "none",
          },
          {
            key: "removable",
            label: "Listed entries an operator may release",
            value: String(rows.filter((entry) => entry.removable).length),
          },
          {
            key: "may_write",
            label: "May this operator suppress or release a number",
            value: write.allowed ? "yes" : "no",
          },
          {
            key: "numbers_withheld",
            label: "The numbers themselves",
            value: "not sent to Pip — see the comment above this declaration",
          },
        ]
      : [
          {
            key: "list",
            label: "The platform-wide list",
            value: entries.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  const openAdding = () => {
    // The last answer belongs to the last list of numbers.
    resetIfSettled(suppress);
    setAdding(true);
  };
  const openRelease = (id: string) => {
    // The mutation is shared by every row; a refusal for one number must not greet the next.
    resetIfSettled(release);
    setReleasingId(id);
  };
  const columns = useMemo(
    () => buildColumns(write.allowed, openRelease),
    // `openRelease` only closes over stable setters and the mutation's `reset`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [write.allowed],
  );

  return (
    <PageStack>
      <PageTop
        summaryPending={entries.isLoading && "12 numbers are never called for any client."}
        summary={
          <>
            {rows ? (
              <>
                {truncated ? "At least " : null}
                <b>{formatCount(truncated ? DNC_LIST_LIMIT : rows.length)}</b>{" "}
                {!truncated && rows.length === 1 ? "number is" : "numbers are"}{" "}
                never called for any client.{" "}
              </>
            ) : entries.isLoading ? null : (
              // Said once: with the count above it, this sentence repeated it.
              "Numbers WHYB Voice never dials for any client. "
            )}
            Checked before every call, above each client&apos;s own list; no client can add or
            remove one.
          </>
        }
        actions={
          <button
            type="button"
            onClick={openAdding}
            disabled={!write.allowed}
            title={write.reason ?? undefined}
            className={PRIMARY_BUTTON}
          >
            <ListPlus aria-hidden className="h-4 w-4" />
            Suppress numbers
          </button>
        }
      />

      {!write.allowed && write.reason ? (
        <Panel>
          <RestrictionNote reason={write.reason} />
        </Panel>
      ) : null}

      <Section
        panel
        title="Suppressed for every client"
        action={
          // The page's own line has the total; this says what the search or the ceiling left of it.
          truncated ? (
            <span>{`Showing the ${formatCount(DNC_LIST_LIMIT)} most recently added`}</span>
          ) : rows && shown && digits ? (
            <span>{`${formatCount(shown.length)} of ${formatCount(rows.length)}`}</span>
          ) : undefined
        }
      >
        {released && (
          <div ref={note.ref} tabIndex={-1} className="mb-3 outline-none">
            <SavedNote>Released {released}. Every client may dial it again from the next call round.</SavedNote>
          </div>
        )}
        {entries.error != null && (
          // An operator who cannot see the list is the one most likely to assume it is empty.
          <ProblemNotice
            error={entries.error}
            what="The platform-wide list could not be read"
            note="This screen will not tell you what is suppressed, and it will not tell you nothing is. Suppressed numbers are still never called."
            onRetry={() => void entries.refetch()}
          />
        )}

        {entries.isLoading ? (
          <Skeleton rows={5} label="Loading the platform-wide list" />
        ) : !rows || !shown ? null : rows.length === 0 ? (
          <EmptyState
            align="start"
            message="No number is suppressed platform-wide."
            hint="Clients' own do-not-call lists are separate and are not shown here."
          />
        ) : (
          <>
            <div className="pb-3">
              <SearchField
                label="Find a number"
                hideLabel
                inputMode="tel"
                autoComplete="off"
                value={query}
                onValueChange={changeQuery}
                placeholder="Find a number"
                className="max-w-xs"
              />
            </div>
            {lookup.error ? (
              <div className="pb-3">
                <ProblemNotice error={lookup.error} what="The whole list could not be searched" />
              </div>
            ) : null}
            {shown.length === 0 ? (
              found ? (
                <>
                  <p className="pb-2 text-body text-ink-muted">
                    Suppressed for every client since {formatIST(found.added_at, { year: true })}.
                  </p>
                  <DataTable
                    rows={[found]}
                    columns={columns}
                    getRowId={entryId}
                    label="The number found"
                    className="-mb-2"
                  />
                </>
              ) : (
                // At the endpoint's ceiling the search ran over the newest entries only, so a miss
                // is not evidence the number is unsuppressed.
                <Missed
                  onClear={() => changeQuery("")}
                  message={
                    truncated
                      ? `Not among the ${formatCount(DNC_LIST_LIMIT)} most recently added.`
                      : "No suppressed number matches that."
                  }
                  hint={
                    !truncated
                      ? undefined
                      : lookup.data === undefined
                        ? "Older suppressions are not searched here, so this does not mean the number may be called."
                        : lookup.data.valid
                          ? "Not on the platform-wide list."
                          : "That does not read as a phone number."
                  }
                >
                  {truncated && lookup.data === undefined ? (
                    <ActionButton
                      variant="secondary"
                      status={lookupFeedback.status}
                      pendingLabel="Searching…"
                      onClick={() => lookupFeedback.run(query)}
                    >
                      Search every suppression
                    </ActionButton>
                  ) : null}
                </Missed>
              )
            ) : (
              <DataTable
                rows={shown}
                columns={columns}
                getRowId={entryId}
                label="Numbers suppressed for every client"
                partialNote={truncated ? "Sorted within the most recently added only." : undefined}
                className="-mb-2"
              />
            )}
          </>
        )}
      </Section>

      <Drawer
        open={adding}
        onClose={() => setAdding(false)}
        dirty={typed}
        title="Suppress numbers for every client"
        width="lg"
      >
        <SuppressForm
          access={write}
          mutation={suppress}
          status={suppressFeedback.status}
          onDirty={setTyped}
          onClose={() => setAdding(false)}
        />
      </Drawer>

      <Drawer
        open={releasingEntry !== undefined}
        onClose={() => setReleasingId(null)}
        title={releasingEntry ? `Release ${formatPhone(releasingEntry.phone_e164)}` : ""}
      >
        {releasingEntry && (
          <ReleaseConfirm
            key={releasingEntry.id}
            entry={releasingEntry}
            mutation={release}
            status={releaseFeedback.status}
            onCancel={() => setReleasingId(null)}
            onReleased={() => {
              setReleased(formatPhone(releasingEntry.phone_e164));
              setReleasingId(null);
              // The found number is off the list now.
              if (found?.id === releasingEntry.id) changeQuery("");
              note.arrive();
            }}
          />
        )}
      </Drawer>
    </PageStack>
  );
}

/** A search that found nothing here: what that means, the wider search, and the way back. */
function Missed({
  message,
  hint,
  onClear,
  children,
}: {
  message: string;
  hint?: string;
  onClear: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-body text-ink">{message}</p>
        {hint ? <p className="mt-1 text-meta text-ink-muted">{hint}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {children}
        <button type="button" className={TEXT_ACTION} onClick={onClear}>
          Clear search
        </button>
      </div>
    </div>
  );
}

function entryId(entry: GlobalDncEntry): string {
  return entry.id;
}

/** A source this build cannot name still shows its raw value: a suppression an operator cannot explain is one they will be asked to. */
function sourceLabel(entry: GlobalDncEntry): string {
  return entry.source ? dncSourceCopy(entry.source).label : "No source recorded";
}

/*
 * `entry.removable` does NOT gate Release. It is `is_removable()`'s answer about CLIENTS
 * and is false on every row this endpoint returns; global suppressions are removed by
 * operations, through this router. A session without `ops:manage` is not offered the
 * menu at all — a Release that 403s teaches an operator our compliance rules are a bug.
 */
function buildColumns(
  mayRelease: boolean,
  onRelease: (id: string) => void,
): DataColumn<GlobalDncEntry>[] {
  const columns: DataColumn<GlobalDncEntry>[] = [
    {
      id: "number",
      header: "Number",
      cell: (entry) => (
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5">
            <MonoValue className="whitespace-nowrap tabular-nums text-ink">
              {formatPhone(entry.phone_e164)}
            </MonoValue>
            <CopyButton value={entry.phone_e164} label={`Copy ${formatPhone(entry.phone_e164)}`} />
          </span>
          <p className="mt-0.5 text-meta text-ink-muted sm:hidden">
            {sourceLabel(entry)} · {formatIST(entry.added_at, { year: true })}
          </p>
        </div>
      ),
    },
    {
      id: "source",
      header: "Source",
      hideBelow: "sm", card: "none",
      // Told by a regulator is amber, our own decision grey: the first is answerable to someone outside.
      cell: (entry) => (
        <StatusPill tone={entry.source === "regulator" ? "warn" : "neutral"} wrap>
          {sourceLabel(entry)}
        </StatusPill>
      ),
    },
    {
      id: "added",
      header: "Added",
      hideBelow: "sm", card: "none",
      sort: { value: (entry) => entry.added_at, kind: "time", first: "desc" },
      cell: (entry) => (
        <span className="whitespace-nowrap text-meta text-ink-muted">{formatIST(entry.added_at, { year: true })}</span>
      ),
    },
  ];
  if (!mayRelease) return columns;
  return [
    ...columns,
    {
      id: "actions",
      header: "Actions",
      renderHeader: () => null,
      align: "right",
      // In a phone's card the menu stands in the title's own line: a labelled line of its own
      // made each number half as tall again.
      card: "block",
      className: "max-sm:absolute max-sm:right-1 max-sm:top-1 max-sm:pt-0!",
      cell: (entry) => (
        <RowMenu
          label={formatPhone(entry.phone_e164)}
          items={[{ id: "release", label: "Release…", tone: "danger", onSelect: () => onRelease(entry.id) }]}
        />
      ),
    },
  ];
}
