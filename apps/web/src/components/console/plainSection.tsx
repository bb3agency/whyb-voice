import type { ReactNode } from "react";

import { Panel } from "./panel";

/**
 * In a panel a button takes no more height than the heading's own line, so two panels side by side
 * keep their headings level; a switch gives up a little too. Not a bordered one on a phone: there it may wrap under the heading,
 * and pulled up it would touch it.
 */
const PANEL_ACTION = "sm:[&>:not(a,button)]:-my-1 sm:[&>:is(a,button)]:-my-1.5 touch:[&>:is(a,button):not(.border)]:-my-2.5";

/**
 * The action stands at the right of the title's own line and the description runs beside it, so a
 * button never touches the words under the title. On a phone it stays there whatever the title's
 * length, which breaks into 8rem if it must; only an action too wide for the rest goes under.
 */
const HEAD = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 sm:gap-x-6 sm:gap-y-2";
const HEAD_ACTION = "flex max-w-full shrink-0 items-center gap-4";

/**
 * `Section` without the ⓘ, for a page a stranger opens (`notice.PlainNotice` says why). `tip` is how
 * `Section` draws its own here.
 */
export function PlainSection({
  title,
  icon,
  description,
  tip,
  action,
  descriptionOnPhone = false,
  headingLevel = 2,
  panel = false,
  children,
  className = "",
}: {
  title: ReactNode;
  icon?: ReactNode;
  description?: ReactNode;
  /** Keep the line in view on a phone too: a short one, without which the block cannot be understood. */
  descriptionOnPhone?: boolean;
  tip?: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
  panel?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const folded = description && !descriptionOnPhone;
  const body = (
    // Unnamed on purpose, as `Card` is: a named <section> is a region landmark, and a
    // screen of ten landmarks (some echoing a table's own region name) is noise, not
    // navigation. The heading carries the structure.
    <section className={panel ? undefined : className}>
      <div className={HEAD}>
        <div className="min-w-0 flex-1 basis-44 sm:basis-40">
          <div className="text-heading [overflow-wrap:anywhere]">
            {icon ? <span className="mr-2 inline-flex align-middle">{icon}</span> : null}
            <Heading className="inline text-heading text-ink">{title}</Heading>
            {tip}
          </div>
          {description ? (
            <p className={`mt-1 max-w-prose text-body text-ink-muted ${folded ? "max-sm:hidden" : ""}`}>{description}</p>
          ) : null}
        </div>
        {action ? (
          <div data-action className={`${HEAD_ACTION} ${panel ? PANEL_ACTION : ""}`}>
            {action}
          </div>
        ) : null}
      </div>
      {children !== undefined ? <div className={panel ? "mt-3" : "mt-4"}>{children}</div> : null}
    </section>
  );
  return panel ? <Panel className={className}>{body}</Panel> : body;
}
