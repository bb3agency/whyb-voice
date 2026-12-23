"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { BusinessAddress, BusinessMark, PLATE, PLATE_STRIP } from "@/components/authn/nameplate";
import { AUTH_BUTTON } from "@/components/authn/fields";
import { SetupPanel } from "@/components/authn/setupFrame";
import { PRIMARY_BUTTON } from "@/components/ui";
import type { SignupOut } from "@/lib/api/signup";

/**
 * The business is made: the nameplate that was being written, finished and in colour, and the way
 * to the agent. The plate's name is the page's heading, so the name is said once.
 */
export function BusinessReady({ created }: { created: SignupOut }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone with the form; focus here also reads the outcome out.
  useEffect(() => heading.current?.focus(), []);
  return (
    <SetupPanel>
      <div className={`stage-in border-(--success-line) bg-brand-soft ${PLATE}`}>
        <div className="flex items-center gap-4 px-4 py-6 sm:gap-5 sm:px-5 sm:py-8">
          <span className="relative shrink-0">
            <BusinessMark
              name={created.name}
              className="size-14! bg-surface! text-[20px]! sm:size-16! sm:text-[24px]!"
            />
            <span className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full bg-action text-on-action ring-2 ring-brand-soft">
              <Check aria-hidden className="piece-done size-3.5" strokeWidth={3} />
            </span>
          </span>
          <h1 ref={heading} tabIndex={-1} className="min-w-0 focus:outline-none">
            <span className="block text-balance text-title text-ink [overflow-wrap:anywhere] sm:text-page">
              {created.name}
            </span>{" "}
            <span className="block text-body font-emphasis text-brand-strong">is set up</span>
          </h1>
        </div>
        <div className={`border-(--success-line) ${PLATE_STRIP}`}>
          <BusinessAddress slug={created.slug} />
        </div>
      </div>

      {created.next_steps.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-heading text-ink">What happens next</h2>
          {/* The server's list, not ours: a second copy of these rules in the frontend would be a
              second copy to keep in step. */}
          <ol className="list-decimal space-y-2 pl-5 text-body text-ink-muted">
            {created.next_steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      ) : null}

      <div className="space-y-2">
        <Link href={`/c/${created.slug}/agents/first`} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
          Meet your agent
        </Link>
        <div className="text-meta text-ink-muted">
          <p>Nothing is charged during your free trial.</p>
          <p>You are its {created.role}.</p>
        </div>
      </div>
    </SetupPanel>
  );
}
