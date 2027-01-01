"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Download, Pencil, PhoneCall } from "lucide-react";

import { ChipGroup } from "@/components/arc/chip-group";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FilterToolbar } from "@/components/arc/filter-toolbar";
import { SearchField } from "@/components/arc/search-field";
import { EmptyState } from "@/components/console/emptyState";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { Pagination } from "@/components/interior/pagination";
import {
  FIELD_INLINE,
  QUIET_ICON_BUTTON,
  Skeleton,
  formatCount,
  formatIST,
  formatPhone,
  type NoticeTone,
  SECONDARY_BUTTON_SM,
} from "@/components/ui";
import {
  useContactResults,
  type ContactOutcome,
  type ContactResult,
} from "@/lib/api/campaigns";
import { useContactLists, useDownloadPeople } from "@/lib/api/contactLists";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import { GOAL_WORDS } from "@/lib/callReview";
import { sayGiven } from "@/lib/words/say";

import { OUTCOME_ORDER, personOutcomeWords } from "./CampaignResults";
import { ChosenPeople } from "./ChosenPeople";
import { EditPersonRow } from "./EditPersonRow";

const PAGE_SIZE = 50;

const CELL = "px-3 py-3 first:pl-0 last:pr-0";
/** The include box's cell: wide enough for a 44 px tap area on a phone. */
const BOX_CELL = "w-11 py-1 pl-0 pr-1 align-middle";
/** The box sits in a label sized for a thumb, so a near miss still ticks it. */
const BOX_HIT = "flex w-fit cursor-pointer items-center touch:min-h-11 touch:min-w-11";

const OUTCOME_TONE: Record<ContactOutcome, NoticeTone> = {
  connected: "ok",
  no_answer: "neutral",
  busy: "neutral",
  voicemail: "neutral",
  failed: "warn",
  cut_short: "warn",
  do_not_call: "stop",
  calling: "ok",
  not_called: "neutral",
};

/**
 * EVERY PERSON ON THE CAMPAIGN, with what happened (D-773): the heart of a launched
 * campaign's page. One row per person: who, what happened with the tries and the next
 * one, and the call itself as a button, because opening a call is what an owner does
 * here most. One page of the server's list at a time, filtered by outcome and searched by
 * name or the last digits of the number, so a list of five thousand stays a page.
 *
 * Columns: the box that picks a person, the person with what their file says about them, their
 * number (under the name on a phone), the status (what happened, the tries and the next one), and
 * the row's own actions. The people picked are left out, called, moved or removed together
 * (`ChosenPeople`, founder, 28 Dec 2026). Who is rung still follows each person's own status, so
 * nobody already reached is called again by being put back (founder, 16 Nov 2026).
 */
