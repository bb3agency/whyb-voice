"use client";

/**
 * HOW A CALL CAN END: each campaign's and line's own call outcomes (D-836, D-1226).
 *
 * Beside the outcomes every business shares (Missed, Hung up early, Call-back booked,
 * Transferred, Needs you), which the platform decides from what happened, each job has up
 * to eight of its own: a short name, what it means, and how far a call like that moves the
 * lead. The AI drafts them once from the business details and the job's script; the owner
 * edits them here. A call keeps the name it was given, so an edit never rewrites a past call.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleSlash,
  Clock,
  Flag,
  PenLine,
  PhoneOff,
  Plus,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FilterSelect } from "@/components/arc/filter-toolbar";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { SavedTick } from "@/components/console/savedTick";
import { useFormValidation } from "@/components/formValidation";
import { useStageLabel } from "@/lib/api/leadStages";
import { stageLabel as platformStageLabel } from "@/lib/goalStage";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
} from "@/components/ui";
import {
  type CallOutcomeIn,
  type CallOutcomes,
  type CallOutcomesJob,
  type OutcomesJob,
  type LeadMove,
  type SaveCallOutcomes,
  useCallOutcomes,
  useDraftCallOutcomes,
  useSaveCallOutcomes,
} from "@/lib/api/callOutcomes";
import { useAiWithheld } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { FoldSection, NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { LeadPart } from "./LeadPart";
import { OutcomeDot } from "@/app/c/[slug]/calls/callColumns";
import { businessOutcomeKind } from "@/lib/callReview";
import type { Place } from "@/lib/places";
import { AUTOSAVE_DELAY_MS } from "@/lib/autosave";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { examplesFor, type VerticalExamples } from "@/lib/verticalExamples";

type OutcomeExamples = Pick<VerticalExamples, "outcomeLabel" | "outcomeMeaning">;

/** The stage that is the business's goal, whatever it calls it (`lib/goalStage`). */
const GOAL_STAGE: LeadMove = "hot";

/** How far a call can move the lead. Never Won or Lost: those are a person's. */
export const LEAD_MOVES: readonly LeadMove[] = ["contacted", "interested", "hot"];

/** Each move by the stage it reaches, in the business's own names when given. */
export function leadMoveWords(stageLabel: (stage: string) => string = platformStageLabel): Record<LeadMove, string> {
  return { contacted: stageLabel("contacted"), interested: stageLabel("interested"), hot: stageLabel("hot") };
}

/** One row being edited. `key` is the stored key, or null for a new outcome. */
export interface OutcomeRow {
  uid: string;
  key: string | null;
  label: string;
  meaning: string;
  counts_when: string;
  not_when: string;
  lead_status: LeadMove;
}

/** The longest "Counts when" / "Not when" line (`business_outcomes.CONDITION_MAX`). */
const CONDITION_MAX = 120;

let nextUid = 0;
const uid = () => `outcome-${(nextUid += 1)}`;

export function toRows(job: Pick<CallOutcomesJob, "outcomes">): OutcomeRow[] {
  return job.outcomes.map((o) => ({
    uid: uid(),
    key: o.key,
    label: o.label,
    meaning: o.meaning,
    counts_when: o.counts_when,
    not_when: o.not_when,
    lead_status: o.lead_status,
  }));
}

export function toWire(rows: readonly OutcomeRow[]): CallOutcomeIn[] {
  return rows.map((row) => ({
    key: row.key,
    label: row.label.trim(),
    meaning: row.meaning.trim(),
    counts_when: row.counts_when.trim(),
    not_when: row.not_when.trim(),
    lead_status: row.lead_status,
  }));
}

/**
 * The rows once the server's list changed under them. Untouched since the last copy, or
 * exactly what the last save sent, they follow the server (each row keeps its identity, so
 * the field being typed in keeps its focus). Typed on while the save was out, the typing is
 * kept and only learns the keys that save gave its new rows, so the next save updates
 * those outcomes instead of adding them twice.
 */
