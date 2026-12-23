"use client";

import Link from "next/link";

import { AgentName } from "@/components/console/agentMark";
import type { DataColumn } from "@/components/console/dataTable";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ANY_LENGTH_LABEL, formatCount, formatCountOf, formatIST } from "@/components/ui";
import {
  SETTING_LABELS,
  SPLIT_STEPS,
  TIER_LABELS,
  formatDay,
  formatMs,
  formatWait,
  settingValueLabel,
  type AgentReplyTimes,
  type AgentTurnSplit,
  type ClientReplyTimes,
  type DayReplyTimes,
  type ReplyTimeFigures,
  type SettingReplyTimes,
  type SlowCall,
  type TierReplyTimes,
  type TurnSplit,
} from "@/lib/api/replyTimes";
import { viewAsHref } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

/**
 * The breakdowns hold more figures than any screen is wide, so they are shown a few at a time:
 * one choice above the tables says which, and each choice fits beside the row's name from 1024px.
 */
export type FigureView = "waits" | "inside" | "problems";
export const FIGURE_VIEWS: readonly { value: FigureView; label: string }[] = [
  { value: "waits", label: "Waits" },
  { value: "inside", label: "Model, voice" },
  { value: "problems", label: "Problems" },
];

/** A column, and what its figure means, said once under the choice instead of behind every head. */
export type FigureColumn<T> = DataColumn<T> & { gloss: string };

const NUMBER = "tabular-nums whitespace-nowrap";

/** A figure with a smaller one under it. One box, or a phone's card sets them apart. */
function Two({ first, second }: { first: string; second: string | null }) {
  return (
    <span className="inline-block">
      {first}
      {second ? <span className="block text-meta text-ink-muted">{second}</span> : null}
    </span>
  );
}

const slowUnder = (ms: number | null | undefined) => (ms == null ? null : `slow ${formatMs(ms)}`);

/** Every breakdown's figures, by the choice that shows them. */
export function figureColumns<T extends ReplyTimeFigures>(view: FigureView): FigureColumn<T>[] {
  const calls: FigureColumn<T> = {
    id: "calls",
    header: "Calls",
    gloss: "Calls with an answer time, of the calls that connected and finished. Calls before 27 Oct 2026 have none.",
    className: NUMBER,
    sort: { value: (row) => row.calls_answer_measured, kind: "number", first: "desc" },
    cell: (row) => (
      <span>
        {formatCount(row.calls_answer_measured)}
        <span className="text-ink-muted"> of {formatCount(row.calls)}</span>
      </span>
    ),
  };
  if (view === "waits") {
    return [
      {
        id: "over",
        header: "Over target",
        gloss: "Calls where more than one answer in ten took longer than the slow target.",
        className: NUMBER,
        sort: { value: (row) => row.calls_over_target, kind: "number", first: "desc" },
        cell: (row) =>
          row.calls_over_target > 0 ? (
            <StatusPill tone="warn">{formatCount(row.calls_over_target)}</StatusPill>
          ) : (
            formatCount(row.calls_over_target)
          ),
      },
      calls,
      {
        id: "typical",
        header: "Usual wait",
        gloss: "The middle call's usual wait for the first word of the answer. A filler line does not count.",
        className: NUMBER,
        sort: { value: (row) => row.answer_typical_ms, kind: "number", first: "desc" },
        cell: (row) => formatWait(row.answer_typical_ms),
      },
      {
        id: "slow",
        header: "Slow wait",
        gloss: "Nine calls in ten had their slowest answers faster than this. Blank below ten calls.",
        className: NUMBER,
        sort: { value: (row) => row.answer_slow_ms, kind: "number", first: "desc" },
        cell: (row) => formatWait(row.answer_slow_ms),
      },
    ];
  }
  if (view === "inside") {
    return [
      {
        id: "first-sound",
        header: "First sound",
        gloss: "The usual wait for any sound from the agent, a filler line included.",
        className: NUMBER,
        sort: { value: (row) => row.first_sound_typical_ms, kind: "number", first: "desc" },
        cell: (row) => formatWait(row.first_sound_typical_ms),
      },
      {
        id: "first-token",
        header: "Model's first word",
        gloss: "From the caller's turn reaching the call service to the first word that can be spoken.",
        className: NUMBER,
        sort: { value: (row) => row.first_token_typical_ms, kind: "number", first: "desc" },
        cell: (row) => formatMs(row.first_token_typical_ms),
      },
      {
        id: "model-own",
        header: "Model alone",
        gloss: "From asking the model to its first output, without the wait around it. Our own call loop only.",
        className: NUMBER,
        sort: { value: (row) => row.thinking_first_byte_typical_ms, kind: "number", first: "desc" },
        cell: (row) => (
          <Two first={formatMs(row.thinking_first_byte_typical_ms)} second={slowUnder(row.thinking_first_byte_slow_ms)} />
        ),
      },
      {
        id: "voice-own",
        header: "Voice alone",
        gloss: "From sending the voice a sentence to its first sound. Our own call loop only.",
        className: NUMBER,
        sort: { value: (row) => row.speaking_first_byte_typical_ms, kind: "number", first: "desc" },
        cell: (row) => (
          <Two first={formatMs(row.speaking_first_byte_typical_ms)} second={slowUnder(row.speaking_first_byte_slow_ms)} />
        ),
      },
    ];
  }
  return [
    {
      id: "slow-problems",
      header: "Replies over 5 s",
      gloss: "Calls with a reply that took more than 5 seconds to start.",
      className: NUMBER,
      sort: { value: (row) => row.slow_reply_problems, kind: "number", first: "desc" },
      cell: (row) => formatCount(row.slow_reply_problems),
    },
    {
      id: "errors",
      header: "Model errors",
      gloss: "Turns the agent said sorry for because no model answered.",
      className: NUMBER,
      sort: { value: (row) => row.model_errors, kind: "number", first: "desc" },
      cell: (row) => formatCount(row.model_errors),
    },
    {
      id: "lookups",
      header: "Knowledge lookups",
      gloss: "Turns on which the agent looked something up in the client's knowledge.",
      className: NUMBER,
      sort: { value: (row) => row.knowledge_turns, kind: "number", first: "desc" },
      cell: (row) => formatCount(row.knowledge_turns),
    },
    calls,
  ];
}

