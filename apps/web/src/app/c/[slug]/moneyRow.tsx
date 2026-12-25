import type { ReactNode } from "react";

/**
 * A row of the home screen's money block while its figure is loading or has failed: the
 * row's own label, then the skeleton or the refusal, on the same flush-left edge as the figure
 * it stands in for, so the column does not jump as reads arrive.
 *
 * The label is a heading (under the block's own h2) because it names what the refusal
 * under it is about.
 */
export function MoneyRowPending({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-[0.8125rem] text-ink-muted">{label}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}
