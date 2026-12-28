"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { SETUP_COLUMN } from "@/components/authn/setupFrame";
import { PART, QUESTION, SAID, STAGE_PRIMARY, StageBar } from "@/components/onboarding/stage";
import { PRIMARY_BUTTON_LG } from "@/components/controls";
import type { SignupOut } from "@/lib/api/signup";

/** What the guide asks for, step by step (`STEPS` in `lib/firstAgent`). */
const NEXT = [
  { title: "Tell it about your business", line: "Your words and a few answers." },
  { title: "Give it a name and a voice", line: "Play a few and pick one." },
  { title: "Hear it", line: "It rings your phone, and you answer." },
] as const;

/** The business is made: it stands finished on the card, and the way leads to its agent. */
export function BusinessReady({ created }: { created: SignupOut }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone with the form; focus here also reads the outcome out.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex min-w-0 grow flex-col">
      <div className={SETUP_COLUMN}>
        <div>
          <h1 ref={heading} tabIndex={-1} className={QUESTION}>
            {created.name} is set up
          </h1>
          <p className={`mt-2 ${SAID}`}>
            {created.free_trial
              ? "Nothing is charged during your free trial."
              : "Your free trial was used by your other business. Add credit to hear your agent call."}
          </p>
        </div>
        <ol aria-label="What happens next">
          {NEXT.map(({ title, line }, index) => (
            <li key={title} className="flex gap-4 border-b border-line py-4 first:pt-0 last:border-0">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-base font-emphasis text-brand-strong">
                {index + 1}
              </span>
              <span className="min-w-0">
                <span className={`block ${PART}`}>{title}</span>
                <span className="block text-base leading-6 text-ink-muted">{line}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <StageBar
        primary={
          <Link href={`/c/${created.slug}/agents/first`} className={`${PRIMARY_BUTTON_LG} ${STAGE_PRIMARY}`}>
            Meet your agent
          </Link>
        }
      />
    </div>
  );
}
