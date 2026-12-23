import type { ReactNode } from "react";

import { IconTile } from "@/components/console/iconTile";

/**
 * EACH PROVIDER IS ITS OWN BOX (founder, 23 Dec 2026), on a phone and on a desktop: not rows of one
 * long box parted by hairlines, where one provider's accounts ran into the next one's name.
 *
 * `roomy` is for boxes that hold accounts, whose lines need the width for a name and two buttons.
 */
export function ProviderGrid({ roomy = false, children }: { roomy?: boolean; children: ReactNode }) {
  return (
    <ul
      className={`grid grid-cols-1 gap-3 sm:gap-4 ${
        roomy
          ? "lg:grid-cols-[repeat(auto-fit,minmax(24rem,1fr))]"
          : "sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"
      }`}
    >
      {children}
    </ul>
  );
}

/**
 * One provider: what it is, the accounts connected (`AccountLine`), and its own button at the foot,
 * so boxes side by side keep their buttons level.
 */
export function ProviderBox({
  service,
  icon,
  name,
  state,
  what,
  result,
  action,
  children,
}: {
  service: string;
  /** Drawn for a provider we hold no logo of. */
  icon?: Parameters<typeof IconTile>[0]["icon"];
  name: string;
  /** Its state, where the box's place does not already say it. */
  state?: ReactNode;
  what: ReactNode;
  /** What the last press here came to: a refusal, or what to do next. */
  result?: ReactNode;
  action?: ReactNode;
  /** The connected accounts. */
  children?: ReactNode;
}) {
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <IconTile service={service} icon={icon} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {name}
            {state}
          </p>
          <div className="text-meta text-ink-muted">{what}</div>
        </div>
      </div>
      {/* The last account's own room under it hangs out, or the box ends in a gap. */}
      {children ? (
        <ul className={`mt-4 divide-y divide-line border-t border-line ${action || result ? "" : "-mb-3"}`}>{children}</ul>
      ) : null}
      {result ? <div className={`mt-3 space-y-3 empty:hidden ${children && action ? "mb-3" : ""}`}>{result}</div> : null}
      {action ? (
        <div className={`mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 ${
            // A text button is taller than its word, and the box gives that room back; one with a
            // border keeps its own.
            children
              ? "-mb-1.5 border-t border-line pt-1.5 has-[>.border]:mb-0 has-[>.border]:pt-3 touch:not-has-[>.border]:-mb-3 touch:not-has-[>.border]:pt-0"
              : "pt-4"
          }`}>
          {action}
        </div>
      ) : null}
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
