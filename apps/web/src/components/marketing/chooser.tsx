"use client";

import type { MouseEvent, ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import type { LightName } from "@/lib/light/palettes";

import { WORDS } from "./home/frame";
import { lightInTurn, LightTray } from "./lightStage";
import { OpenFromHash } from "./openFromHash";

export interface Choice {
  /** The row's address: a link to it opens it. */
  readonly id: string;
  readonly name: string;
  readonly line: ReactNode;
  readonly picture: ReactNode;
  /** The light under the picture; left out, each row takes the next one. */
  readonly light?: LightName;
  /** What the row holds under its picture: folded lists, a link. */
  readonly more: ReactNode;
}

/** Below the header (`scroll-mt-20` on the row). */
const HEADER_PX = 64;

/** Opening a row closes a tall one above it, which can carry the opened row off the top. */
function keepInView(event: MouseEvent<HTMLElement>) {
  const row = event.currentTarget.parentElement;
  requestAnimationFrame(() => {
    if (row && row.getBoundingClientRect().top < HEADER_PX) row.scrollIntoView();
  });
}

/**
 * A list of names, one of them open on its picture. On a phone the open one spreads under its
 * name; from `lg` the names stand in a column and the open one's picture fills the tray beside
 * them, as `home/callTypes.tsx` shows its calls.
 *
 * The browser's own exclusive disclosure (`<details name>`) rather than state: it works without
 * script, the page's Find opens the right row, and a closed row's words stay in the markup. From
 * `lg` the open name takes no click, because closing it would leave the tray empty.
 */
export function Chooser({ group, choices }: { group: string; choices: readonly Choice[] }) {
  return (
    <div className="relative mt-6 divide-y divide-dashed divide-ink/20 lg:mt-10 lg:min-h-[38rem] lg:divide-y-0">
      <OpenFromHash />
      {choices.map(({ id, name, line, picture, light, more }, i) => (
        <details key={id} id={id} name={group} open={i === 0} className="group/choice scroll-mt-20 lg:w-1/2 lg:pr-12">
          <summary
            onClick={keepInView}
            className="flex min-h-11 cursor-pointer list-none items-center gap-4 rounded-sm py-3.5 text-ink transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong lg:py-2 lg:text-ink-faint lg:hover:text-ink lg:group-open/choice:pointer-events-none lg:group-open/choice:text-ink [&::-webkit-details-marker]:hidden"
          >
            <h3 className="min-w-0 flex-1 text-xl leading-7 text-pretty lg:text-2xl lg:leading-8">
              {/* On the words: the stylesheet's own weight for headings outranks a class on the h3. */}
              <span className="lg:font-normal">{name}</span>
            </h3>
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-ink-faint transition-transform duration-(--duration-base) ease-out group-open/choice:rotate-180 lg:hidden"
            />
          </summary>
          <div className="pb-6 lg:pb-5">
            <p className={`${WORDS} max-w-md`}>{line}</p>
            <LightTray
              light={light ?? lightInTurn(i)}
              part={i}
              className={`mt-5 flex items-center justify-center px-4 pt-6 pb-12 lg:absolute lg:top-0 lg:right-0 lg:mt-0 lg:h-[38rem] lg:w-[calc(50%-1rem)] lg:px-8 lg:py-10`}
            >
              {picture}
            </LightTray>
            {/* Smaller and set in, so a list inside a row is not taken for the next row. */}
            <div className="mt-3 max-lg:pl-4 [&_h4]:text-base">{more}</div>
          </div>
        </details>
      ))}
    </div>
  );
}

/** Plain sentences inside a fold. */
export function Lines({ children }: { children: readonly ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 marker:text-ink-faint">
      {children.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}
