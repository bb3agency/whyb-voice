"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, TriangleAlert } from "lucide-react";

import type { AdminAccess } from "@/app/admin/access";
import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "@/app/admin/ops/FormFoot";
import { configHref } from "@/app/admin/ops/config/configSections";
import { useLanded } from "@/app/admin/useLanded";
import { HAIRLINE_LIST } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatCount,
  formatIST,
  formatRupeeRateExact,
} from "@/components/ui";
import {
  useCheckLoopPlace,
  useLoopPlaces,
  useMoveLoop,
  type LoopCheck,
  type LoopHosting,
  type LoopPlace,
  type LoopPlaces,
  type VoiceServer,
} from "@/lib/api/loopPlace";

import { STEP_FOLD } from "./rows";

const NAME: Record<LoopPlace, string> = {
  own_server: "Our own server",
  pipecat_cloud: "Pipecat Cloud",
};
const IN_SENTENCE: Record<LoopPlace, string> = {
  own_server: "our own server",
  pipecat_cloud: "Pipecat Cloud",
};

const STEP: Record<LoopCheck["steps"][number]["step"], string> = {
  address: "Address",
  answers: "Answers",
  opens: "Opens a call",
  secret: "Our secret",
  signature: "Signed calls",
  version: "Version",
};

/**
 * Where the next call goes, and the one action that changes it. Both places stand side by side:
 * each can be checked with a call nobody is on, and the one not in use takes the calls in one press.
 */
export function LoopHome({
  access,
  limits = { disk: null, steal: null },
}: {
  access: AdminAccess;
  limits?: ServerLimits;
}) {
  const places = useLoopPlaces();
  const [moving, setMoving] = useState<LoopPlace | null>(null);
  // "Move calls here" leaves the place it was pressed on, so the reader is put on that place, which
  // now says that calls go there.
  const rows = useRef<HTMLUListElement>(null);
  const [movedTo, setMovedTo] = useState<LoopPlace | null>(null);
  useEffect(() => {
    if (movedTo === null || moving !== null) return;
    rows.current?.querySelector<HTMLElement>(`[data-place="${movedTo}"]`)?.focus();
    setMovedTo(null);
  }, [movedTo, moving, places.data]);
  if (places.error !== null && !places.data) {
    return <ProblemNotice error={places.error} what="We could not load where calls go" onRetry={() => void places.refetch()} />;
  }
  if (!places.data) return <Skeleton rows={4} label="Reading where calls go" />;
  const held = places.data;
  return (
    <div className="space-y-6">
      {held.next_call !== held.runs_on && (
        <NoticeBox tone="warn" title="Our server takes no calls, so Pipecat Cloud does">
          <p className="mt-1">They come back by themselves when it answers.</p>
        </NoticeBox>
      )}
      <section aria-labelledby="loop-home" className="space-y-1">
        <h3 id="loop-home" className="text-body font-semibold text-ink">
          Where calls go
        </h3>
        <ul ref={rows} className={HAIRLINE_LIST}>
          {held.places.map((place) => (
            <PlaceRow
              key={place.place}
              place={place}
              takesNext={held.next_call === place.place}
              standInReady={held.stand_in_ready}
              access={access}
              onMove={() => setMoving(place.place)}
            />
          ))}
        </ul>
      </section>
      <div>
        {held.server && <ServerHealth server={held.server} limits={limits} />}
        <Hosting hosting={held.hosting} />
      </div>
      {moving && (
        <MoveDrawer
          to={moving}
          moved={held.runs_on === moving}
          onClose={() => setMoving(null)}
          onMoved={() => setMovedTo(moving)}
        />
      )}
    </div>
  );
}

