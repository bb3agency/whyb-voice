"use client";

/**
 * ONE ACTION, ONE ROW, and every action the same row (founder, REDESIGN-2): its icon, its
 * name, one line of how it is set up, its own switch, a chip only when something is wrong,
 * and Change. Where its account is what is wrong, the button says Reconnect or Connect instead
 * and starts it, and the chevron beside it still opens the action. Booking is not special here;
 * it opens into its own view like the rest.
 *
 * `ActionHeader` is the top of every action's own view, so a set-up row and the page it
 * opens read as the same thing.
 */

import type { ComponentType, ReactNode, SVGProps } from "react";
import { ChevronRight } from "lucide-react";

import { IconTile } from "@/components/console/iconTile";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ToggleSwitch } from "@/components/ui";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export function ActionRow({
  title,
  summary,
  logo,
  icon,
  problem,
  enabled,
  switchDisabled,
  share = null,
  sharedBy,
  onUseShared,
  usingShared = false,
  fix = null,
  onToggle,
  onOpen,
}: {
  title: string;
  summary: string;
  logo: string | null;
  icon: Icon;
  problem: string | null;
  enabled: boolean;
  switchDisabled?: boolean;
  /** "Same for all" or "Only this agent"; null when no other agent uses it. */
  share?: string | null;
  /** The other agents that use it, by name. */
  sharedBy?: string;
  /** The way back to the shared settings, for an agent that has its own. */
  onUseShared?: () => void;
  usingShared?: boolean;
  /** The button that mends its account (`AccountFixes`). */
  fix?: ReactNode;
  onToggle: (next: boolean) => void;
  onOpen: () => void;
}) {
  return (
    // On a phone the mending button takes a line of its own, under the words it answers.
    <li className={`flex items-center gap-4 py-4 max-sm:gap-3 ${fix ? "max-sm:flex-wrap" : ""}`}>
      <IconTile service={logo} icon={icon} />
      <div className={`min-w-0 flex-1 ${fix ? "max-sm:basis-1/3" : ""}`}>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-ink">
          <span className="[overflow-wrap:anywhere]">{title}</span>
          {problem ? (
            <StatusPill tone="warn" wrap>{problem}</StatusPill>
          ) : null}
        </p>
        {summary ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{summary}</p> : null}
        {share ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
            <span>
              <span className="font-medium text-ink">{share}</span>
              {sharedBy ? ` · ${sharedBy}` : ""}
            </span>
            {onUseShared ? (
              <button type="button" className={`-mx-2 ${TEXT_ACTION_SM}`} disabled={usingShared} onClick={onUseShared}>
                Use the shared one
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      <ToggleSwitch
        label={<span className="sr-only">{title}</span>}
        checked={enabled}
        disabled={switchDisabled}
        onChange={onToggle}
      />
      {fix ? <span className="shrink-0 max-sm:order-last max-sm:basis-full max-sm:pl-13 sm:w-32 sm:[&>:is(a,button)]:w-full">{fix}</span> : null}
      <button
        type="button"
        // On a phone the word is hidden and the chevron alone is the target, so it takes
        // the 44 px width a finger needs.
        className={`${TEXT_ACTION} inline-flex items-center justify-center gap-0.5 touch:min-w-11`}
        aria-label={`Change ${title}`}
        onClick={onOpen}
      >
        <span className={fix ? "sr-only" : "max-sm:sr-only"}>Change</span>
        <ChevronRight aria-hidden className="h-4 w-4" />
      </button>
    </li>
  );
}

/** The top of an action's own view: its icon, its name and what it does. */
export function ActionHeader({
  title,
  line,
  logo,
  icon,
}: {
  title: string;
  line: string;
  logo: string | null;
  icon: Icon;
}) {
  return (
    <div className="flex items-start gap-4">
      <IconTile service={logo} icon={icon} />
      <div className="min-w-0">
        <h3 className="text-heading text-ink">{title}</h3>
        <p className="mt-0.5 text-meta text-ink-muted">{line}</p>
      </div>
    </div>
  );
}
