import type { ReactNode } from "react";

import { IconTile } from "@/components/console/iconTile";

/** The one button of a row with nothing connected: as wide as the longest of them, so all have the
 *  same edges. */
export const CONNECT_WIDTH = "sm:min-w-44";

/**
 * One service in "Accounts your agents use": what it is, with the service's own button at the end of
 * that line, and under it one line per connected account (`AccountLine`). Accounts stacked beside
 * two lines of words left a tall gap under the words. On a phone the button comes last.
 */
export function ServiceRow({
  service,
  name,
  state,
  what,
  action,
  children,
}: {
  service: string;
  name: string;
  /** The state's pill. */
  state: ReactNode;
  what: ReactNode;
  action?: ReactNode;
  /** The connected accounts. */
  children?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-1 gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-start gap-4">
        <IconTile service={service} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-body font-semibold text-ink">
            {name}
            {state}
          </p>
          <p className="text-meta text-ink-muted">{what}</p>
        </div>
      </div>
      {children ? <div className="min-w-0 space-y-3 pl-14 sm:col-span-2 sm:row-start-2">{children}</div> : null}
      {action ? <div className="pl-14 sm:col-start-2 sm:row-start-1 sm:pl-0">{action}</div> : null}
    </li>
  );
}

/** A connected account: who it is and who uses it, with its buttons at the end of the line. */
export function AccountLine({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
      <div className="min-w-0">{children}</div>
      {actions}
    </div>
  );
}
