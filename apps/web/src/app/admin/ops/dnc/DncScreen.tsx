"use client";

import { Refused } from "@/components/admin/readFailure";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { useEffect, useMemo, useRef, useState } from "react";
import { ListPlus } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useLanded } from "@/app/admin/useLanded";
import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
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
import { useToast } from "@/components/arc/toast";
import { CopyButton } from "@/components/interior/copy-button";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  Skeleton,
  formatCount,
  formatCountOf,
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
  type GlobalDncFound,
} from "@/lib/api/opsDnc";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { noFill } from "@/lib/copilot/types";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { useNextRow } from "../useNextRow";
import { ReleaseConfirm, SuppressForm } from "./dncDrawers";

const RELEASED = "Every client may dial it again from the next call round.";

/** How long the typing rests before a whole number is asked of the server. */
const SETTLE_MS = 400;

/** Whether the text is one whole Indian number: ten digits, 0 and ten, or +91 and ten. */
function isWholeNumber(text: string): boolean {
  const digits = text.replace(/\D/g, "");
  if (text.trim().startsWith("+")) return digits.length === 12;
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("0")) || (digits.length === 12 && digits.startsWith("91"));
}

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
  const { toast } = useToast();
  // The number a release drawer was opened for: its row is gone by the time the toast is made.
  const releasing = useRef("");
  // Inline: both drawers print the refusal over their buttons. A suppression answers in the
  // drawer, with its counts; closing that says them once more on the page.
  const suppressFeedback = useActionFeedback(suppress, { errorDisplay: "inline" });
  const releaseFeedback = useActionFeedback(release, {
    errorDisplay: "inline",
    successToast: () => `Released ${releasing.current}`,
    successDescription: RELEASED,
  });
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
  // The released row, until the list has been read again without it.
  const [leavingId, setLeavingId] = useState<string | null>(null);
  // A number released from the search's own answer leaves no row behind, only the search.
  const search = useArrivalFocus<HTMLInputElement>();
  const [query, setQuery] = useState("");
  // Past the list's ceiling a miss in the filter below is no answer, so the server is asked.
  const lookup = useFindGlobally();
  // The answer and any failure are shown in place under the search, so no toast.
  const lookupFeedback = useActionFeedback(lookup, { errorDisplay: "inline-only" });
  const changeQuery = (next: string) => {
    setQuery(next);
    lookup.reset();
  };
  // The button that asked leaves with the answer.
  const answer = useArrivalFocus<HTMLDivElement>();

  // `entries.data`, never `?? []`: "the server said none" and "the server did not answer"
  // are opposite facts about our compliance posture.
  const rows = entries.data;
  const barred = isForbidden(entries.error);
  // At the endpoint's ceiling the count stops being a total (it clamps, with no offset).
  const truncated = rows !== undefined && rows.length >= DNC_LIST_LIMIT;
  const digits = query.replace(/\D/g, "");
  const shown = useMemo(
    () => (rows && digits ? rows.filter((entry) => entry.phone_e164.replace(/\D/g, "").includes(digits)) : rows),
    [rows, digits],
  );
  const next = useNextRow((shown ?? []).map(entryId), leavingId, () => setLeavingId(null));
  const missed = shown !== undefined && shown.length === 0 && digits !== "";
  const whole = isWholeNumber(query);
  // Past the ceiling a whole number is asked of the server by itself: the miss above is no answer.
  const ask = lookup.mutate;
  const asking = truncated && missed && whole && lookup.isIdle;
  useEffect(() => {
    if (!asking) return undefined;
    const timer = window.setTimeout(() => ask(query), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [asking, ask, query]);
  // A number the server found past the list's ceiling is released the same way as a listed one.
  const found = lookup.data?.entry ?? undefined;
  const said = searchAnswer(truncated, asking || lookup.isPending, lookup.data);
  const releasingEntry =
    rows?.find((entry) => entry.id === releasingId) ?? (found?.id === releasingId ? found : undefined);
  // The list read again without it takes the drawer away, and with it the words about the lost
  // answer. Past the ceiling a missing row proves nothing, so there the drawer's words stand.
  useLanded(release.error, releasingId !== null && rows !== undefined && !truncated && releasingEntry === undefined, () => {
    setReleasingId(null);
    toast({
      id: "dnc-released",
      kind: "success",
      title: `Released ${releasing.current}`,
      description: RELEASED,
    });
  });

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
  const closeAdding = () => {
    setAdding(false);
    const sent = suppress.data;
    if (!sent) return;
    toast({
      id: "dnc-suppressed",
      kind: sent.added > 0 ? "success" : "info",
      title:
        sent.added > 0
          ? `${formatCountOf(sent.added, "number")} suppressed for every client`
          : "No new number was suppressed",
      description:
        [
          sent.already_suppressed > 0 ? `${formatCount(sent.already_suppressed)} already on the list` : null,
          sent.malformed > 0 ? `${formatCount(sent.malformed)} not usable` : null,
        ]
          .filter(Boolean)
          .join(", ") || undefined,
    });
  };
  const openRelease = (entry: GlobalDncEntry) => {
    // The mutation is shared by every row; a refusal for one number must not greet the next.
    resetIfSettled(release);
    releasing.current = formatPhone(entry.phone_e164);
    setReleasingId(entry.id);
  };
  const columns = buildColumns(write.allowed, openRelease, next.control);

  return (
    <PageStack>
      <PageTop
        summaryPending={entries.isLoading && "12 numbers are never called for any client."}
        summary={
          <>
            {rows && rows.length > 0 ? (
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

      {write.reason !== null || barred ? (
        <Panel>
          <Refused reason={write.reason ?? forbiddenReason(entries.error)} />
        </Panel>
      ) : null}

      {/* An account that may not read it has been told so above; there is no list to go under a title. */}
      {barred ? null : (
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
            <div ref={next.empty} tabIndex={-1} className="outline-none">
              <EmptyState
                align="start"
                message="No number is suppressed platform-wide."
                hint="Clients' own do-not-call lists are separate and are not shown here."
              />
            </div>
          ) : (
            <>
              <div className="pb-3">
                <SearchField
                  ref={search.ref}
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
                  <ProblemNotice
                    error={lookup.error}
                    what="The whole list could not be searched"
                    onRetry={() => lookup.mutate(query)}
                  />
                </div>
              ) : null}
              {shown.length === 0 ? (
                <div className="space-y-3">
                  {/* Present from the first miss, so the answer that replaces its words is read out. */}
                  <div ref={answer.ref} role="status" tabIndex={-1} className="outline-none">
                    <p className="text-body font-semibold text-ink">{said.message}</p>
                    {said.hint ? <p className="mt-1 text-meta text-ink-muted">{said.hint}</p> : null}
                  </div>
                  {found ? (
                    <DataTable
                      rows={[found]}
                      columns={columns}
                      getRowId={entryId}
                      label="The number found"
                      className="-mb-2"
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      {truncated && !whole && digits.length >= 10 && lookup.data === undefined ? (
                        <ActionButton
                          variant="secondary"
                          status={lookupFeedback.status}
                          pendingLabel="Searching…"
                          onClick={() => lookup.mutate(query, { onSuccess: answer.arrive })}
                        >
                          Search every suppression
                        </ActionButton>
                      ) : null}
                      <button
                        type="button"
                        className={TEXT_ACTION}
                        onClick={() => {
                          changeQuery("");
                          search.arrive();
                        }}
                      >
                        Clear search
                      </button>
                    </div>
                  )}
                </div>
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
      )}

      <Drawer
        open={adding}
        onClose={closeAdding}
        dirty={typed}
        title="Suppress numbers for every client"
        width="lg"
      >
        <SuppressForm
          access={write}
          mutation={suppress}
          status={suppressFeedback.status}
          onDirty={setTyped}
          onClose={closeAdding}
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
              setReleasingId(null);
              if (found?.id === releasingEntry.id) {
                // The found number is off the list now.
                changeQuery("");
                search.arrive();
              } else {
                setLeavingId(releasingEntry.id);
              }
            }}
          />
        )}
      </Drawer>
    </PageStack>
  );
}

