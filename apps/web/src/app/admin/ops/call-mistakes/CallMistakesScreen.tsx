"use client";

import { useEffect, useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { FoldPanel } from "@/components/console/foldPanel";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ModalDialog } from "@/components/modalDialog";
import {
  FIELD,
  Skeleton,
  formatCount,
  formatCountOf,
  formatISTDate,
  type NoticeTone,
} from "@/components/ui";
import {
  FIX_ENDED_WORDS,
  FIX_FOUND_BY_WORDS,
  FIX_NOTE_MAX,
  FIX_STATE_WORDS,
  FLEET_FIXES_LIMIT,
  useFleetFixes,
  useNoteMistakeChange,
  usePlatformMistakes,
  useRepairs,
  type FleetFix,
  type PlatformMistakeState,
  type PlatformMistake,
} from "@/lib/api/callMistakes";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

import { ReadFailure, Refused } from "@/components/admin/readFailure";

import { AgentCell } from "./AgentCell";
import { REACHING, boardSummary, factLine, workLine } from "./boardWords";
import { FixLogFold } from "./FixLogFold";
import { MistakeList } from "./MistakeList";
import { RepairsPanel, SharedRules, repairsLine } from "./Repairs";
import { SpeechFixes } from "./SpeechFixes";

/** Everything callers do not hear today, folded: good news first, then what nobody can judge. */
const FOLDS: readonly { state: PlatformMistakeState; title: string; info: string }[] = [
  {
    state: "stopped",
    title: "Stopped before callers heard them",
    info: "The call loop reads every sentence before it is spoken, and drops these or asks again.",
  },
  {
    state: "quiet",
    title: "Not heard any more",
    info: "Heard before, and not on enough calls in a row since. Configuration sets how many is enough.",
  },
  {
    state: "no_calls",
    title: "Too few calls to judge",
    info: "Heard on earlier calls, which do not say what callers hear today.",
  },
  { state: "never_seen", title: "Never heard", info: "Looked for on every call, and no call has shown them." },
];

/** The kind a link names (`#said_again`), as the healer's item links here. */
function useLinkedKind(ready: boolean): string | null {
  const [kind, setKind] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const read = () => setKind(window.location.hash.slice(1) || null);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [ready]);
  return kind;
}

/**
 * Ops > Call mistakes (D-949): what callers still hear agents get wrong, worst first, worked
 * out from the calls on the engine in use. Nothing pressed here moves a state: the server reads
 * each from the calls (`agents/mistake_board`). What callers do not hear today is folded.
 */
