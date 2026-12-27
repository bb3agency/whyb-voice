"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, AudioLines, Hash, History, LifeBuoy, ListChecks } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { lastCallWords } from "@/app/admin/lastCall";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { Checklist } from "@/components/console/checklist";
import { InfoTip } from "@/components/console/infoTip";
import { PageStack, Panel } from "@/components/console/panel";
import { OPEN_ALL_UNDER, RowValue } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  NoticeBox,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import {
  useEngineSwitch,
  useClientsToMove,
  type EngineSwitch,
  type SwitchEngine,
  type SwitchRun,
} from "@/lib/api/engineSwitch";
import { engineInSentence } from "@/lib/engineLabel";

import { ToolFold } from "../ToolFold";
import { SwitchDrawer, without } from "./SwitchDrawer";
import { SwitchProgress } from "./SwitchProgress";

/**
 * Which voice engine runs, and changing it.
 *
 * One question leads: what is running now, is it answering, and what is left of its set-up.
 * Then the switch under way, if there is one, and a row each for its set-up, the engines that could
 * take over, the numbers that cannot move and the last switch.
 */
export function EngineSwitchScreen() {
  const query = useEngineSwitch();
  const access = useAdminAccess("platform:config", "switch the voice engine");
  // A read that fails keeps the last answer. It is put out of sight, because "ready" from a minute
  // ago is exactly what nobody should switch on, but not taken down: the switch may be open with
  // its reason typed, and the server checks everything again.
  const state = query.data;
  if (access.refused) {
    return (
      <PageStack>
        <CampaignTop list />
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }
  return (
    <PageStack>
      <CampaignTop list />
      {query.error !== null && (
        <Panel>
          <ReadFailure error={query.error} what="The engines did not load." onRetry={() => void query.refetch()} />
        </Panel>
      )}
      {query.isLoading ? (
        <Panel>
          <Skeleton rows={5} label="Loading the engines" />
        </Panel>
      ) : (
        state !== undefined && (
          <div hidden={query.error !== null} className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem)">
            <Board state={state} />
          </div>
        )
      )}
    </PageStack>
  );
}

function Board({ state }: { state: EngineSwitch }) {
  const [choosing, setChoosing] = useState<SwitchEngine | null>(null);
  // The button that opened the drawer goes with the switch it started, so the reader is put on
  // the switch itself: its heading says which way and how far.
  const progress = useRef<HTMLHeadingElement>(null);
  const [switched, setSwitched] = useState(false);
  useEffect(() => {
    if (!switched || choosing !== null || !progress.current) return;
    progress.current.focus();
    setSwitched(false);
  }, [switched, choosing, state.run]);
  const inUse = state.engines.find((engine) => engine.selected);
  const others = state.engines.filter((engine) => !engine.selected);
  const open = state.run?.status === "running" || state.run?.status === "paused";
  const ready = others.find((engine) => engine.ready && !engine.held);
  const goBack = others.find((engine) => engine.engine === state.run?.from_engine) ?? null;
  return (
    <>
      {inUse && (
        <InUse
          engine={inUse}
          ready={ready}
          moving={open}
          onSwitch={setChoosing}
        />
      )}

      {/* In sight, not a row, for as long as it runs or waits for somebody. */}
      {state.run && open && (
        <Panel>
          <SwitchProgress run={state.run} heading={progress} goBack={goBack} onGoBack={setChoosing} />
        </Panel>
      )}

      {/* These follow a card with no tabs over them, so Open all goes under the rows. */}
      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className="sm:[&>[data-fold-row]>div>h2]:min-w-64">
          {inUse && inUse.checks.length > 0 && <SetUp engine={inUse} paused={state.run?.status === "paused"} />}
          {others.map((engine) => (
            <OtherEngine
              key={engine.engine}
              engine={engine}
              backup={others.length === 1 && engine.ready}
              onChoose={() => setChoosing(engine)}
            />
          ))}
          {inUse && <NumbersToReplace inUse={inUse} />}
          {state.run && !open && <LastMove run={state.run} goBack={goBack} onGoBack={setChoosing} />}
        </FoldGroup>
      </div>

      {choosing && (
        <SwitchDrawer
          engine={choosing}
          selected={state.selected === choosing.engine}
          onClose={() => setChoosing(null)}
          onSwitched={() => setSwitched(true)}
        />
      )}
    </>
  );
}

