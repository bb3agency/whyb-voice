"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { LIST_HEAD, ROW_HOVER, StatusPill } from "@/components/admin/kit";
import { ChipGroup } from "@/components/arc/chip-group";
import { useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import { ProblemNotice, SECONDARY_BUTTON_SM, ToggleSwitch, formatCount } from "@/components/ui";
import { adminSession } from "@/lib/api/admin";
import {
  HOSTED_STATE,
  RUNG_LABEL,
  useSetHostedState,
  type HostedVoice,
} from "@/lib/api/opsHostedVoices";
import { OPS_PREVIEW_PATH } from "@/lib/api/voicePreview";
import { lookup } from "@/lib/lookup";

import { metaLine, type TierFilter } from "./voiceFilters";

/** A filter-bar select as tall and as small as a `FilterChip`, so the bar reads as one row of filters. */
export const FILTER_SELECT =
  "h-[1.875rem] rounded-full border border-line bg-surface pl-3 pr-2 text-xs font-emphasis text-ink-muted touch:min-h-11 hover:bg-black/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 dark:hover:bg-white/5";

/** The tier filter both voice lists share: "All tiers", Clear, Studio, each with its count when given. */
export function TierChips({
  value,
  onChange,
  countOf,
}: {
  value: TierFilter;
  onChange: (tier: TierFilter) => void;
  countOf?: (tier: TierFilter) => number;
}) {
  const named = (word: string, tier: TierFilter) => (countOf ? `${word} ${formatCount(countOf(tier))}` : word);
  return (
    <ChipGroup
      mode="single"
      label="Tier"
      allLabel={countOf ? named("All", "all") : "All tiers"}
      chips={[
        { value: "clear", label: named("Clear", "clear") },
        { value: "studio", label: named("Studio", "studio") },
      ]}
      value={value === "all" ? null : value}
      onChange={(next) => onChange(next === "clear" || next === "studio" ? next : "all")}
    />
  );
}

/** How many rows a list shows before "Show more": enough to scan, few enough to stay quick. */
export const PAGE_SIZE = 25;

/** On the page itself fewer come first: the set-up cards under the list are work to do too. */
const SHOWN_FIRST = 10;

/**
 * "2 agents: 1 live, 1 ready" — every agent on the voice across every client, by use (D-880).
 * A ready or draft agent counts: archiving the voice would leave it showing no voice.
 */
export function usedBy(usage: HostedVoice["used_by"]): string {
  if (usage.total === 0) return "Not in use";
  const parts = [
    usage.live ? `${formatCount(usage.live)} live` : null,
    usage.ready ? `${formatCount(usage.ready)} ready` : null,
    usage.not_published ? `${formatCount(usage.not_published)} not published` : null,
  ].filter((part): part is string => part !== null);
  return `${formatCount(usage.total)} ${usage.total === 1 ? "agent" : "agents"}: ${parts.join(", ")}`;
}

/** Why Archive cannot be pressed, or null. The server refuses it too (`voice_in_use`). */
export function archiveBlocked(voice: HostedVoice): string | null {
  if (voice.state === "archived" || voice.used_by.total === 0) return null;
  const n = voice.used_by.total;
  return `${formatCount(n)} ${n === 1 ? "agent uses" : "agents use"} this voice. Move ${n === 1 ? "it" : "them"} to another voice first, then archive it.`;
}

/** The tier as a row prints it: ours first, the key it speaks on as its detail. */
export function tierText(voice: HostedVoice): { tier: string; detail: string | null } {
  const tier = voice.rung ? (lookup(RUNG_LABEL, voice.rung) ?? voice.rung) : "Not sold";
  return { tier, detail: voice.rung ? `Our ${voice.company} key` : null };
}

/**
 * Why the Offered switch cannot be turned on, or null. Said beside the switch rather than letting
 * the click be refused. A voice already on can always be turned off.
 */
export function switchBlocked(voice: HostedVoice): string | null {
  if (voice.state === "enabled") return null;
  if (voice.withdrawn_at !== null) return "No longer on the platform";
  if (!voice.sold) return "In a band we do not sell";
  return voice.clone_blocker;
}

/**
 * The offered voices, one compact row each: play, name and facts, tier, use, and the Offered
 * switch. Everything else about a voice is in its detail (`VoiceDrawer`), opened from its name.
 */
export function HostedVoiceList({
  voices,
  empty,
  emptyAction,
  onClearFilters,
  onOpen,
}: {
  voices: HostedVoice[];
  empty: ReactNode;
  emptyAction?: ReactNode;
  /** Set while filters narrow the list: an empty list is then "nothing matches", with a way back. */
  onClearFilters?: () => void;
  onOpen: (voiceId: string) => void;
}) {
  const [shown, setShown] = useState(SHOWN_FIRST);
  if (voices.length === 0) {
    return onClearFilters ? (
      <EmptyState variant="filtered" message={empty} onClear={onClearFilters} />
    ) : (
      <EmptyState message={empty} action={emptyAction} />
    );
  }
  const visible = voices.slice(0, shown);
  return (
    <div>
      <div
        aria-hidden
        className={`hidden grid-cols-[2.75rem_minmax(0,1fr)_6rem_11rem_4rem] items-center gap-3 border-b border-line pb-2 md:grid ${LIST_HEAD}`}
      >
        <span />
        <span>Voice</span>
        <span>Tier</span>
        <span>Used by</span>
        <span className="text-right">Offered</span>
      </div>
      <ul className="divide-y divide-line" aria-label="Voices">
        {visible.map((voice) => (
          <VoiceRow key={voice.voice_id} voice={voice} onOpen={onOpen} />
        ))}
      </ul>
      {voices.length > shown && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 text-meta text-ink-muted">
          <span className="tabular-nums">
            Showing {formatCount(shown)} of {formatCount(voices.length)}
          </span>
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setShown((n) => n + PAGE_SIZE)}>
            Show {formatCount(Math.min(PAGE_SIZE, voices.length - shown))} more
          </button>
        </div>
      )}
    </div>
  );
}