export function CallMistakesScreen() {
  const access = useAdminAccess("ops:manage", "read and note the call mistakes");
  const ready = useMayRead(access);
  const board = usePlatformMistakes(ready);
  const repairs = useRepairs(ready);
  const [noting, setNoting] = useState<PlatformMistake | null>(null);
  const data = board.data;
  // The account's own rights said no, or the server did: either way it is said once, here.
  const refused = access.refused ? access.reason : isForbidden(board.error) ? forbiddenReason(board.error) : null;
  const repairsRead = repairs.data !== undefined || repairs.error !== null;
  const linked = useLinkedKind(data !== undefined);
  const linkedState = data?.items.find((row) => row.kind === linked)?.state;

  useEffect(() => {
    if (!linked || !linkedState || !repairsRead) return;
    let frame = 0;
    const land = () => {
      // What has to be decided about it, where something has, before how often it is heard.
      const row = document.getElementById(`decide-${linked}`) ?? document.getElementById(linked);
      // The fold holding it opens a render later, and a hidden row takes neither scroll nor focus.
      if (!row || row.closest("[hidden]")) {
        frame = requestAnimationFrame(land);
        return;
      }
      row.scrollIntoView?.({ block: "center" });
      row.focus({ preventScroll: true });
    };
    frame = requestAnimationFrame(land);
    return () => cancelAnimationFrame(frame);
  }, [linked, linkedState, repairsRead]);

  const summary = data ? boardSummary(data) : null;
  const reaching = data?.items.filter((row) => REACHING.has(row.state)) ?? [];
  // In a state newer than this page: listed all the same, or a mistake would be on no list at all.
  const unplaced = data?.items.filter((row) => !REACHING.has(row.state) && !FOLDS.some((fold) => fold.state === row.state)) ?? [];

  useCopilotSurface({
    route: "/admin/ops/call-mistakes",
    title: "Call mistakes",
    realm: "admin",
    fields: [],
    facts: access.refused
      ? [{ key: "board", label: "The board", value: "withheld — this admin account may not read it" }]
      : data && summary
        ? [
            { key: "window_days", label: "Window (days)", value: String(data.window_days) },
            { key: "today", label: "Today", value: summary.strong + summary.rest },
            ...(repairs.data
              ? [
                  { key: "repairs", label: "What the healer did", value: repairsLine(repairs.data) },
                  {
                    key: "asks",
                    label: "Waiting for a person",
                    value: repairs.data.asks.map((ask) => ask.label).join("; ") || "none",
                  },
                ]
              : []),
            {
              key: "open",
              label: "Mistakes callers still hear",
              value:
                reaching.map((row) => `${row.label} (${factLine(row, data.checked_calls)}. ${workLine(row)})`).join("; ") ||
                "none",
            },
          ]
        : [{ key: "board", label: "The board", value: board.error ? "could not be read" : "still loading" }],
    apply: noFill,
  });

  return (
    <PageStack>
      <PageTop
        summaryPending={refused === null && !data && !board.error && "2 kinds of mistake still reach callers, from 40 calls in 7 days."}
        summary={
          summary ? (
            <>
              <strong>{summary.strong}</strong>
              {summary.rest}
            </>
          ) : undefined
        }
      />
      {refused !== null ? (
        <Panel>
          <Refused reason={refused} />
        </Panel>
      ) : (
        <>
          {board.error ? (
            <Panel>
              <ReadFailure
                error={board.error}
                what="The call mistakes could not be read"
                onRetry={() => void board.refetch()}
              />
            </Panel>
          ) : !data ? (
            <Panel>
              <Skeleton rows={5} label="Loading the call mistakes" />
            </Panel>
          ) : (
            <>
              {repairs.error ? (
                <Panel>
                  <ReadFailure
                    error={repairs.error}
                    what="The repairs could not be read"
                    onRetry={() => void repairs.refetch()}
                  />
                </Panel>
              ) : !repairs.data ? (
                <Panel>
                  <Skeleton rows={2} label="Loading the repairs" />
                </Panel>
              ) : (
                <RepairsPanel data={repairs.data} />
              )}
              {reaching.length > 0 ? (
                <Section
                  panel
                  title="Callers still hear these"
                  info={
                    <p>
                      Worst first. A mistake leaves this list once {formatCountOf(data.enough_calls, "call")} in a row,
                      for each client that had it, do not show it.
                    </p>
                  }
                >
                  <MistakeList
                    rows={reaching}
                    label="Mistakes callers still hear"
                    checkedCalls={data.checked_calls}
                    onNote={setNoting}
                  />
                </Section>
              ) : null}
            </>
          )}
          {/* Folds stand as close as they do on every page of folds. */}
          <div className="flex min-w-0 flex-col gap-3">
            {data
              ? FOLDS.map(({ state, title, info }) => {
                  const rows = data.items.filter((row) => row.state === state);
                  if (rows.length === 0) return null;
                  return (
                    <FoldPanel
                      key={state}
                      title={title}
                      info={<p>{info}</p>}
                      aside={formatCount(rows.length)}
                      defaultOpen={false}
                      reveal={linkedState === state ? 1 : 0}
                    >
                      <MistakeList rows={rows} label={title} checkedCalls={data.checked_calls} onNote={setNoting} />
                    </FoldPanel>
                  );
                })
              : null}
            {data && unplaced.length > 0 ? (
              <FoldPanel title="Others" aside={formatCount(unplaced.length)} defaultOpen={false}>
                <MistakeList rows={unplaced} label="Others" checkedCalls={data.checked_calls} onNote={setNoting} />
              </FoldPanel>
            ) : null}
            <SharedRules rules={repairs.data?.shared_rules ?? []} />
            <ScriptFixes />
            <SpeechFixes />
          </div>
        </>
      )}
      {noting ? <NoteChangeDialog mistake={noting} onClose={() => setNoting(null)} /> : null}
    </PageStack>
  );
}