export function followServer(
  current: readonly OutcomeRow[],
  server: readonly OutcomeRow[],
  before: string,
  sent: string | null,
): OutcomeRow[] {
  const typed = JSON.stringify(toWire(current));
  if (typed === before || typed === sent) {
    return server.map((row, index) => ({ ...row, uid: current[index]?.uid ?? row.uid }));
  }
  if (sent === null) return [...current];
  const sentRows: CallOutcomeIn[] = JSON.parse(sent);
  const taken = new Set(current.map((row) => row.key).filter((key) => key !== null));
  return current.map((row, index) => {
    const given = server[index]?.key ?? null;
    if (row.key !== null || sentRows[index]?.key !== null || given === null || taken.has(given)) return row;
    taken.add(given);
    return { ...row, key: given };
  });
}

const ROW_FIELDS = ["label", "meaning", "counts_when", "not_when", "lead_status"] as const;

function changed(row: OutcomeRow, from: OutcomeRow): boolean {
  return ROW_FIELDS.some((field) => row[field] !== from[field]);
}

/**
 * The latest list with what was typed here put onto it, once somebody else changed the list
 * this editor was opened on (`base`). Each field changed here wins, an outcome added here is
 * added and one deleted here goes; everything else is the latest list's. An outcome the other
 * person deleted comes back only if it was being changed here.
 */
export function ontoLatest(
  base: readonly OutcomeRow[],
  mine: readonly OutcomeRow[],
  latest: readonly OutcomeRow[],
): OutcomeRow[] {
  const find = (rows: readonly OutcomeRow[], key: string | null) =>
    key === null ? undefined : rows.find((row) => row.key === key);
  const out: OutcomeRow[] = [];
  for (const row of latest) {
    const was = find(base, row.key);
    const typed = find(mine, row.key);
    if (was && typed) {
      const fields = ROW_FIELDS.filter((field) => typed[field] !== was[field]);
      out.push({ ...row, uid: typed.uid, ...Object.fromEntries(fields.map((field) => [field, typed[field]])) });
    } else if (!was || changed(row, was)) {
      out.push(row);
    }
  }
  const order = (rows: readonly OutcomeRow[]) => JSON.stringify(rows.map((row) => row.key));
  if (order(base) === order(latest)) {
    const place = (row: OutcomeRow) => mine.findIndex((each) => each.key === row.key);
    out.sort((a, b) => place(a) - place(b));
  }
  for (const row of mine) {
    if (find(latest, row.key)) continue;
    const was = find(base, row.key);
    if (!was || changed(row, was)) out.push({ ...row, key: null });
  }
  return out;
}

/** An outcome just added that nobody has named: it waits here while the finished ones are saved. */
function unnamed(row: OutcomeRow): boolean {
  return row.key === null && row.label.trim() === "";
}

/** `change` over the named rows, with each unnamed one put back where it stood. */
export function aroundUnnamed(
  rows: readonly OutcomeRow[],
  change: (named: OutcomeRow[]) => readonly OutcomeRow[],
): OutcomeRow[] {
  const next = [...change(rows.filter((row) => !unnamed(row)))];
  rows.forEach((row, index) => {
    if (unnamed(row)) next.splice(Math.min(index, next.length), 0, row);
  });
  return next;
}

/** What the rows say, whatever keys they carry: a new outcome has none until it is stored. */
function sameWords(rows: readonly OutcomeRow[]): string {
  return JSON.stringify(toWire(rows).map((row) => ({ ...row, key: null })));
}

/** Why the list cannot be saved yet, said about the list; null when it can. */
export function outcomesProblem(rows: readonly OutcomeRow[], max: number): string | null {
  if (rows.length > max) return `A campaign or line can have at most ${max} outcomes.`;
  const names = rows.map((row) => row.label.trim().toLowerCase());
  if (names.some((name) => name === "")) return "Give every outcome a name.";
  if (new Set(names).size !== names.length) return "Two outcomes have the same name.";
  return null;
}

