"use client";

import { Refused } from "@/components/admin/readFailure";
import { TEXT_ACTION } from "@/components/console/section";
import { useEffect, useMemo, useRef, useState } from "react";
import { ListPlus } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { lastCallWords } from "@/app/admin/lastCall";
import { useLanded } from "@/app/admin/useLanded";
import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { dncSourceCopy } from "@/app/admin/ops/opsLanguage";
import { Drawer } from "@/components/console/drawer";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { SearchField } from "@/components/arc/search-field";
import { useToast } from "@/components/arc/toast";
import { CopyButton } from "@/components/interior/copy-button";
import {
  FIELD_INLINE,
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

import { BESIDE_TABS, ROW_END, ROW_LINE, ROW_LIST, ROW_NAME, ROW_WORDS, RowsFoot, SortRows } from "../OpenRow";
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
 * 3. Removal is confirmed per row, in a drawer mounted for that one entry.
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
    successToast: () => `Removed ${releasing.current}`,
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
  // The server sends the newest first.
  const [sort, setSort] = useState<Sort>("newest");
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
  const next = useNextRow((shown ?? []).map((entry) => entry.id), leavingId, () => setLeavingId(null));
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
      title: `Removed ${releasing.current}`,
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
              : "Numbers added for every client",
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
            label: "May this operator add or remove a number",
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
          ? `${formatCountOf(sent.added, "number")} added for every client`
          : "No new number was added",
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
  const list = (entries: readonly GlobalDncEntry[], label: string) => (
    <ul className={ROW_LIST} aria-label={label}>
      {entries.map((entry) => (
        <NumberRow
          key={entry.id}
          entry={entry}
          arrival={next.control(entry.id)}
          // Not gated on `entry.removable`: see `NumberRow`.
          onRelease={write.allowed ? () => openRelease(entry) : null}
        />
      ))}
    </ul>
  );

  return (
    // The search is pulled up onto the row of tabs over the page, and stands against this box.
    <PageStack className="relative">
      <CampaignTop list />
      <PageTop
        actions={
          <button
            type="button"
            onClick={openAdding}
            disabled={!write.allowed}
            title={write.reason ?? undefined}
            aria-label="Add numbers"
            className={PRIMARY_BUTTON}
          >
            <ListPlus aria-hidden className="h-4 w-4 max-sm:hidden" />
            {/* Beside the page's name on a phone, where there is room for one word. */}
            <span>
              Add<span className="max-sm:hidden"> numbers</span>
            </span>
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
        <div className="flex min-w-0 flex-col gap-3">
          {rows && rows.length > 0 ? (
            <SearchField
              ref={search.ref}
              label="Find a number"
              hideLabel
              inputMode="tel"
              autoComplete="off"
              value={query}
              onValueChange={changeQuery}
              placeholder="Find a number"
              className={`${BESIDE_TABS} sm:w-72`}
            />
          ) : null}
          {entries.error != null && (
            // An operator who cannot see the list is the one most likely to assume it is empty.
            <Panel>
              <ProblemNotice
                error={entries.error}
                what="The platform-wide list did not load."
                note="This does not mean the list is empty. Numbers on it are still never called."
                onRetry={() => void entries.refetch()}
              />
            </Panel>
          )}

          {entries.isLoading ? (
            <Panel>
              <Skeleton rows={5} label="Loading the platform-wide list" />
            </Panel>
          ) : !rows || !shown ? null : rows.length === 0 ? (
            <Panel>
              <div ref={next.empty} tabIndex={-1} className="outline-none">
                <EmptyState
                  align="start"
                  message="No number is on the list."
                  hint="Clients' own do-not-call lists are separate and are not shown here."
                />
              </div>
            </Panel>
          ) : (
            <>
              {lookup.error ? (
                <Panel>
                  <ProblemNotice
                    error={lookup.error}
                    what="The whole list could not be searched"
                    onRetry={() => lookup.mutate(query)}
                  />
                </Panel>
              ) : null}
              {shown.length === 0 ? (
                <>
                  <Panel className="space-y-3">
                    {/* Present from the first miss, so the answer that replaces its words is read out. */}
                    <div ref={answer.ref} role="status" tabIndex={-1} className="outline-none">
                      <p className="text-body font-semibold text-ink">{said.message}</p>
                      {said.hint ? <p className="mt-1 text-meta text-ink-muted">{said.hint}</p> : null}
                    </div>
                    {found ? null : (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        {truncated && !whole && digits.length >= 10 && lookup.data === undefined ? (
                          <ActionButton
                            variant="secondary"
                            status={lookupFeedback.status}
                            pendingLabel="Searching…"
                            onClick={() => lookup.mutate(query, { onSuccess: answer.arrive })}
                          >
                            Search the whole list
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
                  </Panel>
                  {found ? list([found], "The number found") : null}
                </>
              ) : (
                list(sort === "newest" ? shown : [...shown].reverse(), "Numbers never called for any client")
              )}
              <RowsFoot>
                <p>
                  Never called for any client.{" "}
                  {truncated
                    ? `The ${formatCount(DNC_LIST_LIMIT)} most recently added are listed.`
                    : digits
                      ? `${formatCount(shown.length)} of ${formatCount(rows.length)} shown.`
                      : `${formatCountOf(rows.length, "number")}.`}{" "}
                  <InfoTip label="this list">
                    Checked before every call, above each client&apos;s own list; no client can add or remove one.
                  </InfoTip>
                </p>
                {shown.length > 1 ? (
                  <SortRows value={sort} options={SORTS} onChange={setSort} className={FIELD_INLINE} />
                ) : null}
              </RowsFoot>
            </>
          )}
        </div>
      )}

      <Drawer
        open={adding}
        onClose={closeAdding}
        dirty={typed}
        title="Add numbers for every client"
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
        title={releasingEntry ? `Remove ${formatPhone(releasingEntry.phone_e164)}` : ""}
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
  if (!truncated) return { message: "No number on the list matches that." };
  if (data?.entry) return { message: `Never called for any client since ${formatIST(data.entry.added_at, { year: true })}` };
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

/** A source this build cannot name still shows its raw value: a suppression an operator cannot explain is one they will be asked to. */
function sourceLabel(entry: GlobalDncEntry): string {
  return entry.source ? dncSourceCopy(entry.source).label : "No source recorded";
}

type Sort = "newest" | "oldest";
const SORTS: Record<Sort, string> = { newest: "Newest first", oldest: "Oldest first" };

/**
 * `entry.removable` does NOT gate Remove. It is `is_removable()`'s answer about CLIENTS
 * and is false on every row this endpoint returns; global suppressions are removed by
 * operations, through this router. A session without `ops:manage` is not offered the
 * menu at all — a Remove that 403s teaches an operator our compliance rules are a bug.
 */
function NumberRow({
  entry,
  arrival,
  onRelease,
}: {
  entry: GlobalDncEntry;
  /** Where focus goes when the row before this one was released. */
  arrival: ((element: HTMLElement | null) => void) | undefined;
  onRelease: (() => void) | null;
}) {
  const number = formatPhone(entry.phone_e164);
  return (
    <li className={ROW_LINE}>
      <div className={ROW_WORDS}>
        <div ref={arrival} tabIndex={-1} className={`${ROW_NAME} flex items-center gap-1 outline-none sm:w-52`}>
          <span className="whitespace-nowrap tabular-nums">{number}</span>
          <CopyButton value={entry.phone_e164} label={`Copy ${number}`} />
        </div>
        <span className="min-w-0 sm:flex-1">
          {/* Told by a regulator is amber, our own decision grey: the first is answerable to someone outside. */}
          <StatusPill tone={entry.source === "regulator" ? "warn" : "neutral"} wrap>
            {sourceLabel(entry)}
          </StatusPill>
        </span>
        <span className={`${ROW_END} max-sm:ml-auto`}>
          <span className="sr-only">Added </span>
          {lastCallWords(entry.added_at)}
        </span>
      </div>
      {onRelease ? (
        <RowMenu
          label={number}
          items={[
            {
              id: "release",
              label: "Remove…",
              detail: `Added ${formatIST(entry.added_at, { year: true })}`,
              tone: "danger",
              onSelect: onRelease,
            },
          ]}
        />
      ) : null}
    </li>
  );
}