/** The engine that carries every call, and whether it answers. */
function InUse({
  engine,
  ready,
  moving,
  onSwitch,
}: {
  engine: SwitchEngine;
  /** Another engine that could take the calls instead. */
  ready: SwitchEngine | undefined;
  /** A switch is under way, so another one is not offered here. */
  moving: boolean;
  onSwitch: (engine: SwitchEngine) => void;
}) {
  return (
    <Panel>
      <section aria-labelledby="engine-in-use" className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
          <span
            aria-hidden
            data-place="green"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)"
          >
            <AudioLines className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1 basis-52">
            <h2 id="engine-in-use" className="text-heading text-ink">
              {engine.label}
            </h2>
            <p className="text-body text-ink-muted">
              {engine.held ? "Holds every call" : "Takes every call"}, {agentsLine(engine)}{" "}
              <InfoTip label="the engine in use">
                One engine places and answers every call. After a switch, calls in progress finish where they are.
              </InfoTip>
            </p>
          </div>
          <StatusPill tone={engine.held ? "stop" : "ok"}>{engine.held ? "Not answering" : "Answering"}</StatusPill>
          <Link
            href={`/admin/ops/engine/${engine.engine}`}
            className={SECONDARY_BUTTON_SM}
            aria-label={`Its settings: ${engine.label}`}
          >
            Its settings
          </Link>
        </div>
        {engine.held && (
          <NoticeBox
            tone="stop"
            title={`${engine.label} is not answering${
              engine.held_since ? ` since ${formatIST(engine.held_since)}` : ""
            }`}
            action={
              ready &&
              !moving && (
                <button type="button" className={PRIMARY_BUTTON} onClick={() => onSwitch(ready)}>
                  Switch to {engineInSentence(ready.label)}
                </button>
              )
            }
          >
            <p className="mt-1">
              Outgoing calls wait and start again by themselves.
              {ready ? ` ${ready.label} is ready if you would rather not wait.` : ""}
            </p>
          </NoticeBox>
        )}
      </section>
    </Panel>
  );
}

/** What is left of the set-up of the engine in use: open while a step it cannot do without is. */
function SetUp({
  engine,
  paused,
}: {
  engine: SwitchEngine;
  /** The switch under way is paused, and its Resume is then the page's main button. */
  paused: boolean;
}) {
  const next = engine.checks.find((check) => !check.ok && !check.optional);
  const needed = engine.checks.filter((check) => !check.ok && !check.optional).length;
  const step = (code: string) => `/admin/ops/engine/${engine.engine}?step=${code}`;
  return (
    <FoldSection
      id="engine-set-up"
      title="Its set-up"
      tone="settings"
      icon={ListChecks}
      defaultOpen={needed > 0 ? true : undefined}
      value={
        <RowValue chip={needed > 0 ? `${formatCount(needed)} to do` : null}>
          {formatCount(engine.checks.filter((check) => check.ok).length)} of {formatCount(engine.checks.length)} done
        </RowValue>
      }
      done={needed === 0}
    >
      <Checklist
        label={`Set up ${engineInSentence(engine.label)}`}
        emphasizeNext
        foldDone
        items={engine.checks.map((check) => ({
          id: check.code,
          label: check.label,
          state: check.ok ? "done" : "todo",
          detail: check.ok ? undefined : check.missing,
          action: (
            <Link
              href={step(check.code)}
              // One filled button a page: while it is down, that is the switch above, and while a switch is paused, its Resume.
              className={check === next && !engine.held && !paused ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM}
              aria-label={`${check.ok ? "Open" : "Set up"}: ${check.label}`}
            >
              {check.ok ? "Open" : "Set up"}
            </Link>
          ),
        }))}
      />
    </FoldSection>
  );
}