/** The play control, or its empty place so names stay aligned: "No preview" beside the name says why. */
export function PlayCell({ voice }: { voice: HostedVoice }) {
  if (voice.preview_available) {
    return (
      <VoicePreviewButton
        compact
        session={adminSession()}
        path={OPS_PREVIEW_PATH}
        voiceId={voice.voice_id}
        label={voice.label}
      />
    );
  }
  return <span aria-hidden className="inline-block w-9 shrink-0 touch:w-11" />;
}

/** Small state words under a name: only the ones that ask for attention, or say why it is not offered. */
export function VoicePills({ voice }: { voice: HostedVoice }) {
  return (
    <>
      {!voice.preview_available && <StatusPill tone="warn">No preview</StatusPill>}
      {voice.state === "archived" && <StatusPill>Archived</StatusPill>}
      {!voice.sold && <StatusPill>In a band we do not sell</StatusPill>}
      {voice.withdrawn_at !== null && <StatusPill tone="stop">Gone from the platform</StatusPill>}
      {voice.person_clone && <StatusPill>Real person&rsquo;s clone</StatusPill>}
      {voice.clone_blocker && <StatusPill tone="warn">{voice.clone_blocker}</StatusPill>}
      {voice.is_custom && <StatusPill>Our clone</StatusPill>}
    </>
  );
}

function VoiceRow({ voice, onOpen }: { voice: HostedVoice; onOpen: (voiceId: string) => void }) {
  const setState = useSetHostedState();
  // Saving and Saved stand under the switch; a refusal goes across the row, under everything.
  const setStateFeedback = useActionFeedback(setState, { errorDisplay: "inline" });
  const said = useRef<HTMLDivElement>(null);
  const refused = setState.error != null;
  // The last row on a phone's screen opens its refusal under the window's edge.
  useEffect(() => {
    if (refused) said.current?.scrollIntoView?.({ block: "nearest" });
  }, [refused]);
  const { tier } = tierText(voice);
  const blocked = switchBlocked(voice);
  const meta = metaLine(voice);
  const metaId = `meta-${voice.voice_id.replace(/[^A-Za-z0-9_-]/g, "-")}`;

  return (
    <li
      aria-label={voice.label}
      className={`grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 last:pb-0 md:grid-cols-[2.75rem_minmax(0,1fr)_6rem_11rem_4rem] ${ROW_HOVER}`}
    >
      <PlayCell voice={voice} />
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => onOpen(voice.voice_id)}
          aria-describedby={metaId}
          className="max-w-full rounded-sm text-left text-body font-semibold text-ink [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
        >
          {voice.label}
          {/* The word joiner keeps the arrow with the name's last word. */}
          <span aria-hidden className="text-ink-faint">
            {"\u2060"}
            <ChevronRight className="ml-1 inline-block h-3.5 w-3.5 align-[-2px]" />
          </span>
        </button>
        <p id={metaId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
          {meta && <span>{meta}</span>}
          {/* On a phone the tier and use columns fold into this line. */}
          <span className="md:hidden">
            {tier}
            {" · "}
            {usedBy(voice.used_by)}
          </span>
          <VoicePills voice={voice} />
        </p>
      </div>
      {/* The platform band is the same on every Clear row, so it is in the detail, not here. */}
      <p className="hidden text-body text-ink md:block">{tier}</p>
      <p className="hidden text-body tabular-nums text-ink-muted md:block">{usedBy(voice.used_by)}</p>
      <div className="relative flex justify-end">
        <ToggleSwitch
          label={
            <span className="sr-only">
              {`${lookup(HOSTED_STATE, voice.state)?.label ?? voice.state}: ${voice.label}`}
              {blocked ? `. ${blocked}` : ""}
            </span>
          }
          checked={voice.state === "enabled"}
          disabled={setStateFeedback.status === "pending" || blocked !== null}
          onChange={(on) => setStateFeedback.run({ voice_id: voice.voice_id, state: on ? "enabled" : "disabled" })}
        />
        <span role="status" className="absolute right-0 top-full whitespace-nowrap text-meta text-ink-muted empty:hidden touch:-mt-2.5">
          {setStateFeedback.status === "pending" ? "Saving" : setStateFeedback.status === "success" ? "Saved" : null}
        </span>
      </div>
      {refused && (
        <div ref={said} className="col-span-full scroll-mb-4 pt-1">
          <ProblemNotice error={setState.error} what={`${voice.label} was not changed`} />
        </div>
      )}
    </li>
  );
}