/**
 * What a search that matches no listed row says. At the endpoint's ceiling the list holds the
 * newest entries only, so until the server has answered, a miss is not evidence that the number
 * may be called.
 */
function searchAnswer(
  truncated: boolean,
  waiting: boolean,
  data: GlobalDncFound | undefined,
): { message: string; hint?: string } {
  if (!truncated) return { message: "No suppressed number matches that." };
  if (data?.entry) return { message: `Suppressed for every client since ${formatIST(data.entry.added_at, { year: true })}` };
  if (data)
    return data.valid
      ? { message: "Not on the platform-wide list.", hint: "A client's own do-not-call list may still hold it." }
      : { message: "That does not read as a phone number.", hint: "Type ten digits, or the full +91 form." };
  return {
    message: `Not among the ${formatCount(DNC_LIST_LIMIT)} most recently added.`,
    hint: waiting
      ? "Searching the older ones…"
      : "This does not mean the number may be called. Type the whole number to search the older ones too.",
  };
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
  onRelease: (entry: GlobalDncEntry) => void,
  /** Where focus goes when the row before this one was released. */
  arrival: (id: string) => ((element: HTMLElement | null) => void) | undefined,
): DataColumn<GlobalDncEntry>[] {
  const columns: DataColumn<GlobalDncEntry>[] = [
    {
      id: "number",
      header: "Number",
      cell: (entry) => (
        <div ref={arrival(entry.id)} tabIndex={-1} className="min-w-0 outline-none">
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
          items={[{ id: "release", label: "Release…", tone: "danger", onSelect: () => onRelease(entry) }]}
        />
      ),
    },
  ];
}
