"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { ROW_HOVER, StatusPill } from "@/components/admin/kit";
import { ChipGroup } from "@/components/arc/chip-group";
import { useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import { ProblemNotice, SECONDARY_BUTTON_SM, ToggleSwitch, formatCount, formatCountOf } from "@/components/ui";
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

/** The tier filter of the platform's full list: "All tiers", Clear, Studio. */
export function TierChips({
  value,
  onChange,
}: {
  value: TierFilter;
  onChange: (tier: TierFilter) => void;
}) {
  return (
    <ChipGroup
      mode="single"
      label="Tier"
      allLabel="All tiers"
      chips={[
        { value: "clear", label: "Clear" },
        { value: "studio", label: "Studio" },
      ]}
      value={value === "all" ? null : value}
      onChange={(next) => onChange(next === "clear" || next === "studio" ? next : "all")}
    />
  );
}

/** Where one agent's voice is chosen. */
export const agentVoiceHref = (tenantId: string, agentId: string) =>
  `/admin/tenants/${tenantId}/agents/${agentId}/prompt?section=voice`;

/** How many rows a list shows before "Show more": enough to scan, few enough to stay quick. */
export const PAGE_SIZE = 25;

/** On the page itself fewer come first: the set-up under the list is work to do too. */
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

/** The same on a row's one line: how many take calls with it now. The drawer has the rest. */
export function usedShort(usage: HostedVoice["used_by"]): string {
  if (usage.total === 0) return "Not used yet";
  if (usage.live > 0) return formatCountOf(usage.live, "live agent");
  return `${formatCountOf(usage.total, "agent")}, none live`;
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
 * Voices, one line each: play, name and facts, tier, use, and the Offered switch. Everything else
 * about a voice is in its detail (`VoiceDrawer`), which the row opens. The rows run from edge to edge
 * of the card or row they stand in.
 */
export function HostedVoiceList({
  voices,
  empty,
  emptyAction,
  onClearFilters,
  onOpen,
  label = "Voices",
}: {
  voices: HostedVoice[];
  empty: ReactNode;
  emptyAction?: ReactNode;
  /** Set while filters narrow the list: an empty list is then "nothing matches", with a way back. */
  onClearFilters?: () => void;
  onOpen: (voiceId: string) => void;
  label?: string;
}) {
  const [shown, setShown] = useState(SHOWN_FIRST);
  if (voices.length === 0) {
    return (
      <div className="px-(--panel-x) py-(--panel-y)">
        {onClearFilters ? (
          <EmptyState variant="filtered" message={empty} onClear={onClearFilters} />
        ) : (
          <EmptyState message={empty} action={emptyAction} />
        )}
      </div>
    );
  }
  const visible = voices.slice(0, shown);
  return (
    <div>
      <ul className="divide-y divide-line" aria-label={label}>
        {visible.map((voice) => (
          <VoiceRow key={voice.voice_id} voice={voice} onOpen={onOpen} />
        ))}
      </ul>
      {voices.length > shown && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-(--panel-x) py-3 text-meta text-ink-muted">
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
  const blocked = switchBlocked(voice);
  const meta = metaLine(voice);
  const metaId = `meta-${voice.voice_id.replace(/[^A-Za-z0-9_-]/g, "-")}`;

  return (
    <li
      aria-label={voice.label}
      className={`relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-(--panel-x) py-2.5 touch:grid-cols-[2.75rem_minmax(0,1fr)_auto] md:min-h-14 md:grid-cols-[2.25rem_9rem_minmax(0,1fr)_4.5rem_8.5rem_auto_1rem] ${ROW_HOVER}`}
    >
      <span className="relative z-raised flex [&_button]:rounded-lg!">
        <PlayCell voice={voice} />
      </span>
      <button
        type="button"
        onClick={() => onOpen(voice.voice_id)}
        aria-describedby={metaId}
        // The whole row opens the voice; what else can be pressed stands above it.
        className="max-w-full justify-self-start text-left text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
      >
        {voice.label}
      </button>
      <div className="relative z-raised order-3 flex justify-end md:order-5">
        <ToggleSwitch
          label={
            <span className="sr-only">
              {`${lookup(HOSTED_STATE, voice.state)?.label ?? voice.state}: ${voice.label}`}
              {blocked ? `. ${blocked}` : ""}
            </span>
          }
          checked={voice.state === "enabled"}
          disabled={blocked !== null}
          status={setStateFeedback.status}
          onChange={(on) => setStateFeedback.run({ voice_id: voice.voice_id, state: on ? "enabled" : "disabled" })}
        />
      </div>
      <p id={metaId} className="order-4 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted max-md:col-span-2 max-md:col-start-2 md:order-2 md:text-body">
        {meta && <span>{meta}</span>}
        <VoicePills voice={voice} />
      </p>
      <p className="order-5 flex items-center gap-2 max-md:col-span-2 max-md:col-start-2 md:order-3 md:justify-self-end">
        <TierPill voice={voice} />
        <span className="text-meta text-ink-muted md:hidden">{usedShort(voice.used_by)}</span>
      </p>
      <p className="hidden text-right text-body tabular-nums text-ink-muted md:order-4 md:block">{usedShort(voice.used_by)}</p>
      <ChevronRight aria-hidden className="hidden h-4 w-4 text-ink-faint md:order-6 md:block" />
      {refused && (
        <div ref={said} className="relative z-raised order-7 col-span-full scroll-mb-4 pt-1">
          <ProblemNotice error={setState.error} what={`${voice.label} was not changed`} />
        </div>
      )}
    </li>
  );
}

/** Clear and Studio on a colour each, to tell them apart down a list. */
function TierPill({ voice }: { voice: HostedVoice }) {
  const { tier } = tierText(voice);
  return (
    <span
      data-place={voice.rung === "studio" ? "evening" : voice.rung ? "sea" : undefined}
      className={`shrink-0 whitespace-nowrap rounded-[7px] px-2 py-0.5 text-meta font-semibold ${voice.rung ? "bg-(--place-tint) text-(--place)" : "bg-ink/[0.05] text-ink-muted"}`}
    >
      {tier}
    </span>
  );
}