/** Where the list came from, in one sentence. */
export function originLine(job: Pick<CallOutcomesJob, "starting" | "draft">): string {
  if (job.draft === "queued" || job.draft === "running") {
    return "Writing yours now. Until then, the general ones apply.";
  }
  if (job.starting && job.draft === "skipped") {
    return "General outcomes. AI help was paused or used up.";
  }
  if (job.starting && job.draft === "failed") {
    return "General outcomes. Yours could not be written.";
  }
  if (job.starting) {
    return "General outcomes for now. Yours come once it has a script.";
  }
  return "Written for your business. Changes apply next call.";
}

/** The mutation behind "Write them for me". */
export type DraftOutcomes = UseMutationResult<CallOutcomesJob, Error, { job: OutcomesJob }>;

/**
 * "Write them for me" is offered while the calls still read the general outcomes and its own
 * were never written: the draft never ran, could not be written, or was skipped. The server
 * refuses it otherwise, so the screen does not offer what would be refused.
 */
export function canAskForDraft(job: Pick<CallOutcomesJob, "starting" | "draft">): boolean {
  return job.starting && (job.draft === null || job.draft === "failed" || job.draft === "skipped");
}

/** What an ending is not, said once wherever they are edited. */
const ENDINGS_INFO =
  "Missed, Hung up early, Call-back booked, Transferred and Needs you come from what happened on the call. Your own endings move the person to the stage you pick, never to won or lost.";

const JOB_NOUN = { campaign: "Campaign", line: "Inbound line" } as const;

