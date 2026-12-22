"use client";

/**
 * ONE INTEGRATION, ONE ROW, and the same row on every page that lists them (D-1178): its icon,
 * its name, one line of how it is set up, one line of who or what uses it, and what this page
 * lets you do with it. A chip shows only when something is wrong. Where its account is what is
 * wrong, a button says Reconnect or Connect and starts it.
 */

import type { ComponentType, ReactNode, SVGProps } from "react";
import { ChevronRight } from "lucide-react";

import { IconTile } from "@/components/console/iconTile";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ToggleSwitch } from "@/components/ui";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export function ActionRow({
  title,
  summary,
  logo,
  icon,
  problem = null,
  note,
  toggle,
  fix = null,
  open,
}: {
  title: string;
  summary?: string | null;
  logo: string | null;
  icon: Icon;
  problem?: string | null;
  /** Who uses it, or how it differs here, with any one-press way back. */
  note?: ReactNode;
  /** The page's one switch; the shared list has none. */
  toggle?: { on: boolean; disabled?: boolean; onChange: (next: boolean) => void };
  /** The button that mends its account (`AccountFixes`). */
  fix?: ReactNode;
  open?: { label: string; onClick: () => void };
}) {
  return (
    // On a phone the mending button takes a line of its own, under the words it answers.
    <li className={`flex items-center gap-4 py-4 max-sm:gap-3 ${fix ? "max-sm:flex-wrap" : ""}`}>
      <IconTile service={logo} icon={icon} />
      <div className={`min-w-0 flex-1 ${fix ? "max-sm:basis-1/3" : ""}`}>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-ink">
          <span className="[overflow-wrap:anywhere]">{title}</span>
          {problem ? (
            <StatusPill tone="warn" wrap>
              {problem}
            </StatusPill>
          ) : null}
        </p>
        {summary ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{summary}</p> : null}
        {note ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-meta text-ink-muted [overflow-wrap:anywhere]">
            {note}
          </div>
        ) : null}
      </div>
      {fix ? (
        <span className="shrink-0 max-sm:order-last max-sm:basis-full max-sm:pl-13 sm:w-32 sm:[&>:is(a,button)]:w-full">
          {fix}
        </span>
      ) : null}
      {toggle ? (
        <ToggleSwitch
          label={<span className="sr-only">{title}</span>}
          checked={toggle.on}
          disabled={toggle.disabled}
          onChange={toggle.onChange}
        />
      ) : null}
      {open ? (
        <button
          type="button"
          // On a phone the word is hidden and the chevron alone is the target, so it takes
          // the 44 px width a finger needs.
          className={`${TEXT_ACTION} inline-flex items-center justify-center gap-0.5 touch:min-w-11`}
          aria-label={`${open.label} ${title}`}
          onClick={open.onClick}
        >
          <span className="max-sm:sr-only">{open.label}</span>
          <ChevronRight aria-hidden className="h-4 w-4" />
        </button>
      ) : null}
    </li>
  );
}