function PlaceRow({
  place,
  takesNext,
  standInReady,
  access,
  onMove,
}: {
  place: LoopPlaces["places"][number];
  takesNext: boolean;
  standInReady: boolean;
  access: AdminAccess;
  onMove: () => void;
}) {
  const check = useCheckLoopPlace();
  const feedback = useActionFeedback(check, { errorDisplay: "inline" });
  const standsBy = !place.in_use && place.place === "pipecat_cloud" && standInReady;
  const state = takesNext
    ? "Calls go here"
    : place.in_use
      ? "Takes no calls"
      : standsBy
        ? "Stands by"
        : place.set_up
          ? "Not in use"
          : "Not set up";
  return (
    <li className="space-y-3 py-4">
      {/* No wrapping from `sm`: the buttons keep the right column whatever the address's length. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p
              data-place={place.place}
              tabIndex={-1}
              className="scroll-mt-20 rounded-sm text-body font-emphasis text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
            >
              {NAME[place.place]}
            </p>
            <StatusPill tone={takesNext ? "ok" : place.in_use ? "stop" : "neutral"}>{state}</StatusPill>
          </div>
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
            {place.address ?? "Its address is not saved. Add it below."}
          </p>
          {standsBy && (
            <p className="text-meta text-ink-muted">Takes new calls if our server is down or full.</p>
          )}
        </div>
        {place.set_up && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <ActionButton
              variant="secondary-sm"
              status={feedback.status}
              pendingLabel="Checking…"
              successLabel="Checked"
              disabled={!access.allowed}
              title={access.reason ?? undefined}
              aria-label={`Check ${IN_SENTENCE[place.place]}`}
              onClick={() => feedback.run(place.place)}
            >
              Check
            </ActionButton>
            {!place.in_use && (
              <ActionButton
                variant="secondary-sm"
                disabled={!access.allowed}
                title={access.reason ?? undefined}
                onClick={onMove}
              >
                Move calls here
              </ActionButton>
            )}
          </div>
        )}
      </div>
      {check.isPending && place.place === "pipecat_cloud" && (
        <p className="text-meta text-ink-muted">Starting a copy there. This can take a minute.</p>
      )}
      {check.error !== null && (
        <ProblemNotice error={check.error} what={`${NAME[place.place]} was not checked`} />
      )}
      {check.data && !check.isPending && <Steps found={check.data} />}
    </li>
  );
}

function Steps({ found }: { found: LoopCheck }) {
  return (
    <ul role="status" className="space-y-1.5">
      {found.steps.map((step) => (
        <li key={step.step} className="flex items-start gap-2 text-meta text-ink-muted">
          {step.ok ? (
            <CheckCircle2 aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-strong" />
          ) : (
            <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
          )}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold text-ink">{STEP[step.step]}.</span> {step.said}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Above these our server's own alarms ring; null when the setting could not be read. */
export type ServerLimits = { disk: number | null; steal: number | null };

/** What our server last said of itself: one word for whether it is well, the figures behind it. */
function ServerHealth({ server, limits }: { server: VoiceServer; limits: ServerLimits }) {
  const full = limits.disk !== null && Number(server.disk_percent) >= limits.disk;
  const slowed = limits.steal !== null && Number(server.steal_percent) >= limits.steal;
  const judged = limits.disk !== null && limits.steal !== null;
  return (
    <Disclosure
      variant="inline"
      className={STEP_FOLD}
      headingLevel={3}
      title="Our server's health"
      status={
        full || slowed ? (
          <StatusPill tone="warn">{full ? "Disk nearly full" : "Slowed by others"}</StatusPill>
        ) : judged ? (
          <StatusPill tone="ok">Well</StatusPill>
        ) : undefined
      }
    >
      <p className="max-w-prose text-meta tabular-nums text-ink-muted">
        Disk {server.disk_percent}% used. {server.steal_percent}% of its processor taken by other
        machines on the same hardware. {formatCount(server.memory_free_mb)} MB of memory free. It
        told us {formatIST(server.told_at)}.
      </p>
    </Disclosure>
  );
}

/**
 * The server checks again as it moves them, so a check passed here is never what they rest on. Only
 * an older version may be passed over: the two sides ignore what they do not know of each other.
 */
function MoveDrawer({
  to,
  moved,
  onClose,
  onMoved,
}: {
  to: LoopPlace;
  /** Calls go there by the last read of the page behind. */
  moved: boolean;
  onClose: () => void;
  onMoved: () => void;
}) {
  const check = useCheckLoopPlace();
  const checking = useActionFeedback(check, { errorDisplay: "inline-only" });
  const move = useMoveLoop();
  const feedback = useActionFeedback(move, {
    errorDisplay: "inline",
    successToast: `New calls go to ${IN_SENTENCE[to]}`,
    successDescription: "Calls in progress finish where they are.",
  });
  const [reason, setReason] = useState("");
  // Once a check has failed its button stays, so it does not go from under the hand that presses it.
  const [again, setAgain] = useState(false);
  const { mutate } = check;
  useEffect(() => mutate(to), [mutate, to]);
  const said = reason.trim();
  const done = () => {
    onMoved();
    onClose();
  };
  useLanded(move.error, moved, done);
  const older = check.data?.only_version === true;
  const passed = check.data?.ok === true || older;
  const waiting = check.isPending
    ? "Trying a call nobody is on."
    : !passed
      ? "The check has to pass first."
      : said.length < 3
        ? "Say why to go on."
        : null;
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={reason !== "" && !move.isPending && !move.isSuccess}
      title={`Move calls to ${IN_SENTENCE[to]}`}
      description="New calls go there at once. Calls in progress finish where they are."
    >
      <form
        className={DRAWER_FORM}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (waiting !== null || move.isPending) return;
          move.mutate(
            { place: to, reason: said, despite_version: older },
            { onSuccess: done },
          );
        }}
      >
        <div className={DRAWER_FIELDS}>
          <div className="space-y-3">
            {check.isPending ? (
              <Skeleton rows={4} label="Trying a call nobody is on" />
            ) : check.error !== null ? (
              <ProblemNotice error={check.error} what="The check did not run" />
            ) : (
              check.data && <Steps found={check.data} />
            )}
            {(again || check.error !== null || (check.data && !passed)) && (
              <ActionButton
                variant="secondary-sm"
                status={checking.status === "success" ? "idle" : checking.status}
                pendingLabel="Checking…"
                onClick={() => {
                  setAgain(true);
                  check.mutate(to);
                }}
              >
                Check again
              </ActionButton>
            )}
          </div>
          <label className="block">
            <span className={FIELD_LABEL}>Why are you moving them?</span>
            <input
              type="text"
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              className={FIELD}
            />
            <span className={FIELD_HINT}>Kept in the audit log.</span>
          </label>
        </div>
        <FormFoot
          problem={move.error !== null && <ProblemNotice error={move.error} what="The calls were not moved" />}
          note={move.isPending ? null : waiting}
          onCancel={onClose}
        >
          <ActionButton
            type="submit"
            status={feedback.status}
            pendingLabel="Moving…"
            disabled={waiting !== null}
          >
            {older ? "Move anyway" : "Move calls"}
          </ActionButton>
        </FormFoot>
      </form>
    </Drawer>
  );
}

