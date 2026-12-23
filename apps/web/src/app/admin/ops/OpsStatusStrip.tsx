import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { loadShedModeCopy } from "@/app/admin/ops/opsLanguage";
import { formatCount, type NoticeTone } from "@/components/ui";
import type { DeadLetterQueue, EngineDrift, PlatformState } from "@/lib/api/admin";

import type { DeadLetterState, EngineDriftState } from "./opsSurfaceState";

type Tone = "ok" | "warn" | "danger" | "unknown";

const PILL: Record<Tone, NoticeTone> = { ok: "ok", warn: "warn", danger: "stop", unknown: "neutral" };

/**
 * The platform at a glance, above the switches: five facts, each the SERVER's value and
 * each a link to the panel that owns it (`onJump` opens the ones that fold).
 *
 * There is no default state here either: a platform row that could not be read renders every
 * fact as "Unknown", never as "Running" — the one line this screen must not get wrong is
 * whether outbound calling is stopped. While the first read is on its way each fact is a grey
 * bar, because "Unknown" then reads as a system nobody can see.
 */
export function OpsStatusStrip({
  platform,
  deadLetters,
  engineDrift,
  onJump,
}: {
  platform: PlatformState | undefined;
  deadLetters: DeadLetterState;
  engineDrift: EngineDriftState;
  onJump: (id: string) => void;
}) {
  // Both summaries travel on the platform row, so one still loading means all five are.
  const waiting = !platform && deadLetters.status === "loading";
  const unknown = { value: waiting ? null : "Unknown", tone: "unknown" as const };
  const outbound = platform
    ? platform.outbound_halted
      ? { value: "Halted", tone: "danger" as const }
      : { value: "Running", tone: "ok" as const }
    : unknown;
  const slowdown = platform
    ? {
        value: loadShedModeCopy(platform.load_shed_mode).name,
        tone: platform.load_shed_mode === "normal" ? ("ok" as const) : ("warn" as const),
      }
    : unknown;
  // D-692: WHYB Voice does not register as a telemarketer and no outbound gate asks for it,
  // so an absent registration is the expected state rather than an alarm.
  const registration = platform
    ? platform.tm_registration.is_live
      ? { value: "Live", tone: "ok" as const }
      : { value: "Not required", tone: "unknown" as const }
    : unknown;
  const stuck = deadLetters.status === "read" ? stuckFact(deadLetters.queue) : unknown;
  const drift = engineDrift.status === "read" ? driftFact(engineDrift.drift) : unknown;

  return (
    <Panel>
      <dl className="grid grid-cols-2 max-[18rem]:grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-[repeat(5,auto)] lg:gap-x-4 xl:gap-x-6">
        <Fact id="outbound" label="Outgoing calls" onJump={onJump} {...outbound} />
        <Fact id="slowdown" label="Slowdown" onJump={onJump} {...slowdown} />
        <Fact id="registration" label="Our registration" onJump={onJump} {...registration} />
        <Fact id="stuck" label="Stuck messages" onJump={onJump} {...stuck} />
        <Fact id="drift" label="Engine agents" onJump={onJump} {...drift} />
      </dl>
    </Panel>
  );
}

type FactValue = { value: string; tone: Tone };

/** A pill's own height, so nothing below moves when the facts arrive. */
const WAITING_BAR = "block h-6 w-20 animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none dark:bg-white/10";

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
  if (total > 0) return { value: `${formatCount(total)} not delivered`, tone: "warn" };
  return { value: "None", tone: stalled === undefined ? "unknown" : "ok" };
}

/** Drift is green only when every live agent was checked and none drifted. */
export function driftFact(drift: EngineDrift): FactValue {
  if (drift.out_of_sync > 0) return { value: `${formatCount(drift.out_of_sync)} differ`, tone: "warn" };
  const unchecked = drift.never_checked + drift.undetermined;
  if (drift.live_agents > 0 && unchecked >= drift.live_agents) {
    return { value: "Not checked", tone: "unknown" };
  }
  if (unchecked > 0) return { value: `${formatCount(unchecked)} not checked`, tone: "unknown" };
  return { value: "0 differ", tone: "ok" };
}

function Fact({
  id,
  label,
  value,
  tone,
  onJump,
}: {
  id: string;
  onJump: (id: string) => void;
  label: string;
  /** `null` until the first read answers. */
  value: ReactNode;
  tone: Tone;
}) {
  return (
    <div className="min-w-0 min-[18rem]:last:col-span-2 lg:last:col-span-1">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="mt-1">
        {value === null ? (
          <span className="flex items-center touch:min-h-11">
            <span aria-hidden className={WAITING_BAR} />
            <span className="sr-only">Loading</span>
          </span>
        ) : (
          <a
            href={`#${id}`}
            onClick={() => onJump(id)}
            className="inline-flex max-w-full items-center rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
          >
            <StatusPill tone={PILL[tone]} wrap>
              {value}
            </StatusPill>
          </a>
        )}
      </dd>
    </div>
  );
}
