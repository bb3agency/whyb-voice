/**
 * Short facts on one wrapping line, a dot between them. Each fact stays whole, and the dot that
 * would start a new line falls in the clipped margin, so no line starts or ends with one.
 */
export function RowFacts({ facts }: { facts: string[] }) {
  return (
    <span className="mt-0.5 block overflow-hidden text-meta text-ink-muted">
      <span className="-ml-3.5 flex flex-wrap">
        {facts.map((fact) => (
          <span key={fact} className="flex min-w-0">
            <span aria-hidden className="w-3.5 shrink-0 text-center">
              ·
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{fact}</span>{" "}
          </span>
        ))}
      </span>
    </span>
  );
}
