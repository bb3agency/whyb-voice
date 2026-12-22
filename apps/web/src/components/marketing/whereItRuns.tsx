import { WHERE_IT_RUNS } from "@/lib/marketing/compliance";

/** Its sentences, each keeping the space after it, so the text read whole is the constant. */
const SENTENCES = WHERE_IT_RUNS.match(/[^.]+(?:\.(?!\s)[^.]+)*\.\s*/g) ?? [WHERE_IT_RUNS];

/**
 * `WHERE_IT_RUNS`, word for word, a sentence to a paragraph: about 200 words in one block is
 * a wall on a phone. No part of it may be shortened or left out (`lib/marketing/compliance`).
 */
export function WhereItRuns({ className = "" }: { className?: string }) {
  return (
    <div className={`max-w-3xl space-y-3 text-pretty text-ink-muted ${className}`}>
      {SENTENCES.map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
    </div>
  );
}
