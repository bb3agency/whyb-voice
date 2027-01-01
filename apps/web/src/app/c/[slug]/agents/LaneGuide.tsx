"use client";

/**
 * WHICH CHANGES ARE ON THE NEXT CALL — reference material about the platform rather than about one
 * agent, so it is a folded row under the roster (UX-DOCTRINE §3).
 *
 * The lanes and the call limits are the server's (`GET /v1/agents/lanes`): it enforces the split,
 * so a card is drawn only for a lane it sends, and the big sentence claims the next call only when
 * every lane it sends says so.
 */

import { AudioLines, BookOpen, Clock, PhoneIncoming, Save, ScrollText, Settings2, Timer, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { LightBand, LightTile, TintCard, turnOf } from "@/components/console/lightCards";
import { ProblemNotice, Skeleton, formatCallCap } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useLanes, type Lane, type Lanes } from "@/lib/api/publishing";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";
import { plainWords } from "@/lib/plainWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

/**
 * Is a change in this lane on the next call once saved? The script is `staged` because it waits to
 * be put live on its line or campaign, which saving it there does when that one is live
 * (`campaigns/workspace_routes.save_script`), and its card says so. Any other wait, and a lane
 * this build does not know, claims nothing.
 */
function onNextCall(lane: Lane): boolean {
  return lane.lane === "live" || (lane.field === "script" && lane.lane === "staged");
}

const allOnNextCall = (lanes: Lane[]) => lanes.length > 0 && lanes.every(onNextCall);

export function HowChangesTakeEffect({ session }: { session: Session }) {
  const lanes = useLanes(session);
  const value = lanes.data ? (allOnNextCall(lanes.data.lanes) ? "From the next call" : "See each one") : undefined;

  return (
    <FoldSection
      id="when-changes-reach-callers"
      title="When changes reach callers"
      tone="materials"
      icon={Clock}
      // On a phone the name takes the line.
      value={lanes.error ? NOT_LOADED() : value && <span className="max-sm:hidden">{value}</span>}
    >
      <LaneBody lanes={lanes} />
    </FoldSection>
  );
}

function LaneBody({ lanes }: { lanes: ReturnType<typeof useLanes> }) {
  if (lanes.error) {
    return (
      <ProblemNotice what="When changes reach callers did not load." error={lanes.error} onRetry={() => void lanes.refetch()} />
    );
  }
  if (!lanes.data) return <Skeleton rows={4} />;

  const known = Object.keys(CARDS);
  const at = (lane: Lane) => (known.includes(lane.field) ? known.indexOf(lane.field) : known.length);
  const sorted = [...lanes.data.lanes].sort((a, b) => at(a) - at(b));
  const heard = allOnNextCall(sorted);

  return (
    <div className="space-y-3">
      <LightBand light="sea">
        <LightTile className="gap-5 md:flex-row md:items-center md:justify-between md:px-8 md:py-7">
          <div className="min-w-0">
            <p className="text-title font-semibold text-ink">
              {heard
                ? "Save it, and the next caller hears it"
                : sorted.length > 0
                  ? "Not every change is on the next call"
                  : "We cannot tell when changes apply"}
              <InfoTip label="what decides a call" afterWords>
                <p>{lanes.data.precedence_rule}</p>
              </InfoTip>
            </p>
            {/* Not "goes on as it was": what is published during a call can be looked up in it
                (`worker/in_call_knowledge`), unlike the three things named here. */}
            <p className="mt-1 text-body text-ink-muted">A call already on keeps its voice, script and length.</p>
          </div>
          {heard && <SaveToNextCall />}
        </LightTile>
      </LightBand>
      <div className="grid grid-cols-2 gap-3 empty:hidden lg:grid-cols-4">
        {sorted.map((lane, index) => (
          <LaneCard key={lane.field} lane={lane} limits={lanes.data} index={index} />
        ))}
      </div>
    </div>
  );
}

function SaveToNextCall() {
  return (
    <div aria-hidden className="flex shrink-0 items-start justify-center gap-4">
      <Step icon={Save} place="sea">
        You save
      </Step>
      <span className="mt-6 h-0.5 w-20 rounded-full bg-brand sm:w-40 md:w-28 lg:w-60" />
      <Step icon={PhoneIncoming} place="garden">
        Next call
      </Step>
    </div>
  );
}

function Step({ icon: Icon, place, children }: { icon: LucideIcon; place: Place; children: ReactNode }) {
  return (
    <span data-place={place} className="flex flex-col items-center gap-2">
      <span className="grid size-13 place-items-center rounded-full bg-(--place-tint) text-(--place)">
        <Icon className="size-5" />
      </span>
      <span className="text-body font-semibold text-ink">{children}</span>
    </span>
  );
}

/** Our name and short line for each of the server's fields, in the order the cards stand. A line
 *  stands only for the lane it was written about; otherwise the server's own `why` is shown. */
const CARDS: Record<string, { title: string; icon: LucideIcon; place: Place; lane: string; line?: string }> = {
  voice: { title: "Voice", icon: AudioLines, place: "evening", lane: "live", line: "How it sounds, not what it says" },
  training: {
    title: "What it knows",
    icon: BookOpen,
    place: "garden",
    lane: "live",
    line: "Every line and campaign gets it, even during a call",
  },
  script: { title: "Script", icon: ScrollText, place: "rose", lane: "staged", line: "Once its line or campaign is live" },
  // Its line is the server's figures (`CapLine`).
  max_call_duration_s: { title: "Call length", icon: Timer, place: "sunrise", lane: "live" },
};

function LaneCard({ lane, limits, index }: { lane: Lane; limits: Lanes; index: number }) {
  // `lookup`, so a field named like a prototype key is an unknown one (lib/lookup.ts).
  const ours = lookup(CARDS, lane.field);
  const usual = ours?.lane === lane.lane;
  return (
    <TintCard
      icon={ours?.icon ?? Settings2}
      place={ours?.place ?? turnOf(index)}
      title={ours?.title ?? plainWords(lane.field)}
    >
      <div className="mt-3 space-y-1 text-body text-ink [overflow-wrap:anywhere]">
        {!onNextCall(lane) && (
          <p className="font-semibold">
            {lane.lane === "staged" ? "Waits to be applied" : "We cannot tell when these apply. Ask us."}
          </p>
        )}
        {lane.field === "max_call_duration_s" && <CapLine limits={limits} />}
        {usual && ours?.line ? <p>{ours.line}</p> : null}
        {!usual || (!ours?.line && lane.field !== "max_call_duration_s") ? <p>{lane.why}</p> : null}
      </div>
    </TintCard>
  );
}

function CapLine({ limits }: { limits: Lanes }) {
  const { call_cap_default_s, call_cap_min_s, call_cap_max_s } = limits;
  // "Set 1 to 60" reads only beside a figure in the same unit.
  const inMinutes = [call_cap_default_s, call_cap_min_s, call_cap_max_s].every((s) => s % 60 === 0);
  const bound = (s: number) => (inMinutes ? String(s / 60) : formatCallCap(s));
  return (
    <p>
      <span className="font-semibold">{formatCallCap(call_cap_default_s)}</span> by default. Set {bound(call_cap_min_s)} to{" "}
      {bound(call_cap_max_s)}
    </p>
  );
}
