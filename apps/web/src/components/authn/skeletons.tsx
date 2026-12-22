/**
 * The waits of the signed-in auth screens, drawn as skeletons of the layout that follows
 * rather than sentence cards, so nothing jumps when the answer lands (REDESIGN-2). Each
 * wait is one polite status whose words are for a screen reader; the bars are hidden.
 */

import { Panel } from "@/components/console/panel";

const BAR = "animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none";

/** One bar. Widths are Tailwind classes so they stay on the token scale. */
export function Bar({ className }: { className: string }) {
  return <div aria-hidden className={`${BAR} ${className}`} />;
}

/** A settings row in waiting: a label on the left, a short value on the right. */
export function RowBars({ value = "w-20" }: { value?: string }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <Bar className="h-3.5 w-28" />
      <Bar className={`h-3.5 ${value}`} />
    </div>
  );
}

/** Everything under the page heading, while the session itself is being checked: two panels. */
export function AccountPageSkeleton() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-(--panel-gap,2.5rem)">
      <span className="sr-only">Checking your session…</span>
      {[0, 1].map((panel) => (
        <Panel key={panel}>
          <Bar className="h-4 w-24" />
          <div aria-hidden className="-mb-3.5 mt-1 divide-y divide-line">
            <RowBars />
            <RowBars />
          </div>
        </Panel>
      ))}
    </div>
  );
}

/**
 * Any guarded screen while its session is checked (`SessionGate`): a heading bar over a
 * few hairline rows, the shape of every screen behind the gate.
 */
export function SessionWaitSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="space-y-6">
        <Bar className="h-5 w-40" />
        <div className="divide-y divide-line border-y border-line">
          <RowBars value="w-16" />
          <RowBars value="w-16" />
          <RowBars value="w-16" />
        </div>
      </div>
    </div>
  );
}