const RATES = configHref("voice-engine", { panel: "engine_minute_price" });

function cheaper(from: number | null): string {
  const counted = "Pipecat Cloud is counted with one copy kept ready.";
  if (from === null) return counted;
  if (from === 0) return `Our server is the cheaper at any number of minutes. ${counted}`;
  return `Our server is the cheaper from ${formatCount(from)} minutes a month. ${counted}`;
}

/** Each place's hosting for one minute, at this month's minutes and a few others. */
function Hosting({ hosting }: { hosting: LoopHosting }) {
  const missing = [
    ...(hosting.server_inr_month === null ? ["our server's monthly rent"] : []),
    ...(hosting.cloud_inr_per_min === null || hosting.cloud_ready_inr_month === null
      ? ["Pipecat Cloud's minutes"]
      : []),
  ];
  const price = (value: string | null) => (value === null ? "Not recorded" : formatRupeeRateExact(value));
  const stale = hosting.prices_with_hosting;
  return (
    <Disclosure
      variant="inline"
      className={STEP_FOLD}
      headingLevel={3}
      title="What hosting a minute costs"
      status={
        missing.length > 0 ? (
          <StatusPill tone="warn">{`${missing.length} not recorded`}</StatusPill>
        ) : stale.length > 0 ? (
          <StatusPill tone="warn">Rates to record again</StatusPill>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {missing.length > 0 && (
          <p className="text-meta font-semibold text-warn">Not recorded yet: {missing.join(" and ")}.</p>
        )}
        {stale.length > 0 && (
          <p className="text-meta text-warn">
            The {stale.join(" and ")} {stale.length === 1 ? "rate still holds" : "rates still hold"}{" "}
            Pipecat Cloud&apos;s minute.{" "}
            <Link href={RATES} className="font-emphasis underline underline-offset-4">
              Record again without it
            </Link>
          </p>
        )}
        <table aria-label="What hosting a minute costs" className="w-full text-meta tabular-nums">
          <thead>
            <tr className="align-bottom text-ink-muted">
              <th scope="col" className="py-1.5 pr-3 text-left font-normal">
                Minutes a month
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-normal">
                Our server
              </th>
              <th scope="col" className="py-1.5 text-right font-normal">
                Pipecat Cloud
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-t border-line">
            {hosting.at.map((row, index) => (
              <tr key={index === 0 ? "now" : row.minutes}>
                <th scope="row" className="py-1.5 pr-3 text-left font-normal text-ink">
                  {formatCount(row.minutes)}
                  {index === 0 && <span className="text-ink-muted"> so far this month</span>}
                </th>
                <td className="py-1.5 pr-3 text-right text-ink">{price(row.server_inr_per_min)}</td>
                <td className="py-1.5 text-right text-ink">{price(row.cloud_inr_per_min)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="max-w-prose text-meta text-ink-muted">{cheaper(hosting.breakeven_minutes)}</p>
        <Link href={RATES} className={`${TEXT_ACTION} -mb-[5px] touch:-mb-[11px]`}>
          Per-minute rates
        </Link>
      </div>
    </Disclosure>
  );
}
