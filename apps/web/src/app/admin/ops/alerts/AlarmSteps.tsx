import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { MonoValue } from "@/components/ui";

/** Where a runbook can be read (`apps/api/core/console_links.runbook_link`): this console serves none. */
const RUNBOOKS = "https://github.com/bb3agency/whyb-voice/blob/production/";
const LINK = "font-semibold underline underline-offset-2";

/** A console address or a runbook in our own words. One with a blank left to fill in is no page. */
const PLACE = /(\/admin(?:\/[\w#?=.-]*\w)+(?![\w/<{]|\.\w)|runbooks\/[\w-]+\.md)/g;

function withPlaces(text: string): ReactNode {
  return text.split(PLACE).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : part.startsWith("runbooks/") ? (
      <a key={i} href={`${RUNBOOKS}${part}`} target="_blank" rel="noreferrer" className={LINK}>
        {part}
      </a>
    ) : (
      <Link key={i} href={part} className={LINK}>
        {part}
      </Link>
    ),
  );
}

/**
 * What the alarm index says to do about one alarm, as its mail says it. Only the urgent kind is mailed,
 * so for every other alarm this is the one place that says it.
 */
export function AlarmSteps({ steps }: { steps: readonly string[] }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5">
      {steps.map((step) => (
        <li key={step} className="[overflow-wrap:anywhere]">
          {step.split("`").map((part, i) =>
            // Between two backticks stands a name or a command; a place among them is still a link.
            i % 2 === 0 || part.search(PLACE) >= 0 ? (
              <Fragment key={i}>{withPlaces(part)}</Fragment>
            ) : (
              <MonoValue key={i} className="break-all">
                {part}
              </MonoValue>
            ),
          )}
        </li>
      ))}
    </ol>
  );
}