/** What a switch leaves to a person: a number cannot move. Who, and what next, is New numbers'. */
function NumbersToReplace({ inUse }: { inUse: SwitchEngine }) {
  const left = useClientsToMove(inUse.engine);
  if (left.error === null && (!left.data || left.data.clients === 0)) return null;
  return (
    <ToolFold
      id="engine-numbers"
      title="Numbers that would not move"
      tone="compliance"
      icon={Hash}
      read={left.error !== null ? "failed" : "read"}
      value={left.data ? <RowValue>{formatCountOf(left.data.clients, "client")}</RowValue> : null}
      action={
        // A phone has no room for it beside the name and the count: there it is inside.
        <Link href="/admin/new-numbers" className={`${SECONDARY_BUTTON_SM} max-sm:hidden`}>
          Open New numbers
        </Link>
      }
    >
      {left.error !== null ? (
        <ProblemNotice error={left.error} what="The clients not on a new number did not load." onRetry={() => void left.refetch()} />
      ) : left.data ? (
        <>
          <p className="text-body font-semibold text-ink">
            {formatCountOf(left.data.clients, "client")} not on a new number
          </p>
          <p className="mt-1 max-w-prose text-body text-ink-muted">
            {inUse.label} cannot use their old numbers
            {left.data.without === 0
              ? ""
              : left.data.without === left.data.clients
                ? ", and nobody has another yet"
                : `, and ${without(left.data.without, "no other yet")}`}
            .
          </p>
          <Link href="/admin/new-numbers" className={`${SECONDARY_BUTTON_SM} mt-3 sm:hidden`}>
            Open New numbers
          </Link>
        </>
      ) : null}
    </ToolFold>
  );
}

/** A switch that ended. The agents it left behind are said on the folded row, which then stands open. */
function LastMove({
  run,
  goBack,
  onGoBack,
}: {
  run: SwitchRun;
  goBack: SwitchEngine | null;
  onGoBack: (engine: SwitchEngine) => void;
}) {
  const calledOff = run.status === "cancelled";
  const left = calledOff ? 0 : run.failures.length;
  return (
    <FoldSection
      id="engine-last-move"
      title="Last move"
      tone="results"
      icon={History}
      defaultOpen={left > 0 ? true : undefined}
      value={
        <RowValue
          chip={left > 0 ? `${formatCount(left)} not moved` : calledOff ? "Called off" : null}
          tone={left > 0 ? "warn" : "neutral"}
        >
          {run.total > 0 ? `${formatCount(run.moved)} of ${formatCountOf(run.total, "agent")}` : "No agents to move"}
          {run.finished_at ? `, ${lastCallWords(run.finished_at)}` : ""}
        </RowValue>
      }
      done={!calledOff && left === 0}
    >
      <SwitchProgress run={run} goBack={goBack} onGoBack={onGoBack} headingLevel={3} />
    </FoldSection>
  );
}

function agentsLine(engine: SwitchEngine): string {
  const here = `${formatCountOf(engine.agents, "agent")} on it.`;
  if (engine.left_behind === 0) return here;
  return `${here} ${formatCount(engine.left_behind)} moved away, still finishing a call or holding a number.`;
}

/** An engine that carries no calls now: whether it could, and what it still needs. */
function OtherEngine({
  engine,
  backup,
  onChoose,
}: {
  engine: SwitchEngine;
  /** The one other engine, and it is ready: what the calls go to if the one in use fails. */
  backup: boolean;
  onChoose: () => void;
}) {
  const missing = engine.checks.filter((check) => !check.ok);
  const next = missing.find((check) => !check.optional);
  const settings = `/admin/ops/engine/${engine.engine}`;
  return (
    <FoldSection
      id={`engine-${engine.engine}`}
      title={backup ? `${engine.label}, the backup` : engine.label}
      tone="settings"
      icon={LifeBuoy}
      value={
        <RowValue chip={engine.held ? "Not answering" : null} tone="stop">
          {engine.ready
            ? "Ready to take over"
            : `${formatCount(engine.checks.length - missing.length)} of ${formatCount(engine.checks.length)} done`}
        </RowValue>
      }
      action={
        engine.ready ? (
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            aria-label={`Switch to ${engineInSentence(engine.label)}`}
            onClick={onChoose}
          >
            <ArrowLeftRight aria-hidden className="h-3.5 w-3.5" />
            <span>
              Switch<span className="max-sm:hidden"> to it</span>
            </span>
          </button>
        ) : (
          <Link href={settings} className={SECONDARY_BUTTON_SM} aria-label={`Set up ${engine.label}`}>
            Set up
          </Link>
        )
      }
    >
      <div className="space-y-2">
        {next ? (
          <p className="text-body text-ink">
            {formatCount(engine.checks.length - missing.length)} of {formatCount(engine.checks.length)} steps done. Next:{" "}
            {next.label}. {next.missing}
          </p>
        ) : (
          <p className="text-body text-ink">Everything it needs is set up.</p>
        )}
        <p className="text-body text-ink-muted">{agentsLine(engine)}</p>
        {engine.ready ? (
          <Link href={settings} className={`${TEXT_ACTION} mx-0`} aria-label={`Its settings: ${engine.label}`}>
            Its settings
          </Link>
        ) : null}
      </div>
    </FoldSection>
  );
}
