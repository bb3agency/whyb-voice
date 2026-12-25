import type { ReactNode } from "react";

import { IconTile } from "@/components/console/iconTile";
import { InfoTip } from "@/components/console/infoTip";

/*
 * EACH PROVIDER IS ITS OWN BOX (founder, 23 Dec 2026), on a phone and on a desktop: not rows of one
 * long box parted by hairlines, where one provider's accounts ran into the next one's name.
 */

/**
 * One service an agent can use, on one line: its logo, its name, how it stands and its one button. Its
 * connected accounts open under it (`open`), across the whole row, which their names and buttons need.
 */
export function ServiceBox({
  service,
  icon,
  name,
  about,
  state,
  action,
  result,
  open = false,
  children,
}: {
  service?: string;
  icon?: Parameters<typeof IconTile>[0]["icon"];
  name: string;
  /** What we do in it, behind the (i). */
  about?: ReactNode;
  state?: ReactNode;
  action?: ReactNode;
  /** What the last press here came to: a refusal, or what to do next. In sight, open or not. */
  result?: ReactNode;
  open?: boolean;
  /** The connected accounts (`AccountLine`). */
  children?: ReactNode;
}) {
  return (
    <li className={`flex min-w-0 flex-col justify-center rounded-card border border-line bg-surface p-4 ${open ? "col-span-full" : ""}`}>
      <div className="flex min-h-10 min-w-0 items-center gap-3.5">
        <IconTile service={service} icon={icon} />
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {name}
            {about ? (
              <InfoTip label={name} afterWords>
                {about}
              </InfoTip>
            ) : null}
          </p>
          {state ? <div className="mt-0.5 flex">{state}</div> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {result ? <div className="mt-3 space-y-3 empty:hidden">{result}</div> : null}
      {open ? <ul className="-mb-3 mt-3 divide-y divide-line border-t border-line">{children}</ul> : null}
    </li>
  );
}

/** The services side by side, three to a row at most. */
export function ServiceGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(max(17rem,30%),1fr))] sm:gap-4">
      {children}
    </ul>
  );
}

/** The saved keys, two to a row: each holds a name and three buttons. */
export function KeyGrid({ children }: { children: ReactNode }) {
  return <ul className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[repeat(auto-fit,minmax(24rem,1fr))]">{children}</ul>;
}

/** One saved key, with its buttons at the foot, so boxes side by side keep them level. */
export function KeyBox({
  service,
  icon,
  name,
  what,
  result,
  action,
}: {
  service: string;
  /** Drawn for a provider we hold no logo of. */
  icon?: Parameters<typeof IconTile>[0]["icon"];
  name: string;
  what: ReactNode;
  /** What the last press here came to: a refusal, or what to do next. */
  result?: ReactNode;
  action: ReactNode;
}) {
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <IconTile service={service} icon={icon} />
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{name}</p>
          <div className="text-meta text-ink-muted">{what}</div>
        </div>
      </div>
      {result ? <div className="mt-3 space-y-3 empty:hidden">{result}</div> : null}
      <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 pt-4">{action}</div>
    </li>
  );
}

/** A connected account: who it is and who uses it, with its buttons at the end of the line. */
export function AccountLine({
  children,
  actions,
  result,
}: {
  children: ReactNode;
  actions?: ReactNode;
  /** What the last test said, under the line. */
  result?: ReactNode;
}) {
  return (
    <li className="space-y-1.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">{children}</div>
        {actions}
      </div>
      {result}
    </li>
  );
}
