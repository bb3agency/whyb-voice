import Link from "next/link";

import { loadShedModeCopy } from "@/app/admin/ops/opsLanguage";
import { formatCount } from "@/components/ui";
import type { DeadLetterQueue, EngineDrift, PlatformState } from "@/lib/api/admin";
import type { CallsStopped } from "@/lib/api/balances";

import type { EngineHealthState } from "./EngineHealthPanel";
import type { DeadLetterState, EngineDriftState } from "./opsSurfaceState";

type Tone = "ok" | "warn" | "danger" | "unknown";

/** Full names, so the build keeps them. The colour of how it is, not of a part of the console. */
const GROUND: Record<Tone, string> = {
  ok: "bg-success-soft text-success",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
  unknown: "bg-ink/[0.05] text-ink-muted",
};

/**
 * The platform at a glance, over everything else: each the SERVER's value, and each a link to the row
 * that owns it (`onJump` opens it). A slowdown that is on stands among them; one that is off is said on
 * its own row.
 *
 * There is no default state here: a platform row that could not be read renders every fact as
 * "Unknown", never as "Running" — the one line this screen must not get wrong is whether outbound
 * calling is stopped. While the first read is on its way each fact is a grey bar, because "Unknown"
 * then reads as a system nobody can see.
 */
export function OpsStatusStrip({
  platform,
  stopped,
  deadLetters,
  engineDrift,
  health,
  onJump,
}: {
  platform: PlatformState | undefined;
  /** Calls stop without the switch too: a service every call needs has run out. */
  stopped: CallsStopped;
  deadLetters: DeadLetterState;
  engineDrift: EngineDriftState;
  health: EngineHealthState;
  onJump: (id: string) => void;
}) {
  // Both summaries travel on the platform row, so one still loading means all are.
  const waiting = !platform && deadLetters.status === "loading";
  const unknown = { value: waiting ? null : "Unknown", tone: "unknown" as const };
  const outbound = !platform
    ? unknown
    : platform.outbound_halted
      ? { value: "Halted", tone: "danger" as const }
      : CALLS[stopped];
  const stuck = deadLetters.status === "read" ? stuckFact(deadLetters.queue) : unknown;
  const drift = engineDrift.status === "read" ? driftFact(engineDrift.drift) : unknown;
  const slowed = platform && platform.load_shed_mode !== "normal";

  return (
    <dl className={`grid grid-cols-2 max-[18rem]:grid-cols-1 gap-3 ${slowed ? "*:last:col-span-2 lg:grid-cols-3 xl:grid-cols-5 xl:*:last:col-span-1" : "lg:grid-cols-4"}`}>
      {/* While calls run there is nothing under it to open: the switch is at the top of the page. */}
      <Fact
        id="outbound"
        label="Outgoing calls"
        onJump={platform && !platform.outbound_halted ? null : onJump}
        href={platform && !platform.outbound_halted && (stopped === "stopped" || stopped === "unread") ? "/admin/balances" : undefined}
        {...outbound}
      />
      <Fact id="engine-health" label="Voice platform" onJump={onJump} {...healthFact(health)} />
      <Fact id="drift" label="Agents that differ" onJump={onJump} {...drift} />
      <Fact id="stuck" label="Stuck messages" onJump={onJump} {...stuck} />
      {slowed ? (
        <Fact id="slowdown" label="Slowdown" onJump={onJump} value={loadShedModeCopy(platform.load_shed_mode).name} tone="danger" />
      ) : null}
    </dl>
  );
}

/** Outgoing calls while nobody has halted them. */
const CALLS: Record<CallsStopped, { value: string | null; tone: Tone }> = {
  stopped: { value: "Stopped", tone: "danger" },
  no: { value: "Running", tone: "ok" },
  unread: { value: "Not checked", tone: "unknown" },
  reading: { value: null, tone: "unknown" },
};

function healthFact(health: EngineHealthState): { value: string | null; tone: Tone } {
  if (health.status !== "read") return { value: health.status === "loading" ? null : "Unknown", tone: "unknown" };
  if (health.health.held) return { value: "Dials held", tone: "danger" };
  if (health.health.run_is_outage) return { value: "Failing", tone: "danger" };
  return { value: "Answering", tone: "ok" };
}

type FactValue = { value: string; tone: Tone };

/** The value's own height, so nothing below moves when the facts arrive. */
const WAITING_BAR = "block h-7 w-20 animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none dark:bg-white/10";

/**
 * Not delivered = failed, or pending longer than the retry loop can hold a message. A stopped
 * worker fails nothing, so counting only failed messages read "0" over a queue that had not
 * moved in weeks. An older server that does not send the pending count cannot vouch for
 * "nothing stuck", so its zero is not green.
 */
export function stuckFact(
  // `stalled_pending` optional: an older server does not send it (the reason for "unknown").
  queue: Pick<DeadLetterQueue, "depth"> & Partial<Pick<DeadLetterQueue, "stalled_pending">>,
): FactValue {
  const stalled: number | undefined = queue.stalled_pending;
  const total = queue.depth + (stalled ?? 0);
  // Failed ones wait for a person; pending ones may still go by themselves.
  if (total > 0) return { value: `${formatCount(total)} not delivered`, tone: queue.depth > 0 ? "danger" : "warn" };
  return { value: "None", tone: stalled === undefined ? "unknown" : "ok" };
}

/** Drift is green only when every live agent was checked and none drifted. */
export function driftFact(drift: EngineDrift): FactValue {
  if (drift.out_of_sync > 0) return { value: formatCount(drift.out_of_sync), tone: "warn" };
  const unchecked = drift.never_checked + drift.undetermined;
  if (drift.live_agents > 0 && unchecked >= drift.live_agents) {
    return { value: "Not checked", tone: "unknown" };
  }
  if (unchecked > 0) return { value: `${formatCount(unchecked)} not checked`, tone: "unknown" };
  return { value: drift.live_agents > 0 ? "None" : "None to check", tone: "ok" };
}

/** Its ::after makes the whole tile the target. */
const WHOLE_TILE =
  "after:absolute after:inset-0 after:rounded-xl after:transition-colors after:duration-(--duration-fast) hover:after:bg-ink/[0.04] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand";

function Fact({
  id,
  label,
  value,
  tone,
  onJump,
  href,
}: {
  id: string;
  /** Null where nothing on the page says more. */
  onJump: ((id: string) => void) | null;
  /** Another page, where that is the one that says more. */
  href?: string;
  label: string;
  /** `null` until the first read answers. */
  value: string | null;
  tone: Tone;
}) {
  return (
    <div className={`relative min-w-0 rounded-xl px-3.5 py-3 ${value === null ? GROUND.unknown : GROUND[tone]}`}>
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="text-title leading-7 [overflow-wrap:anywhere]">
        {value === null ? (
          <>
            <span aria-hidden className={WAITING_BAR} />
            <span className="sr-only">Loading</span>
          </>
        ) : href ? (
          <Link href={href} className={WHOLE_TILE}>
            {value}
          </Link>
        ) : onJump ? (
          <a href={`#${id}`} onClick={() => onJump(id)} className={WHOLE_TILE}>
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
