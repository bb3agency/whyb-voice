"use client";

import { Eraser } from "lucide-react";

import { Checklist } from "@/components/console/checklist";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import type { CallerNotice } from "@/lib/api/callerNotice";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { blankLabel, valueOf, type BlankValues } from "@/lib/noticeDraft/blanks";

import { CALLER_NOTICE_COPY as COPY, CALLER_NOTICE_KEPT as KEPT } from "./copy";

// Where `PageColumns` folds (the menu open, 56rem left for the page) the panel sits ABOVE the sheet, so it starts closed there: its summary still
// says "N of M done", and an open list of five rows would push the document off the screen.
const STACKED = "(max-width: 1215px)";

function useStacked(): boolean {
  return useMediaQuery(STACKED);
}

/**
 * Beside the sheet: how many blanks are filled, and a jump to each.
 */
export function FillPanel({
  keys,
  values,
  onClear,
}: {
  keys: string[];
  values: BlankValues;
  onClear: () => void;
}) {
  const jump = (key: string) => {
    const field = Array.from(document.querySelectorAll<HTMLElement>("[data-blank-field]")).find(
      (element) => element.dataset.blankField === key,
    );
    field?.scrollIntoView({ block: "center", behavior: "smooth" });
    field?.focus({ preventScroll: true });
  };
  const stacked = useStacked();
  const anyFilled = keys.some((key) => valueOf(values, key) !== null);

  if (keys.length === 0) return null;
  return (
    <Panel>
      <Checklist
        label={COPY.fillHeading}
        headingLevel={2}
        collapsible
        defaultOpen={!stacked}
        items={keys.map((key) => ({
          id: key,
          label: blankLabel(key),
          state: valueOf(values, key) !== null ? "done" : "todo",
          action: (
            <button
              type="button"
              onClick={() => jump(key)}
              aria-label={`Go to the blank: ${blankLabel(key)}`}
              className={TEXT_ACTION_SM}
            >
              {valueOf(values, key) !== null ? COPY.edit : COPY.fill}
            </button>
          ),
        }))}
      />
      <p className="mt-3 text-meta leading-snug text-ink-faint">{COPY.localOnly}</p>
      {anyFilled && (
        <button type="button" onClick={onClear} className={`${SECONDARY_BUTTON_SM} mt-2`}>
          <Eraser aria-hidden className="h-3.5 w-3.5" />
          {COPY.clear}
        </button>
      )}
    </Panel>
  );
}

/** The two facts about this account the owner must see before publishing. */
export function AccountFacts({ notice }: { notice: CallerNotice }) {
  const nothing = notice.collected.length === 0;
  const announcing = notice.ai_disclosure_off.length + notice.recording_notice_off.length === 0;
  if (!nothing && announcing) return null;
  return (
    <div className="flex flex-col gap-(--panel-gap)">
      {nothing && (
        <Panel>
          <p className="text-body font-semibold text-ink">
            {COPY.nothingListed}{" "}
            <InfoTip label="caller details in the notice">
              <p>{COPY.nothingListedWhy}</p>
            </InfoTip>
          </p>
        </Panel>
      )}

      <AnnouncementsOff notice={notice} />
    </div>
  );
}

/**
 * The agents whose opening announcements are switched off (D-163). With one off, the
 * obligation moves onto this notice, so the agents are NAMED. The truthful-answer sentence
 * comes first, because "announcement off" read alone describes a product that conceals.
 */
function AnnouncementsOff({ notice }: { notice: CallerNotice }) {
  const groups = [
    { key: "ai", label: COPY.offAi, agents: notice.ai_disclosure_off },
    { key: "recording", label: COPY.offRecording, agents: notice.recording_notice_off },
  ].filter((group) => group.agents.length > 0);

  if (groups.length === 0) return null;

  return (
    <Section panel title={COPY.offHeading}>
      {/* The guarantee first and on screen (UX-DOCTRINE §8.7): "announcement off" read alone
          describes a product that conceals. Both sentences keep their words; only the
          explanation of what the switches cover sits behind the tap. */}
      <div className="space-y-1.5 text-body text-ink-muted">
        <p>{KEPT.guarantee}</p>
        <p>
          {KEPT.obligation}{" "}
          <InfoTip label="what these settings cover">
            <p>{COPY.offWhy}</p>
          </InfoTip>
        </p>
      </div>
      <div className="mt-3 space-y-3">
        {groups.map((group) => (
          <div key={group.key}>
            <p className="text-body font-semibold text-ink">{group.label}</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {group.agents.map((name) => (
                <li key={name} className="rounded-md bg-surface-muted px-2 py-0.5 text-meta text-ink [overflow-wrap:anywhere]">
                  {name}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
