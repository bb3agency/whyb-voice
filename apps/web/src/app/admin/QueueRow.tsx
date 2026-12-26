import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON_SM } from "@/components/ui";

/** The words of a row whose link covers all of it (`QueueRow` with one thing to press). */
export const WHOLE_ROW_LINK =
  "font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:transition-colors after:duration-(--duration-fast) after:content-[''] hover:after:bg-ink/[0.03] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand";
/** The client's name where the row's button goes somewhere else. */
export const NAME_LINK =
  "rounded-sm font-semibold text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:-my-2.5 touch:inline-block touch:py-2.5";

/** What pressing the whole row does, drawn as the button it looks like: no second stop for a keyboard. */
export function RowFace({ children }: { children: ReactNode }) {
  return <span className={`${PRIMARY_BUTTON_SM} pointer-events-none`}>{children}</span>;
}

/** One white card of clients that wait for a person, a line each. */
export function QueueList({ label, children, before, after }: { label: string; children: ReactNode; before?: ReactNode; after?: ReactNode }) {
  return (
    <Panel>
      {before ? <div className="pb-(--panel-y)">{before}</div> : null}
      <ul
        aria-label={label}
        className={`-mx-(--panel-x) divide-y divide-line ${before ? "border-t border-line" : "-mt-(--panel-y)"} ${after ? "border-b border-line" : "-mb-(--panel-y)"}`}
      >
        {children}
      </ul>
      {after ? <div className="pt-(--panel-y)">{after}</div> : null}
    </Panel>
  );
}

/**
 * A client in one line: who, what about them, its state, when, and the one thing to press.
 *
 * Words wrap and are never cut: a reason that cannot be read whole is no reason. On a phone the name
 * and the button share the first line and the rest goes under them; `wide` buttons, too long to stand
 * beside a name, take a line of their own there and leave the state beside the name.
 */
export function QueueRow({
  name,
  about,
  state,
  when,
  action,
  wide = false,
  children,
}: {
  name: ReactNode;
  about?: ReactNode;
  state?: ReactNode;
  when?: ReactNode;
  action?: ReactNode;
  wide?: boolean;
  /** What opens under the line. */
  children?: ReactNode;
}) {
  return (
    <li className="relative px-(--panel-x) py-3 sm:py-2.5">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3.5 gap-y-1.5 text-body sm:flex-nowrap">
        <div className="order-1 min-w-0 max-sm:flex-1 max-sm:basis-[50%] sm:w-52 sm:shrink-0">{name}</div>
        <div className="order-3 min-w-0 text-ink-muted max-sm:flex-auto sm:flex-1">{about}</div>
        {state ? <div className={`${wide ? "order-2 sm:order-4" : "order-4"} flex shrink-0 flex-wrap items-center gap-1.5`}>{state}</div> : null}
        {when ? <div className="order-4 shrink-0 text-ink-muted max-sm:ml-auto sm:min-w-20 sm:text-right">{when}</div> : null}
        {action ? (
          <div className={`${wide ? "order-5 max-sm:basis-full sm:min-w-36" : "order-2 sm:order-5"} flex shrink-0 justify-end`}>{action}</div>
        ) : null}
      </div>
      {children}
    </li>
  );
}
