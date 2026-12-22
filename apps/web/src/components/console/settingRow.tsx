import type { ReactNode } from "react";

import { InfoTip } from "./infoTip";

/**
 * ONE SETTING ON ONE LINE: its name (and an ⓘ for the reasoning) on the left, its value
 * or its control on the right. Rows stack into a list with hairlines between them, so a
 * settings section reads as a table of facts rather than a stack of cards.
 *
 * - `hint` is one short line under the label. Anything longer goes in `info`.
 * - Pass `value` for a read-only fact, `control` for a switch / select / button. Give a
 *   form control its own accessible name (`aria-label` or an id + `htmlFor`); this row's
 *   label is visual, so a bare control inside it would be unnamed.
 * - `action` is the quiet "Change" link of a label–value summary (REDESIGN-2). It sits
 *   after the value, so a settings summary reads "Calendar   Google · sri@…   Change".
 *
 * Every width here is the row's own, not the window's: a narrow card on a wide screen reads as a
 * phone does. From `@md` the value stands beside the name, in one column down the list, and the action or the
 * control at the row's end: a value at the far end of a page-wide row was read against the wrong
 * name.
 *
 * Below that every row has one shape: the value or control on its own line under the label,
 * left-aligned. Letting a short value sit beside its label while a long one wrapped underneath
 * put the value in a different place on every row, so a list of them had no column to scan. The
 * action stands on the line of what it changes: the value, or the label of a row without one.
 *
 * Compose rows inside a `<SettingRows>` (or any element with `divide-y divide-line`).
 */
export function SettingRow({
  label,
  icon,
  hint,
  info,
  value,
  control,
  action,
  htmlFor,
  className = "",
}: {
  label: string;
  /** A service's logo before the label (`ServiceLogo` at 20px) when the row is about one. */
  icon?: ReactNode;
  hint?: ReactNode;
  info?: ReactNode;
  value?: ReactNode;
  control?: ReactNode;
  /** A text action after the value (`TEXT_ACTION` from `console/section`). */
  action?: ReactNode;
  /** The id of the control, when it should be labelled by this row's label. */
  htmlFor?: string;
  className?: string;
}) {
  const Label = htmlFor ? "label" : "span";
  const valued = value !== undefined;
  // Below `@md` the right-hand group is `display: contents`, so its children wrap in this row: a
  // wide button goes under words it would squeeze below 12rem.
  return (
    <div data-setting-row className={`@container py-3.5 ${className}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 @md:flex-nowrap @md:gap-x-6">
        <div className={`min-w-0 ${valued ? "basis-full @md:max-w-md @md:shrink-0 @md:basis-2/5" : "flex-1 basis-48 @md:basis-0"}`}>
          <div className="text-body [overflow-wrap:anywhere]">
            {icon ? <span className="mr-2 inline-flex align-middle">{icon}</span> : null}
            <Label {...(htmlFor ? { htmlFor } : {})} className="font-emphasis text-ink">
              {label}
            </Label>
            {/* The word joiner keeps the ⓘ on the line of the label's last word. */}
            {info && (
              <>
                {"\u2060"}
                <InfoTip label={label} className="-my-1 ml-1">
                  {info}
                </InfoTip>
              </>
            )}
          </div>
          {hint && <p className="mt-0.5 text-meta text-ink-muted">{hint}</p>}
        </div>
        {(valued || control || action) && (
          <div
            className={`contents @md:flex @md:min-w-0 @md:flex-wrap @md:items-center @md:gap-x-4 @md:gap-y-1 ${
              valued ? "@md:flex-1 @md:justify-between" : "@md:max-w-[65%] @md:shrink-0 @md:justify-end"
            }`}
          >
            {valued && (
              <div className="min-w-0 flex-1 basis-24 text-body text-ink [overflow-wrap:anywhere] @md:flex-initial @md:basis-auto">
                {value}
              </div>
            )}
            {control && <div className="order-1 min-w-0 basis-full @md:contents">{control}</div>}
            {action && <div className={ACTION}>{action}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A text action on a phone takes only its line's height, whatever its touch target, so its word
 * stands level with the line beside it. A bordered button keeps its box, or it would touch its
 * neighbours.
 */
const ACTION =
  "shrink-0 self-start has-[>.border]:self-center @max-md:[&>:is(a,button):not(.border)]:-my-1.5 @max-md:touch:[&>:is(a,button):not(.border)]:-my-3 @md:contents";

/** A list of `SettingRow`s with hairlines between them. */
export function SettingRows({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`divide-y divide-line ${className}`}>{children}</div>;
}