/** The row's name: wide enough for a business name, and in place while a table is scrolled. */
const NAME = { width: "grow", pin: "left-0" } as const;

function AgentCell({
  row,
  detail,
}: {
  row: { tenant_id: string; agent_id?: string | null; agent_name?: string | null; client_name: string };
  detail?: string;
}) {
  return (
    <div>
      <Link href={`/admin/tenants/${row.tenant_id}/agents${row.agent_id && row.agent_name ? `/${row.agent_id}/prompt` : ""}`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
        <AgentName id={row.agent_id} name={row.agent_name ?? "Removed agent"} />
      </Link>
      <span className="block text-meta text-ink-muted">{row.client_name}</span>
      {detail ? <span className="block text-meta text-ink-muted">{detail}</span> : null}
    </div>
  );
}

export const clientColumns = (view: FigureView): DataColumn<ClientReplyTimes>[] => [
  {
    id: "client",
    header: "Client",
    ...NAME,
    sort: { value: (row) => row.client_name },
    cell: (row) => (
      <Link href={`/admin/tenants/${row.tenant_id}`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
        {row.client_name}
      </Link>
    ),
  },
  ...figureColumns<ClientReplyTimes>(view),
];

export const agentColumns = (view: FigureView): DataColumn<AgentReplyTimes>[] => [
  {
    id: "agent",
    header: "Agent",
    ...NAME,
    sort: { value: (row) => row.agent_name },
    cell: (row) => <AgentCell row={row} />,
  },
  ...figureColumns<AgentReplyTimes>(view),
];

export const tierColumns = (view: FigureView): DataColumn<TierReplyTimes>[] => [
  {
    id: "tier",
    header: "Voice",
    ...NAME,
    cell: (row) => <span className="font-semibold text-ink">{wordsFor(TIER_LABELS, row.tier)}</span>,
  },
  ...figureColumns<TierReplyTimes>(view),
];

export const settingColumns = (view: FigureView): DataColumn<SettingReplyTimes>[] => [
  {
    id: "setting",
    header: "Setting",
    ...NAME,
    cell: (row) => (
      <span className="block">
        <span className="font-semibold text-ink">{settingValueLabel(row.value)}</span>
        <span className="block text-meta font-normal text-ink-muted">
          {wordsFor(SETTING_LABELS, row.setting)}
        </span>
      </span>
    ),
  },
  ...figureColumns<SettingReplyTimes>(view),
];

export const dayColumns = (view: FigureView): DataColumn<DayReplyTimes>[] => [
  {
    id: "day",
    header: "Day",
    ...NAME,
    sort: { value: (row) => row.day, first: "desc" },
    cell: (row) => <span className="whitespace-nowrap">{formatDay(row.day)}</span>,
  },
  ...figureColumns<DayReplyTimes>(view),
];

const callCell: DataColumn<SlowCall> = {
  id: "call",
  header: "Call",
  ...NAME,
  cell: (row) => (
    <div>
      <a href={viewAsHref(row.client_slug, `/calls/${row.call_id}`)} className={TEXT_ACTION}>
        {formatIST(row.started_at)}
      </a>
      <span className="block text-meta text-ink-muted">
        {row.client_name} · {row.agent_name ?? "Removed agent"}
      </span>
    </div>
  ),
};

const callFlags: DataColumn<SlowCall> = {
  id: "flags",
  header: "Problems",
  cell: (row) =>
    row.slow_reply || row.model_errors ? (
      <span className="flex flex-col items-start gap-y-1 max-sm:items-end">
        {row.slow_reply && <StatusPill tone="warn">A reply over 5 s</StatusPill>}
        {row.model_errors ? <StatusPill tone="warn">{formatCountOf(row.model_errors, "model error")}</StatusPill> : null}
      </span>
    ) : (
      <span className="text-meta text-ink-muted">None</span>
    ),
};

export function callColumns(view: FigureView): DataColumn<SlowCall>[] {
  if (view === "waits") {
    return [
      callCell,
      { id: "p90", header: "Slow wait", className: NUMBER, cell: (row) => formatWait(row.answer_p90_ms) },
      { id: "typical", header: "Usual wait", className: NUMBER, cell: (row) => formatWait(row.answer_median_ms) },
      { id: "worst", header: "Longest wait", className: NUMBER, cell: (row) => formatWait(row.answer_max_ms) },
      callFlags,
    ];
  }
  if (view === "inside") {
    return [
      callCell,
      { id: "first-sound", header: "First sound, slow", className: NUMBER, cell: (row) => formatWait(row.first_sound_p90_ms) },
      { id: "model-own", header: "Model alone, slow", className: NUMBER, cell: (row) => formatMs(row.thinking_first_byte_p90_ms) },
      { id: "voice-own", header: "Voice alone, slow", className: NUMBER, cell: (row) => formatMs(row.speaking_first_byte_p90_ms) },
      { id: "voice", header: "Voice", cell: (row) => wordsFor(TIER_LABELS, row.voice_tier) },
    ];
  }
  return [
    callCell,
    callFlags,
    {
      id: "lookups",
      header: "Knowledge lookups",
      className: NUMBER,
      cell: (row) => (row.knowledge_turns == null ? "—" : formatCount(row.knowledge_turns)),
    },
  ];
}

/** Where the wait goes: the steps every turn has, or what happens inside them. */
export type SplitView = "steps" | "inside";
export const SPLIT_VIEWS: readonly { value: SplitView; label: string }[] = [
  { value: "steps", label: "Main steps" },
  { value: "inside", label: "Inside the steps" },
];

export function splitColumns<T extends TurnSplit>(view: SplitView): FigureColumn<T>[] {
  const steps = SPLIT_STEPS.filter((step) => step.view === view).map(
    (step): FigureColumn<T> => ({
      id: step.key,
      header: step.label,
      gloss: step.gloss,
      className: NUMBER,
      sort: { value: (row) => row[step.key], kind: "number", first: "desc" },
      cell: (row) => formatMs(row[step.key]),
    }),
  );
  if (view === "inside") {
    return [
      ...steps,
      {
        id: "filler-first",
        header: "Filler first",
        gloss: "Turns whose first sound was a filler line; when their answer began is worked out from the sound queued behind it.",
        className: NUMBER,
        sort: { value: (row) => row.turns_filler_first, kind: "number", first: "desc" },
        cell: (row) => formatCount(row.turns_filler_first),
      },
    ];
  }
  return [
    {
      id: "answer",
      header: "Wait",
      gloss: "The middle turn's wait for the first word of the answer, and the point nine turns in ten were faster than.",
      className: NUMBER,
      sort: { value: (row) => row.answer_ms, kind: "number", first: "desc" },
      cell: (row) => (
        <Two
          first={formatWait(row.answer_ms)}
          second={row.answer_slow_ms == null ? null : `slow ${formatWait(row.answer_slow_ms)}`}
        />
      ),
    },
    ...steps,
    {
      id: "turns",
      header: "Turns",
      gloss: "Turns timed step by step, and on how many calls.",
      className: NUMBER,
      sort: { value: (row) => row.turns_timed, kind: "number", first: "desc" },
      cell: (row) => <Two first={formatCount(row.turns_timed)} second={formatCountOf(row.calls_timed, "call")} />,
    },
  ];
}

export const modeSplitColumns = (view: SplitView): DataColumn<TurnSplit>[] => [
  {
    id: "mode",
    header: "The caller has finished by",
    ...NAME,
    cell: (row) => <span className="font-semibold text-ink">{settingValueLabel(row.turn_detection)}</span>,
  },
  ...splitColumns<TurnSplit>(view),
];

export const agentSplitColumns = (view: SplitView): DataColumn<AgentTurnSplit>[] => [
  {
    id: "agent",
    header: "Agent",
    ...NAME,
    sort: { value: (row) => row.agent_name },
    cell: (row) => <AgentCell row={row} detail={settingValueLabel(row.turn_detection)} />,
  },
  ...splitColumns<AgentTurnSplit>(view),
];
