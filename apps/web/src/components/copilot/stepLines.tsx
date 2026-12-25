/**
 * A proposal's value the server sent as one line per item (a Follow-up's steps, a list of people),
 * drawn as a list rather than a run-on paragraph. Shared by the chat's card and the approvals inbox.
 */

export function isLines(value: string): boolean {
  return value.includes("\n");
}

/** What the lines are now and what they would become. */
export function Steps({ current, proposed }: { current: string | null; proposed: string }) {
  return (
    <div className="mt-2 space-y-1.5 text-meta">
      {current !== null && <StepList label="Now" text={current} />}
      <StepList label="After" text={proposed} />
    </div>
  );
}

function StepList({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-ink-faint">{label}</p>
      <StepLines text={text} className="mt-0.5 font-semibold text-ink" />
    </div>
  );
}

/** One line per item; a value of one line is that line. */
export function StepLines({ text, className = "" }: { text: string; className?: string }) {
  return (
    <ul className={`space-y-0.5 ${className}`}>
      {text.split("\n").map((line, index) => (
        <li key={index} className="break-words [overflow-wrap:anywhere]">
          {line}
        </li>
      ))}
    </ul>
  );
}
