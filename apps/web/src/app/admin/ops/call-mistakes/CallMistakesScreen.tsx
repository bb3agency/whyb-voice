"use client";

import { useEffect, useState } from "react";
import { CircleSlash, ClipboardCheck, Ear, EarOff, Hourglass, ListChecks, ShieldCheck, Wrench, type LucideIcon } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { WriteFailure } from "@/app/admin/writeFailure";
import { FoldGroup, FoldSection, NOT_LOADED, openFold, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { OPEN_ALL_UNDER, RowValue } from "@/components/console/rowValue";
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
import { RepairsPanel, SharedRules, WAITING_ROW, repairsLine } from "./Repairs";
import { SpeechFixes } from "./SpeechFixes";

/** Everything callers do not hear today: good news first, then what nobody can judge. */
const FOLDS: readonly { state: PlatformMistakeState; title: string; info: string; tone: FoldTone; icon: LucideIcon }[] = [
  {
    state: "stopped",
    tone: "add",
    icon: ShieldCheck,
    title: "Stopped in time",
    info: "Stopped before callers heard them. The call loop reads every sentence before it is spoken, and drops these or asks again.",
  },
  {
    state: "quiet",
    tone: "progress",
    icon: EarOff,
    title: "Not heard any more",
    info: "Heard before, and not on enough calls in a row since. Configuration sets how many is enough.",
  },
  {
    state: "no_calls",
    tone: "details",
    icon: Hourglass,
    title: "Too few calls to judge",
    info: "Heard on earlier calls, which do not say what callers hear today.",
  },
  {
    state: "never_seen",
    tone: "people",
    icon: CircleSlash,
    title: "Never heard",
    info: "Looked for on every call, and no call has shown them.",
  },
];

/** The row that holds the mistakes callers still hear, and the one for a state newer than this page. */
const HEARD_ROW = "still-heard";
const OTHERS_ROW = "others";
const rowOf = (state: PlatformMistakeState) =>
  REACHING.has(state) ? HEARD_ROW : FOLDS.some((fold) => fold.state === state) ? `state-${state}` : OTHERS_ROW;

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
 * each from the calls (`agents/mistake_board`). Each part is a row that says what it holds.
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
    openFold(document.getElementById(`decide-${linked}`) ? WAITING_ROW : rowOf(linkedState));
    let frame = 0;
    const land = () => {
      // What has to be decided about it, where something has, before how often it is heard.
      const row = document.getElementById(`decide-${linked}`) ?? document.getElementById(linked);
      // The row holding it opens a render later, and a hidden row takes neither scroll nor focus.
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
                what="The call mistakes did not load."
                onRetry={() => void board.refetch()}
              />
            </Panel>
          ) : !data ? (
            <Panel>
              <Skeleton rows={5} label="Loading the call mistakes" />
            </Panel>
          ) : null}
          <div className={OPEN_ALL_UNDER}>
            <FoldGroup rows className="sm:[&>[data-fold-row]>div>h2]:min-w-60">
              {data ? (
                <>
                  {repairs.data && !repairs.error ? (
                    <RepairsPanel data={repairs.data} />
                  ) : (
                    <FoldSection
                      key={repairs.error ? "failed" : "reading"}
                      id={WAITING_ROW}
                      title="Waiting for you"
                      tone="compliance"
                      icon={ClipboardCheck}
                      value={repairs.error ? <RowValue chip={NOT_LOADED()} tone="stop" /> : null}
                      defaultOpen={Boolean(repairs.error)}
                    >
                      {repairs.error ? (
                        <ReadFailure
                          error={repairs.error}
                          what="The repairs did not load."
                          onRetry={() => void repairs.refetch()}
                        />
                      ) : (
                        <Skeleton rows={2} label="Loading the repairs" />
                      )}
                    </FoldSection>
                  )}
                  {reaching.length > 0 ? (
                    <FoldSection
                      id={HEARD_ROW}
                      title="Callers still hear these"
                      tone="test"
                      icon={Ear}
                      value={
                        <RowValue chip={formatCount(reaching.length)} tone="stop">
                          {reaching.map((row) => row.label).join(", ")}
                        </RowValue>
                      }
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
                    </FoldSection>
                  ) : null}
                  {FOLDS.map(({ state, title, info, tone, icon }) => {
                    const rows = data.items.filter((row) => row.state === state);
                    if (rows.length === 0) return null;
                    return (
                      <FoldSection
                        key={state}
                        id={rowOf(state)}
                        title={title}
                        tone={tone}
                        icon={icon}
                        info={<p>{info}</p>}
                        value={formatCountOf(rows.length, "kind")}
                      >
                        <MistakeList rows={rows} label={title} checkedCalls={data.checked_calls} onNote={setNoting} />
                      </FoldSection>
                    );
                  })}
                  {unplaced.length > 0 ? (
                    <FoldSection id={OTHERS_ROW} title="Others" tone="task" icon={ListChecks} value={formatCountOf(unplaced.length, "kind")}>
                      <MistakeList rows={unplaced} label="Others" checkedCalls={data.checked_calls} onNote={setNoting} />
                    </FoldSection>
                  ) : null}
                </>
              ) : null}
              <SharedRules rules={repairs.data?.shared_rules ?? []} />
              <ScriptFixes />
              <SpeechFixes />
            </FoldGroup>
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
  const reason = row.ended_because ? wordsFor(FIX_ENDED_WORDS, row.ended_because) : null;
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
      header: "Last try",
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
      id="script-fixes"
      title="Script fixes"
      tone="script"
      icon={Wrench}
      error={fixes.error}
      data={fixes.data}
      owed={ours > 0 ? `${formatCount(ours)} with our team` : null}
      info={
        <p>
          Pip rewrites the script line that causes a mistake and puts it on calls at once. One with our team is in an
          opening, which Pip never changes. Where the script does not cause it, or the rewrite does not clear it, a rule
          in the agent&apos;s own call rules is tried instead.
        </p>
      }
    >
      {fixes.error ? (
        <ReadFailure error={fixes.error} what="The script fixes did not load." onRetry={() => void fixes.refetch()} />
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