/** Every campaign and line on What is noted, one at a time. */
export function CallOutcomesView({
  data,
  canWrite,
  save,
  reload,
  draft,
  examples = examplesFor(null),
}: EditorWrites & { data: CallOutcomes; canWrite: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { jobs } = data;
  const job = jobs.find((each) => each.id === selected) ?? jobs[0];
  return (
    <LeadPart
      row
      id="how-calls-end"
      tone="results"
      icon={PhoneOff}
      value={
        jobs.length === 0
          ? "No campaigns or lines yet"
          : jobs.length === 1
            ? endingsInWords(jobs[0]!)
            : `${jobs.length} campaigns and lines, each with its own`
      }
      title="How calls end"
      description="How each campaign and line sorts its calls."
      info={ENDINGS_INFO}
    >
      {!job ? (
        <p className="text-body text-ink-muted">None yet. They show here once you make a campaign or a line.</p>
      ) : (
        <div className="space-y-4">
          {jobs.length > 1 && (
            <FilterSelect
              label="Campaign or line"
              value={job.id}
              options={jobs.map((each) => ({ value: each.id, label: `${each.name}, ${JOB_NOUN[each.kind].toLowerCase()}` }))}
              onChange={setSelected}
            />
          )}
          <OutcomesEditor
            key={job.id}
            job={job}
            max={data.max_outcomes}
            canWrite={canWrite}
            save={save}
            reload={reload}
            draft={draft}
            examples={examples}
          />
        </div>
      )}
    </LeadPart>
  );
}

/**
 * One campaign's or line's own endings, as a row on its page beside what it notes: the agent is
 * only the voice, and the same one may sell on one campaign and collect payments on another (D-1226).
 */
export function JobCallOutcomes({ kind, jobId, canWrite }: { kind: CallOutcomesJob["kind"]; jobId: string; canWrite: boolean }) {
  const { session } = useClientRealm();
  const outcomes = useCallOutcomes(session);
  const save = useSaveCallOutcomes(session);
  const draft = useDraftCallOutcomes(session);
  const examples = useVerticalExamples();
  useActionFeedback(save, { errorDisplay: "inline" });
  useActionFeedback(draft, { errorDisplay: "inline-only" });
  const job = outcomes.data?.jobs.find((each) => each.kind === kind && each.id === jobId);
  // An archived job is not on the list: its calls are over, so there is nothing to sort.
  if (outcomes.data && !job) return null;
  return (
    <FoldSection
      id={`${kind}-endings`}
      title="Endings"
      tone="results"
      icon={PhoneOff}
      info={ENDINGS_INFO}
      hint="How its calls can end, and where each puts the person."
      value={job ? endingsInWords(job) : outcomes.error ? NOT_LOADED() : undefined}
      done={job !== undefined && !job.starting}
    >
      {outcomes.error && !job ? (
        <ProblemNotice what="How its calls can end did not load." error={outcomes.error} onRetry={() => void outcomes.refetch()} />
      ) : !job ? (
        <Skeleton rows={3} label="Loading how its calls can end" />
      ) : (
        <OutcomesEditor
          job={job}
          max={outcomes.data!.max_outcomes}
          canWrite={canWrite}
          save={save}
          draft={draft}
          examples={examples}
          reload={async () => (await outcomes.refetch({ throwOnError: true })).data ?? outcomes.data!}
        />
      )}
    </FoldSection>
  );
}

function endingsInWords(job: CallOutcomesJob): string {
  return job.outcomes.map((outcome) => outcome.label).join(", ") || "Not sorted";
}

type EditorWrites = {
  save: SaveCallOutcomes;
  /** Read the lists again now: what "Load the latest" puts the typing onto. Rejects when it cannot. */
  reload: () => Promise<CallOutcomes>;
  draft: DraftOutcomes;
  /** The account's own examples (`useVerticalExamples`, D-827); trade-neutral without them. */
  examples?: OutcomeExamples;
};

/** What an ending means for the person, as its card's colour and mark: the goal, still open, or spoken
 *  to and nothing more. */
const ENDING_LOOK: Record<LeadMove, { place: Place; icon: LucideIcon }> = {
  hot: { place: "green", icon: CircleCheck },
  interested: { place: "sea", icon: Clock },
  contacted: { place: "rose", icon: CircleSlash },
};

function EndingCard({ row, stage, onOpen }: { row: OutcomeRow; stage: string; onOpen: () => void }) {
  const { place, icon: Icon } = ENDING_LOOK[row.lead_status];
  const meaning = row.meaning.trim();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      data-place={place}
      onClick={onOpen}
      className="press flex h-full w-full flex-col rounded-[1.125rem] bg-(--place-tint) p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:p-4.5"
    >
      <span className="flex w-full items-center gap-2.5">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
          <Icon className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1 text-body font-semibold text-(--place) [overflow-wrap:anywhere]">{row.label.trim() || UNNAMED}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-(--place)" />
      </span>
      {meaning ? <span className="mt-2.5 block text-body text-ink [overflow-wrap:anywhere]">{meaning}</span> : null}
      <span className="mt-auto flex w-full items-center gap-1.5 pt-3 text-meta text-ink-muted">
        <ArrowRight aria-hidden className="size-3.5 shrink-0" />
        <span className="sr-only">Moves them to </span>
        <span className="min-w-0 rounded-full bg-surface px-2.5 py-0.5 font-semibold text-ink [overflow-wrap:anywhere]">{stage}</span>
        {row.lead_status === GOAL_STAGE ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 pl-2 font-semibold text-(--place)">
            <Flag aria-hidden className="size-3.5" />
            Your goal
          </span>
        ) : null}
      </span>
    </button>
  );
}

const UNNAMED = "New outcome";

