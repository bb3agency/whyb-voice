"use client";

/**
 * ONE INTEGRATION, ONE ROW, and the same row on every page that lists them (D-1178): its icon,
 * its name, one line of how it is set up, one line of who or what uses it, and what this page
 * lets you do with it. A chip shows only when something is wrong. Where its account is what is
 * wrong, a button says Reconnect or Connect and starts it.
 */

import type { ComponentType, ReactNode, SVGProps } from "react";
import { ChevronRight } from "lucide-react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { IconTile } from "@/components/console/iconTile";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ToggleSwitch } from "@/components/ui";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/** The last place on the line, kept empty in a row with nothing to open when another row has it,
 *  so the switches stand in one column. */
const OPEN_PLACE = "sm:w-28 sm:shrink-0 sm:justify-end";

/** Our own words go on in small letters; a problem that opens with a service's name keeps it. */
const afterBut = (problem: string) =>
  /^(Not|Needs)\b/.test(problem) ? `${problem.charAt(0).toLowerCase()}${problem.slice(1)}` : problem;

export function ActionRow({
  title,
  about,
  label = title,
  summary,
  logo,
  icon,
  problem = null,
  on = false,
  note,
  toggle,
  fix = null,
  open,
  menu,
  answer,
}: {
  title: string;
  /** Which one it is, after its name and quieter than it. */
  about?: string | null;
  /** What its switch is called, where its name alone would name two rows. */
  label?: string;
  summary?: string | null;
  logo: string | null;
  icon: Icon;
  problem?: string | null;
  /** Its switch is on, so a problem beside it is said as the exception to that. */
  on?: boolean;
  /** Who uses it, or how it differs here, with any one-press way back. */
  note?: ReactNode;
  /** The page's one switch; the shared list has none. */
  toggle?: { on: boolean; disabled?: boolean; status?: FeedbackStatus; onChange: (next: boolean) => void };
  /** The button that mends its account (`AccountFixes`). */
  fix?: ReactNode;
  open?: { label: string; onClick: () => void };
  /** What else can be done with it, behind a ⋯ at the row's end: the agent's own page. */
  menu?: MenuItem[];
  /** What came of the last press on this row: a refusal, or the next thing to do. */
  answer?: ReactNode;
}) {
  return (
    <li className="py-4">
      {/* On a phone the switch stands on the title's line and the words run the full width under
          both; beside it they were left about 150px. From `sm` it is one line. */}
      <div className={`grid ${menu ? "grid-cols-[auto_minmax(0,1fr)_auto_auto]" : "grid-cols-[auto_minmax(0,1fr)_auto]"} items-center gap-x-3 sm:flex sm:gap-4`}>
        <IconTile service={logo} icon={icon} />
        <div className="contents sm:block sm:min-w-0 sm:flex-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-ink">
            <span className="[overflow-wrap:anywhere]">
              {title}
              {about ? <span className="font-normal text-ink-muted"> {about}</span> : null}
            </span>
            {toggle?.status === "pending" || toggle?.status === "success" ? (
              <span aria-hidden className="text-meta font-normal text-ink-muted">
                {toggle.status === "pending" ? "Saving…" : "Saved"}
              </span>
            ) : null}
            {problem ? (
              <StatusPill tone="warn" wrap>
                {on ? `On, but ${afterBut(problem)}` : problem}
              </StatusPill>
            ) : null}
          </p>
          <div className="col-span-2 col-start-2 row-start-2">
            {summary ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{summary}</p> : null}
            {note ? (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-meta text-ink-muted [overflow-wrap:anywhere]">
                {note}
              </div>
            ) : null}
          </div>
        </div>
        {fix ? (
          <span className="col-start-2 row-start-3 mt-1 justify-self-start sm:mt-0 sm:shrink-0">
            {fix}
          </span>
        ) : null}
        {toggle ? (
          <ToggleSwitch
            // Its own words would push the switch along the row; the title carries them instead.
            className="col-start-3 row-start-1 max-sm:justify-self-end [&>label]:gap-0 [&_[role=status]]:sr-only"
            label={<span className="sr-only">{label}</span>}
            checked={toggle.on}
            disabled={toggle.disabled}
            status={toggle.status}
            onChange={toggle.onChange}
          />
        ) : null}
        {menu ? (
          <span className="col-start-4 row-start-1">
            <RowMenu label={title} items={menu} />
          </span>
        ) : open ? (
          <button
            type="button"
            data-open
            className={`${TEXT_ACTION} ${OPEN_PLACE} ${
              // On a phone at the end of the title's line, or under the words where the switch has it.
              !toggle
                ? "col-start-3 row-start-1 max-sm:justify-self-end"
                : `row-start-3 max-sm:mt-1 ${fix ? "col-start-3 max-sm:justify-self-end" : "col-start-2 justify-self-start"}`
            }`}
            aria-label={`${open.label} ${title}`}
            onClick={open.onClick}
          >
            {open.label}
            <ChevronRight aria-hidden className="-mr-1 h-3.5 w-3.5" />
          </button>
        ) : (
          // With the margin the button there has, so the two take the same room.
          <span aria-hidden className={`-mx-2 hidden sm:[ul:has([data-open])_&]:block ${OPEN_PLACE}`} />
        )}
      </div>
      {answer ? <div className="mt-3">{answer}</div> : null}
    </li>
  );
}
