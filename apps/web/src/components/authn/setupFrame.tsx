"use client";

import { ChevronDown, Plus } from "lucide-react";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

import { AuthCard, AuthFoot, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { BusinessMark, LineUnder, PLATE, PLATE_NAME, PLATE_STRIP } from "@/components/authn/nameplate";
import { Bar } from "@/components/authn/skeletons";
import { TEXT_ACTION } from "@/components/console/section";
import { LookMarker } from "@/components/lookMarker";
import { FIELD, FIELD_LABEL } from "@/components/ui";

export const BUSINESS_TITLE = "Tell us about your business";
export const BUSINESS_LEAD = "Then you meet your agent.";

/** The first two questions, in the form and in its wait, so the words stand still when the boxes come alive. */
export const NAME_QUESTION = {
  label: "Business name",
  empty: "Your business",
  address: "Its web address is made from the name.",
  help: "What your callers know you as.",
};
export const KIND_QUESTION = {
  label: "Kind of business",
  empty: "Choose one",
  help: "Shapes your agent's questions and lead columns.",
};
export const MORE_QUESTIONS = "Billing email or partner code";
export const PROMISES_TITLE = "Before we set it up";
export const PROMISES = "mt-2 border-t border-line pt-7";
export const FORM_COLUMN = "flex flex-col gap-6";

/**
 * Whether a piece stands on the set-up page's open ground. There it needs no card of its own: the
 * nameplate and the pledge are the white things on that page. On the other doors the voice field
 * moves behind it, so it keeps the card.
 */
const OpenGround = createContext(false);

/** The page a business is set up on: one column on still ground, for the form and for every wait before it. */
export function SetupFrame({ children }: { children: ReactNode }) {
  return (
    <AuthPageFrame width="form" still>
      <OpenGround.Provider value={true}>{children}</OpenGround.Provider>
    </AuthPageFrame>
  );
}

export function SetupPanel({ children }: { children: ReactNode }) {
  if (!useContext(OpenGround)) return <AuthCard>{children}</AuthCard>;
  return <div className="flex flex-col gap-6">{children}</div>;
}

/** `arrived` as for `AuthHeading`: it took the place of a form, so focus comes to it. */
export function SetupHeading({ title, lead, arrived = false }: { title: string; lead?: ReactNode; arrived?: boolean }) {
  const open = useContext(OpenGround);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open && arrived) heading.current?.focus();
  }, [open, arrived]);
  if (!open) return <AuthHeading title={title} lead={lead} arrived={arrived} />;
  return (
    <div className="space-y-1">
      <h1
        ref={heading}
        tabIndex={arrived ? -1 : undefined}
        className="text-balance text-title text-ink [overflow-wrap:anywhere] focus:outline-none sm:text-page"
      >
        {title}
      </h1>
      {lead ? <p className="text-body text-ink-muted">{lead}</p> : null}
    </div>
  );
}

/** The line under the page's own work: the other way in, or the way back. */
export function SetupFoot({ children }: { children: ReactNode }) {
  if (!useContext(OpenGround)) return <AuthFoot>{children}</AuthFoot>;
  return <p className="mt-6 text-body text-ink-muted">{children}</p>;
}

/**
 * The business form before it can be typed in. Its own words are already where they will stand and
 * only what the server says is still a bar, so the form comes alive in place and nothing moves.
 */
export function BusinessFormWait() {
  return (
    <SetupPanel>
      <SetupHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
      <div role="status">
        <span className="sr-only">Opening the form…</span>
        <div aria-hidden className={FORM_COLUMN}>
          <div>
            <span className={FIELD_LABEL}>{NAME_QUESTION.label}</span>
            <div className={`mt-1 border-line bg-surface ${PLATE}`}>
              <div className={`flex h-20 items-center gap-4 px-4 text-ink-faint sm:px-5 ${PLATE_NAME}`}>
                <BusinessMark name="" />
                {NAME_QUESTION.empty}
              </div>
              <div className={`border-line text-ink-faint ${PLATE_STRIP}`}>{NAME_QUESTION.address}</div>
            </div>
            <LineUnder>{NAME_QUESTION.help}</LineUnder>
          </div>
          <div>
            <span className={FIELD_LABEL}>{KIND_QUESTION.label}</span>
            <div className={`${FIELD} flex min-h-11! items-center text-ink-muted`}>
              {KIND_QUESTION.empty}
              <ChevronDown className="ml-auto h-4 w-4" />
            </div>
            <LineUnder two>{KIND_QUESTION.help}</LineUnder>
          </div>
          <div className="-my-3">
            <span className={TEXT_ACTION}>
              <Plus className="h-4 w-4" />
              {MORE_QUESTIONS}
            </span>
          </div>
          <PromisesWait />
          <Bar className="h-11 w-full rounded-md" />
        </div>
      </div>
    </SetupPanel>
  );
}

/** The two promises while their words are read from the server. */
export function PromisesWait() {
  return (
    <div aria-hidden className={PROMISES}>
      <span className="mb-4 block text-heading text-ink">{PROMISES_TITLE}</span>
      <div className="space-y-5">
        <div className="min-h-(--promise-wait) space-y-2.5 pl-7 [--promise-wait:15.625rem] sm:[--promise-wait:7.875rem] touch:pl-9">
          <Bar className="h-3.5 w-full" />
          <Bar className="h-3.5 w-11/12" />
          <Bar className="h-3.5 w-2/3" />
          <Bar className="h-3.5 w-1/2" />
        </div>
        <div className={`border-line bg-surface ${PLATE}`}>
          <div className="h-44 space-y-2.5 p-5">
            <Bar className="h-3.5 w-2/5" />
            <Bar className="h-3.5 w-full" />
            <Bar className="h-3.5 w-11/12" />
            <Bar className="h-3.5 w-full" />
          </div>
          <div className={`border-line ${PLATE_STRIP}`} />
        </div>
      </div>
    </div>
  );
}

/** The set-up form, opening: over the whole window, as `ConsoleOpening` is for the dashboard. */
export function SetupOpening({ over = false }: { over?: boolean }) {
  const page = (
    <div
      inert={over}
      data-setup-opening
      className="fixed inset-0 z-modal flex flex-col overflow-hidden bg-app font-sans"
    >
      <LookMarker />
      <SetupFrame>
        <BusinessFormWait />
      </SetupFrame>
    </div>
  );
  if (!over) return page;
  // Over a page with its own `<main>` and heading: this is only seen, and said beside it.
  return (
    <>
      <span role="status" className="sr-only">
        Opening the form…
      </span>
      {page}
    </>
  );
}