function NoteChangeDialog({ mistake, onClose }: { mistake: PlatformMistake; onClose: () => void }) {
  const mark = useNoteMistakeChange();
  const feedback = useActionFeedback(mark, { errorDisplay: "inline", successToast: "Change noted" });
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const blank = note.trim() === "";
  // Closed from the outcome, not a per-call `onSuccess`: only `run` raises the toast from
  // its own promise, which still settles after this dialog has unmounted.
  useEffect(() => {
    if (feedback.status === "success") onClose();
  }, [feedback.status, onClose]);

  const submit = () => {
    setTried(true);
    // The form has no submit button inside it, so Enter submits it directly rather than
    // through the busy button below.
    if (blank || mark.isPending) return;
    feedback.run({ kind: mistake.kind, note: note.trim() });
  };

  return (
    <ModalDialog
      title={`Note a change: ${mistake.label}`}
      description="Say what you changed. The calls after it show whether it worked."
      onClose={onClose}
      initialFocus="first-tabbable"
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={mark.isPending}>
            Cancel
          </ActionButton>
          <ActionButton status={feedback.status} pendingLabel="Saving…" successLabel="Saved" onClick={submit}>
            Save note
          </ActionButton>
        </>
      }
    >
      <form
        className="mt-4 space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          label="What changed"
          hint={`One line, up to ${FIX_NOTE_MAX} characters.`}
          error={tried && blank ? "Write what changed." : null}
        >
          {(control) => (
            <input
              {...control}
              required
              maxLength={FIX_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className={FIELD}
            />
          )}
        </Field>
        {mark.error ? <WriteFailure error={mark.error} actionLabel="Save note" /> : null}
      </form>
    </ModalDialog>
  );
}

/** Every cell starts on the row's first line: where a fix stands is several lines long. */
const TOP = "align-top!";

const FIX_TONES: Record<FleetFix["state"], NoticeTone> = {
  fixing: "neutral",
  live: "ok",
  fixed: "ok",
  rolled_back: "warn",
  needs_person: "stop",
  proposed: "neutral",
};

/** A fix nobody can act on now: only calls from before the engine in use showed the mistake. */
const isHistory = (row: FleetFix) => row.state === "needs_person" && !row.still_heard;

/** Handed on from the script, though calls still show the mistake: the agent's own rules have it. */
const notInScript = (row: FleetFix) => row.state === "needs_person" && row.still_heard && !row.with_team;

function standing(row: FleetFix): { words: string; tone: NoticeTone } {
  if (isHistory(row)) return { words: "Waiting for calls", tone: "neutral" };
  if (notInScript(row)) return { words: "Handed on", tone: "neutral" };
  return { words: wordsFor(FIX_STATE_WORDS, row.state), tone: lookup(FIX_TONES, row.state) ?? "neutral" };
}

/** Why it stands there: what stopped it, or the script versions a fix moved between. */
function fixStory(row: FleetFix): string {
  const reason = row.ended_because ? (lookup(FIX_ENDED_WORDS, row.ended_because) ?? row.ended_because) : null;
  if (isHistory(row)) return `No new call shows it. Last time, ${reason ?? "it needed a person"}.`;
  const versions =
    row.version_before != null && row.version_after != null
      ? `script v${row.version_before} → v${row.version_after}`
      : null;
  const story = [reason, versions].filter(Boolean).join("; ");
  return story && `${story.charAt(0).toUpperCase()}${story.slice(1)}`;
}