export function ContactResults({
  slug,
  campaignId,
  maxAttempts,
  nextTry,
  live,
  canWrite,
  refusal,
  listId,
  onList,
  plays = false,
}: {
  slug: string;
  campaignId: string;
  maxAttempts: number;
  /** The words after "Next try" for one person's time (`nextTryWords`). */
  nextTry: (at: string) => string;
  live: boolean;
  canWrite: boolean;
  refusal: string | undefined;
  /** Only the people of this list. */
  listId: string | undefined;
  onList: (listId: string | undefined) => void;
  /** Its calls play a message (D-1335). */
  plays?: boolean;
}) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const [outcome, setOutcome] = useState<ContactOutcome | undefined>();
  // What is typed, and the settled query the server is asked for (`SearchField.onSearch`).
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const people = useContactResults(session, campaignId, { page, pageSize: PAGE_SIZE, outcome, search, listId }, live);
  const lists = (useContactLists(session, campaignId).data?.lists ?? []).filter((list) => list.added > 0);
  const file = useDownloadPeople(session, campaignId);
  const filing = useActionFeedback(file, { successToast: "Your people are downloaded" });
  const mayTake = useWriteAccess(session, "calls:read_raw", "download people");
  const [picked, setPicked] = useState<ReadonlyMap<string, ContactResult>>(new Map());
  const [editing, setEditing] = useState<string | null>(null);
  const data = people.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  // A page that lost its rows (the last person taken off, everyone under "Calling" moving
  // on) steps back to the last page that has some, rather than saying nobody matches. Only
  // on the server's answer for THIS page, never on the previous page's placeholder.
  const settledPages = data && !people.isPlaceholderData ? pages : undefined;
  useEffect(() => {
    if (settledPages !== undefined && page > settledPages) setPage(settledPages);
  }, [page, settledPages]);
  const all = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;

  const shown = OUTCOME_ORDER.filter((o) => (data?.counts[o] ?? 0) > 0);
  // A different set of people starts with nobody picked: an action never lands on someone who is
  // no longer on the screen.
  const fresh = () => {
    setPage(1);
    setPicked(new Map());
  };
  const choose = (next: ContactOutcome | undefined) => {
    setOutcome(next);
    fresh();
  };
  const runSearch = (query: string) => {
    setSearch(query);
    fresh();
  };
  const pickList = (next: string | undefined) => {
    onList(next);
    fresh();
  };
  const clearAll = () => {
    setTyped("");
    runSearch("");
    choose(undefined);
    pickList(undefined);
  };
  const pick = (rows: ContactResult[], on: boolean) =>
    setPicked((now) => {
      const next = new Map(now);
      for (const row of rows) {
        if (on) next.set(row.id, row);
        else next.delete(row.id);
      }
      return next;
    });
  const active = [
    ...(outcome ? [{ id: "outcome", label: `Outcome: ${personOutcomeWords(outcome, plays)}`, onRemove: () => choose(undefined) }] : []),
    ...(listId && lists.some((list) => list.id === listId)
      ? [{ id: "list", label: `List: ${lists.find((list) => list.id === listId)?.name}`, onRemove: () => pickList(undefined) }]
      : []),
    ...(search
      ? [
          {
            id: "search",
            label: `Search: ${search}`,
            onRemove: () => {
              setTyped("");
              runSearch("");
            },
          },
        ]
      : []),
  ];

  const openCall = (row: ContactResult, who: string) =>
    row.call_id ? (
      <Link
        href={from(href(`/c/${slug}/calls/${row.call_id}`))}
        className={`${TEXT_ACTION_SM} -mr-2 justify-center touch:min-w-11`}
        aria-label={`Open the call with ${who}`}
      >
        <PhoneCall aria-hidden className="h-3.5 w-3.5" />
        <span className="max-sm:sr-only">Open the call</span>
      </Link>
    ) : null;
  const fixed = (row: ContactResult) => row.outcome === "calling" || row.outcome === "do_not_call";
  const action = (row: ContactResult, who: string) => (
    <span className="inline-flex items-center justify-end gap-1">
      {openCall(row, who)}
      {fixed(row) ? null : (
        <button
          type="button"
          className={`press ${QUIET_ICON_BUTTON}`}
          disabled={!canWrite}
          title={refusal}
          aria-label={`Edit ${who}`}
          onClick={() => setEditing(row.id)}
        >
          <Pencil aria-hidden className="h-4 w-4" />
        </button>
      )}
    </span>
  );
  const onPage = data?.items ?? [];
  const pickedHere = onPage.filter((row) => picked.has(row.id)).length;

  return (
    <div className="space-y-4">
      <FilterToolbar
        search={
          <SearchField
            label="Search people by name or the end of their number"
            hideLabel
            placeholder="Name or last digits"
            value={typed}
            onValueChange={setTyped}
            onSearch={runSearch}
            className="w-full sm:w-56"
          />
        }
        tools={
          all > 0 ? (
            <ActionButton
              variant="secondary-sm"
              status={filing.status}
              pendingLabel="Downloading"
              successLabel="Downloaded"
              disabled={!mayTake.allowed || data?.total === 0}
              title={mayTake.reason ?? undefined}
              onClick={() => file.mutate({ outcome, listId, search })}
            >
              <Download aria-hidden className="h-3.5 w-3.5" />
              CSV
            </ActionButton>
          ) : undefined
        }
        filters={
          shown.length > 1 || lists.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
            {lists.length > 0 && (
              <select
                aria-label="Show people from one list"
                className={`${FIELD_INLINE} w-auto max-w-52`}
                value={listId ?? ""}
                onChange={(event) => pickList(event.target.value || undefined)}
              >
                <option value="">All lists</option>
                {lists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            )}
            {shown.length > 1 && (
            <ChipGroup
              mode="single"
              label="Show people by outcome"
              value={outcome ?? null}
              onChange={(next) => choose((next ?? undefined) as ContactOutcome | undefined)}
              allLabel="Any status"
              chips={shown.map((o) => ({ value: o, label: `${personOutcomeWords(o, plays)} ${formatCount(data?.counts[o] ?? 0)}` }))}
            />
            )}
            </div>
          ) : undefined
        }
        active={active}
        onClearAll={clearAll}
        count={data ? { shown: data.total, total: all, noun: "person", nounPlural: "people" } : undefined}
      />
      {people.isLoading ? (
        <Skeleton rows={4} />
      ) : !data ? (
        <EmptyState
          variant="error"
          message="The people on this campaign did not load."
          error={people.error}
          onRetry={() => void people.refetch()}
        />
      ) : data.items.length === 0 ? (
        all === 0 ? (
          <EmptyState message="Nobody is on this campaign yet." />
        ) : (
          <EmptyState variant="filtered" message="Nobody matches." onClear={clearAll} clearLabel="Show everyone" />
        )
      ) : (
        <>
          {picked.size > 0 && (
            <ChosenPeople
              campaignId={campaignId}
              people={[...picked.values()]}
              shown={{ outcome, listId, search }}
              total={data.total}
              onPick={(everybody) => pick(everybody, true)}
              canWrite={canWrite}
              refusal={refusal}
              onDone={() => setPicked(new Map())}
            />
          )}
          <div className="@container border-y border-line">
            <table aria-label="People on this campaign" className="w-full table-fixed border-collapse text-left">
              <thead className="border-b border-line">
                <tr className="text-meta text-ink-muted">
                  <th scope="col" className={BOX_CELL}>
                    <PickPage picked={pickedHere} here={onPage.length} onChange={(on) => pick(onPage, on)} />
                  </th>
                  <th scope="col" className={`${CELL} font-emphasis sm:w-44 @4xl:w-56`}>
                    Person
                  </th>
                  <th scope="col" className={`${CELL} hidden w-36 font-emphasis @4xl:table-cell`}>
                    Phone
                  </th>
                  {/* On a phone the status sits under the person, so the name keeps its width. The phone
                      number stays under the name until there is room for the status beside it. */}
                  <th scope="col" className={`${CELL} hidden font-emphasis sm:table-cell`}>
                    Status
                  </th>
                  <th scope="col" className={`${CELL} w-24 sm:w-40`}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((row) => {
                  const named = row.name?.trim();
                  const who = named || formatPhone(row.phone_e164);
                  if (editing === row.id) {
                    return (
                      <tr key={row.id}>
                        <td colSpan={5} className="py-3">
                          <div className="mb-3">
                            <p className="mb-1.5 text-body font-emphasis text-ink [overflow-wrap:anywhere]">{who}</p>
                            <PersonOutcome row={row} plays={plays} maxAttempts={maxAttempts} nextTry={nextTry} />
                          </div>
                          {canWrite && !fixed(row) ? (
                            <EditPersonRow campaignId={campaignId} person={row} onClose={() => setEditing(null)} />
                          ) : (
                            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setEditing(null)}>
                              Close
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={row.id} className="align-middle">
                      <td className={BOX_CELL}>
                        <label className={BOX_HIT}>
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-brand-strong touch:h-5 touch:w-5"
                            checked={picked.has(row.id)}
                            aria-label={`Pick ${who}`}
                            onChange={(e) => pick([row], e.target.checked)}
                          />
                        </label>
                      </td>
                      <th scope="row" className={`${CELL} text-left font-normal`}>
                        <button
                          type="button"
                          aria-label={`What happened with ${who}`}
                          className={`text-left text-body font-emphasis underline-offset-2 [overflow-wrap:anywhere] hover:underline ${row.included === false ? "text-ink-muted" : "text-ink"}`}
                          onClick={() => setEditing(row.id)}
                        >
                          {who}
                        </button>
                        {named ? (
                          <p className="text-meta whitespace-nowrap tabular-nums text-ink-muted @4xl:hidden">{formatPhone(row.phone_e164)}</p>
                        ) : null}
                        <div className="mt-1.5 sm:hidden">
                          <PersonState row={row} plays={plays} />
                        </div>
                      </th>
                      <td className={`${CELL} hidden whitespace-nowrap text-body tabular-nums text-ink-muted @4xl:table-cell`}>
                        {named ? formatPhone(row.phone_e164) : ""}
                      </td>
                      <td className={`${CELL} hidden sm:table-cell`}>
                        <PersonState row={row} plays={plays} />
                      </td>
                      <td className={`${CELL} text-right`}>{action(row, who)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pages > 1 && <Pagination count={pages} page={page} onPageChange={setPage} label="People pages" />}
        </>
      )}
    </div>
  );
}

/** The header box: picks everybody on this page, a dash while only some are. */
function PickPage({ picked, here, onChange }: { picked: number; here: number; onChange: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const all = here > 0 && picked === here;
  const some = picked > 0 && !all;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  return (
    <label className={BOX_HIT}>
      <input
        ref={box}
        type="checkbox"
        className="h-4 w-4 accent-brand-strong touch:h-5 touch:w-5"
        checked={all}
        aria-label={all ? "Pick nobody on this page" : "Pick everyone on this page"}
        onChange={() => onChange(!all)}
      />
    </label>
  );
}

/** What happened to one person in a word; the tries and the rest open with a press on the name. */
function PersonState({ row, plays }: { row: ContactResult; plays: boolean }) {
  return row.included === false && row.attempts === 0 ? (
    <StatusPill dot={STATE_DOT.draft}>Not included</StatusPill>
  ) : (
    <StatusPill tone={OUTCOME_TONE[row.outcome]} dot={row.outcome === "not_called" ? STATE_DOT.draft : undefined}>
      {row.number_gone ? "Number not working" : personOutcomeWords(row.outcome, plays)}
    </StatusPill>
  );
}

/** What happened to one person: the outcome, the tries used, and what comes next. */
function PersonOutcome({
  row,
  plays,
  maxAttempts,
  nextTry,
}: {
  row: ContactResult;
  plays: boolean;
  maxAttempts: number;
  nextTry: (at: string) => string;
}) {
  if (row.included === false && row.attempts === 0) {
    return <p className="text-meta text-ink-muted">Not included, so not called</p>;
  }
  const details = [
    row.business_outcome_label ?? null,
    row.goal_reached ? GOAL_WORDS[row.goal_reached] : null,
    row.attempts > 0 ? `Try ${formatCount(row.attempts)} of ${formatCount(maxAttempts)}` : null,
    row.will_retry && row.next_attempt_at
      ? `Next try ${nextTry(row.next_attempt_at)}`
      : row.last_attempt_at && row.outcome !== "calling"
        ? `Last ${formatIST(row.last_attempt_at)}`
        : null,
  ].filter((part): part is string => part !== null);
  return (
    <div className="min-w-0 space-y-0.5">
      <StatusPill tone={OUTCOME_TONE[row.outcome]} dot={row.outcome === "not_called" ? STATE_DOT.draft : undefined}>
        {personOutcomeWords(row.outcome, plays)}
      </StatusPill>
      {details.length > 0 ? <p className="text-meta text-ink-muted">{details.join(" · ")}</p> : null}
      {row.number_gone ? <p className="text-meta text-ink-muted">This number does not exist. Check it.</p> : null}
      {/* Why they were put back to wait unrung, and when they are tried; a person already
          tried has that time in the line above. */}
      {row.waiting_reason ? (
        <p className="max-w-prose text-meta text-ink-muted [text-wrap:pretty]">
          {sayGiven(row.waiting_reason)}
          {row.waiting_until && !row.will_retry ? ` Next try ${nextTry(row.waiting_until)}.` : null}
        </p>
      ) : null}
      {row.included === false ? <p className="text-meta text-ink-muted">Not included: no more calls</p> : null}
      {/* The goal's why, so "Goal unclear" beside one person says what was missing. */}
      {row.goal_reached && row.goal_reason ? (
        <p className="max-w-prose text-meta text-ink-muted [text-wrap:pretty]">{row.goal_reason}</p>
      ) : null}
    </div>
  );
}