function OutcomesEditor({
  job,
  max,
  canWrite,
  save,
  reload,
  draft,
  examples = examplesFor(null),
}: EditorWrites & { job: CallOutcomesJob; max: number; canWrite: boolean }) {
  const moveWords = leadMoveWords(useStageLabel());
  const [rows, setRows] = useState<OutcomeRow[]>(() => toRows(job));
  const validation = useFormValidation();
  /** The outcome whose drawer is open. */
  const [opened, setOpened] = useState<string | null>(null);
  // The stored list these rows were opened on. A save names its digest, so it moves only when
  // the rows take in a newer list: never under typing, or the next save would write over
  // somebody else's change as if it had been seen.
  const [base, setBase] = useState(job);
  const saved = useMemo(() => JSON.stringify(toWire(toRows(base))), [base]);
  const finished = rows.filter((row) => !unnamed(row));
  const naming = finished.length < rows.length;
  const dirty = JSON.stringify(toWire(finished)) !== saved;
  useUnsavedGuard(dirty || rows.some((row) => unnamed(row) && row.meaning.trim() !== ""));
  const problem = outcomesProblem(finished, max);
  // The fields stay open while a save is on its way: the list saves itself as it is edited,
  // so locking it during each save would swallow what the owner types next.
  const disabled = !canWrite;
  const withheld = useAiWithheld(useClientRealm().session);
  const wire = JSON.stringify(toWire(finished));
  // The list a save was refused for: not sent again until the owner changes it, so a
  // refusal is read rather than retried every pause.
  const [refused, setRefused] = useState<string | null>(null);
  const { mutate, isPending, reset } = save;
  // Somebody else changed the list first. Nothing is sent until the latest is loaded: every
  // save would be refused the same way.
  const [conflict, setConflict] = useState(false);
  // A newer stored list replaces rows nobody has changed here, each row keeping its identity so
  // a focused field keeps its focus. The list is compared with the last one seen, not with
  // `base`: after a save `base` is ahead of a list that could not be read again.
  const seen = useRef(job.digest);
  useEffect(() => {
    if (isPending || job.digest === seen.current) return;
    if (dirty) {
      // The save whose answer was lost had been done: the list read again since is what was typed.
      if (wire !== refused || sameWords(toRows(job)) !== sameWords(finished)) return;
      seen.current = job.digest;
      setBase(job);
      setRows((current) => aroundUnnamed(current, (mine) => followServer(mine, toRows(job), saved, wire)));
      setRefused(null);
      reset();
      return;
    }
    seen.current = job.digest;
    if (job.digest === base.digest) return;
    setBase(job);
    setRows((current) => aroundUnnamed(current, (mine) => followServer(mine, toRows(job), saved, null)));
    // The typing a refusal held was taken back, so nothing is waiting on the latest any more.
    if (conflict) {
      setConflict(false);
      reset();
    }
    // `finished` is `wire` before it was written out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job, base, conflict, dirty, isPending, refused, reset, saved, wire]);
  const parseOutcomes = (body: string): CallOutcomeIn[] => JSON.parse(body);
  const send = (body: string) => {
    mutate(
      { job, outcomes: parseOutcomes(body), expectedDigest: base.digest },
      {
        onSuccess: (stored) => {
          setBase(stored);
          setRows((current) => aroundUnnamed(current, (mine) => followServer(mine, toRows(stored), saved, body)));
        },
        onError: (error) => {
          if (isChangedElsewhere(error)) setConflict(true);
          else setRefused(body);
        },
      },
    );
  };
  const loadLatest = async () => {
    const latest = (await reload()).jobs.find((each) => each.id === job.id);
    if (latest) {
      seen.current = latest.digest;
      setRows((current) => ontoLatest(toRows(base), current, toRows(latest)));
      setBase(latest);
    }
    reset();
    setConflict(false);
  };

  // Saves on its own once typing pauses and the list is whole (founder, 23 Nov 2026), the
  // script editor's delay. One save at a time: an edit made during a save is sent after it.
  useEffect(() => {
    if (!canWrite || !dirty || problem || isPending || conflict || wire === refused) return;
    const timer = window.setTimeout(() => send(wire), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // `send` is rebuilt each render and reads only what these dependencies cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id, base.digest, canWrite, conflict, dirty, isPending, problem, refused, wire]);

  function patch(id: string, change: Partial<OutcomeRow>) {
    setRows((current) => current.map((row) => (row.uid === id ? { ...row, ...change } : row)));
  }
  function move(index: number, delta: number) {
    setRows((current) => {
      const next = [...current];
      const target = index + delta;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  const [leftBlank, setLeftBlank] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<OutcomeRow | null>(null);
  const add = () => {
    const id = uid();
    setRows((current) => [
      ...current,
      { uid: id, key: null, label: "", meaning: "", counts_when: "", not_when: "", lead_status: "contacted" },
    ]);
    setOpened(id);
  };
  const remove = (id: string) => setRows((current) => current.filter((row) => row.uid !== id));
  // The list saves itself, so a delete is final within a second: asked first, except for an
  // outcome nothing was typed into.
  const askDelete = (row: OutcomeRow) => {
    if (row.key === null && !row.label.trim() && !row.meaning.trim()) remove(row.uid);
    else setDeleting(row);
  };

  const at = rows.findIndex((each) => each.uid === opened);
  const row = rows[at];
  const close = () => setOpened(null);
  const named = row?.label.trim() || "this outcome";
  const submitNow = validation.onSubmit(() => {
    if (disabled || !dirty || problem || isPending || conflict) return;
    send(wire);
  });
  // How the saving stands, said where the typing is: in the open drawer, which covers the list.
  const trouble =
    save.error || conflict ? (
      <div className="w-full space-y-3">
        {save.error && <ProblemNotice error={save.error} />}
        {conflict && <LoadTheLatest onLoad={loadLatest} />}
      </div>
    ) : null;
  const state = (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3" role="status" aria-live="polite">
      <SavedTick at={save.isSuccess && !dirty ? save.submittedAt : 0} />
      <span className="text-meta text-ink-muted">
        {conflict
          ? "Not saved yet. Load the latest first."
          : problem
            ? `Not saved yet: ${problem}`
            : isPending || (dirty && wire !== refused)
              ? "Saving…"
              : dirty
                ? "Not saved. Change it to try again."
                : naming
                  ? "Name the new outcome to save it."
                  : "Changes save on their own. Sorted calls keep their outcome."}
      </span>
    </div>
  );

  return (
    <form noValidate className="space-y-4" onSubmit={submitNow}>
      <p className="max-w-prose text-meta text-ink-muted [text-wrap:pretty]">{originLine(job)}</p>
      {canWrite && canAskForDraft(job) && (
        <div className="space-y-2">
          <ActionButton
            variant="secondary"
            status={draft.isPending ? "pending" : "idle"}
            pendingLabel="Asking…"
            disabled={withheld !== null}
            title={withheld ?? undefined}
            waitingFor={dirty ? "Your changes are saving; ask once they are saved." : null}
            onClick={() => draft.mutate({ job })}
          >
            <PenLine aria-hidden className="h-4 w-4" />
            Write them for me
          </ActionButton>
          {draft.error && <ProblemNotice error={draft.error} />}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-body text-ink-muted">No outcomes of your own. Calls still get sorted.</p>
      ) : (
        <ul aria-label="How its calls can end" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {rows.map((each) => (
            <li key={each.uid}>
              <EndingCard row={each} stage={moveWords[each.lead_status]} onOpen={() => setOpened(each.uid)} />
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        className={SECONDARY_BUTTON}
        disabled={disabled || rows.length >= max}
        onClick={add}
      >
        <Plus aria-hidden className="h-4 w-4" />
        {rows.length >= max ? `At most ${max} outcomes` : "Add an outcome"}
      </button>

      {row ? (
        <Drawer
          key={row.uid}
          open
          onClose={close}
          // The list keeps what is typed and saves it by itself, so closing asks nothing.
          dirty={false}
          title={row.label.trim() || UNNAMED}
          footer={
            <>
              {trouble}
              {state}
              <button type="button" className={SECONDARY_BUTTON} onClick={close}>
                Done
              </button>
            </>
          }
        >
          <form
            noValidate
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              // The drawer stands outside the list in the page and inside it in React.
              event.stopPropagation();
              submitNow(event);
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <div>
                <label className="block">
                  <span className={FIELD_LABEL}>Outcome name</span>
                  <input
                    {...validation.field(`label-${row.uid}`, "Give this outcome a name.")}
                    required
                    onBlur={() => setLeftBlank(row.label.trim() === "" ? row.uid : null)}
                    maxLength={40}
                    value={row.label}
                    disabled={disabled}
                    onChange={(event) => patch(row.uid, { label: event.target.value })}
                    placeholder={`${examples.outcomeLabel}`}
                    className={FIELD}
                  />
                </label>
                {validation.error(`label-${row.uid}`)}
                {leftBlank === row.uid && row.label.trim() === "" && !validation.message(`label-${row.uid}`) ? (
                  <p className="mt-1 text-meta text-danger">Give this outcome a name.</p>
                ) : null}
              </div>
              <label className="block">
                {/* The dot the call log draws for calls filed here, so the colour is learnt where it
                    is chosen. */}
                <span className={`${FIELD_LABEL} flex items-center gap-1.5`}>
                  Moves them to
                  <OutcomeDot kind={businessOutcomeKind(row.key, row.lead_status)} />
                </span>
                <select
                  value={row.lead_status}
                  disabled={disabled}
                  onChange={(event) => patch(row.uid, { lead_status: event.target.value as LeadMove })}
                  className={FIELD}
                >
                  {LEAD_MOVES.map((value) => (
                    <option key={value} value={value}>
                      {moveWords[value]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="mt-3 block">
              <span className={FIELD_LABEL}>What it means</span>
              {/* A box that grows with its text (two lines where the browser cannot), not a
                  one-line input: the meaning is a sentence of up to 200 letters, and a
                  one-line box showed a phone only its first thirty. It stays one line of
                  text: a typed or pasted line break becomes a space. */}
              <textarea
                rows={2}
                maxLength={200}
                value={row.meaning}
                disabled={disabled}
                onChange={(event) =>
                  patch(row.uid, { meaning: event.target.value.replace(/\s*\r?\n\s*/g, " ") })
                }
                placeholder={`${examples.outcomeMeaning}`}
                className={`${FIELD} field-sizing-content min-h-16 resize-none`}
              />
            </label>
            {/* Two short lines that tell close outcomes apart: what makes a call this
                one, and the nearest call that is not. Read by the call notes as written. */}
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={FIELD_LABEL}>Counts when</span>
                <input
                  maxLength={CONDITION_MAX}
                  value={row.counts_when}
                  disabled={disabled}
                  onChange={(event) => patch(row.uid, { counts_when: event.target.value })}
                  placeholder="They say yes to it"
                  className={FIELD}
                />
              </label>
              <label className="block">
                <span className={FIELD_LABEL}>Not when</span>
                <input
                  maxLength={CONDITION_MAX}
                  value={row.not_when}
                  disabled={disabled}
                  onChange={(event) => patch(row.uid, { not_when: event.target.value })}
                  placeholder="They only want time to think"
                  className={FIELD}
                />
              </label>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button type="button" onClick={() => move(at, -1)} disabled={disabled || at === 0} aria-label={`Move ${named} up`} title="Move up" className={SECONDARY_BUTTON_SM}>
                <ChevronUp aria-hidden className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => move(at, 1)} disabled={disabled || at === rows.length - 1} aria-label={`Move ${named} down`} title="Move down" className={SECONDARY_BUTTON_SM}>
                <ChevronDown aria-hidden className="h-4 w-4" />
              </button>
              <span aria-hidden className="mx-1 h-5 w-px bg-line" />
              <button type="button" onClick={() => askDelete(row)} disabled={disabled} aria-label={`Delete ${named}`} className={SECONDARY_BUTTON_SM}>
                <Trash2 aria-hidden className="h-4 w-4" />
                Delete
              </button>
            </div>
          </form>
        </Drawer>
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${deleting.label.trim() || "this outcome"}”?`}
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          error={null}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            remove(deleting.uid);
            setDeleting(null);
          }}
        >
          <p>New calls are no longer sorted under it.</p>
          <p>Calls already sorted keep it.</p>
        </ConfirmDialog>
      ) : null}

      {/* In the flow of the page, not held at the foot of the window: held there it stood over the
          first line whenever only the top of the section was in view. */}
      {row ? null : (
        <div className="space-y-3 border-t border-line pt-3">
          {trouble}
          {state}
        </div>
      )}
    </form>
  );
}
