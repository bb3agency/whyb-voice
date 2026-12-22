import type { ReactNode } from "react";

/** One fact behind a mistake, its name first ("What it should do: …"). */
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <p className="[overflow-wrap:anywhere]">
      <span className="font-semibold text-ink">{name}:</span> {children}
    </p>
  );
}

/** A rule in the grey box, on the page and again in the question that puts it in or takes it out. */
export function RuleBox({ about, rule, note }: { about?: string; rule: string | null; note?: string | null }) {
  return (
    <div className="max-w-prose rounded-md bg-ink/[0.03] p-3 text-left dark:bg-white/5">
      {about ? <p className="text-meta text-ink-muted">{about}</p> : null}
      <p className="text-body text-ink [overflow-wrap:anywhere]">
        {rule ?? "It names the agent's own words, which stay on the client's account."}
      </p>
      {note ? <p className="mt-1 text-meta tabular-nums text-ink-muted">{note}</p> : null}
    </div>
  );
}