/**
 * Script fixes (D-985, D-1038): the healer's `call_mistake_fix` playbook has Pip rewrite the
 * script line that causes a mistake, on the Inbound line or campaign of the call. One row
 * per agent and mistake: a fix opened again is the same work, so the row counts the tries. In
 * progress first, then newest. The incident and its steps are on Ops > Healer.
 */
function ScriptFixes() {
  const fixes = useFleetFixes();
  const columns: DataColumn<FleetFix>[] = [
    {
      id: "agent",
      header: "Agent",
      card: "block",
      className: TOP,
      cell: (row) => <AgentCell id={row.agent_id} name={row.agent_name} client={row.client_slug} />,
    },
    {
      id: "kind",
      header: "Mistake",
      card: "block",
      width: "grow",
      className: TOP,
      cell: (row) => (
        <span className="[overflow-wrap:anywhere]">
          {row.label}
          <span className="block text-meta text-ink-muted">{FIX_FOUND_BY_WORDS[row.found_by]}</span>
        </span>
      ),
    },
    {
      id: "state",
      header: "Where it stands",
      card: "block",
      className: TOP,
      cell: (row) => (
        <span>
          <StatusPill tone={standing(row).tone}>{standing(row).words}</StatusPill>
          <span className="block text-meta text-ink-muted [overflow-wrap:anywhere] sm:w-64">{fixStory(row)}</span>
          <span className="block text-meta text-ink-muted max-sm:hidden xl:hidden">
            {formatCountOf(row.times, "try", "tries")}, last on {formatISTDate(row.created_at)}.
          </span>
        </span>
      ),
    },
    {
      id: "times",
      header: "Tries",
      align: "right",
      // Below 1280 the tries and their date are a line of the cell before them.
      hideBelow: "xl",
      className: TOP,
      cell: (row) => formatCount(row.times),
      sort: { value: (row) => row.times, kind: "number", first: "desc" },
    },
    {
      id: "opened",
      header: "Last try (IST)",
      width: "fit",
      hideBelow: "xl",
      className: TOP,
      cell: (row) => formatISTDate(row.created_at),
      sort: { value: (row) => row.created_at, kind: "time", first: "desc" },
    },
  ];
  const ours = fixes.data?.items.filter((row) => row.with_team && row.still_heard).length ?? 0;
  return (
    <FixLogFold
      title="Script fixes"
      error={fixes.error}
      data={fixes.data}
      owed={ours > 0 ? <StatusPill tone="stop">{formatCount(ours)} with our team</StatusPill> : null}
      info={
        <p>
          Pip rewrites the script line that causes a mistake and puts it on calls at once. One with our team is in an
          opening, which Pip never changes. Where the script does not cause it, or the rewrite does not clear it, a rule
          in the agent&apos;s own call rules is tried instead.
        </p>
      }
    >
      {fixes.error ? (
        <ReadFailure error={fixes.error} what="The script fixes could not be read" onRetry={() => void fixes.refetch()} />
      ) : !fixes.data ? (
        <Skeleton rows={3} label="Loading the script fixes" />
      ) : fixes.data.items.length === 0 ? (
        <EmptyState align="start" message="No script fixes yet." />
      ) : (
        <>
          <DataTable
            rows={fixes.data.items}
            columns={columns}
            getRowId={(row) => row.id}
            label="Script fixes by agent and mistake"
            className={fixes.data.more ? "" : "-mb-2"}
          />
          {fixes.data.more && (
            <p className="mt-2 text-meta text-ink-muted">
              Showing {FLEET_FIXES_LIMIT} of the fixes from the last {fixes.data.window_days} days, the ones
              in progress first; there are more.
            </p>
          )}
        </>
      )}
    </FixLogFold>
  );
}
