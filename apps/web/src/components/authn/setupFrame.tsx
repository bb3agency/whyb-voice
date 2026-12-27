"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AuthCard, AuthFoot, AuthHeading } from "@/components/authPage";
import { BLANK_PLATE, LineUnder, PlateCard, PlateLine, type Plate } from "@/components/authn/nameplate";
import { Bar } from "@/components/authn/skeletons";
import { TEXT_ACTION } from "@/components/console/textAction";
import { LookMarker } from "@/components/lookMarker";
import { OfflineBanner } from "@/components/offline";
import { OnboardingStage, PART, QUESTION, SAID, STAGE_COLUMN, STAGE_FIELD, StageBar } from "@/components/onboarding/stage";
import { FIELD } from "@/components/controls";
import { BuildStamp } from "@/components/UpdateWatcher";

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
export const PROMISES = "border-t border-line pt-6";
/** The name and the kind, side by side where there is room. */
export const FIRST_TWO = "grid gap-x-3 gap-y-6 sm:grid-cols-2";
/** A step of setting up, beside the light: its words and fields, one under another. */
export const SETUP_COLUMN = `${STAGE_COLUMN} flex grow flex-col gap-6 pt-6 pb-8 lg:pt-12`;

/** Whether a piece stands on the set-up page's stage. On the other doors it keeps a card of its own. */
const OnStage = createContext(false);
const SetPlate = createContext<((plate: Plate) => void) | null>(null);

/**
 * The page a business is set up on, for the form and for every wait before it: the stage "Meet your
 * agent" stands on too, with the business on its card (founder, 25 Dec 2026), so the light does not
 * move from the first page of signing up to the last.
 */
export function SetupFrame({ children }: { children: ReactNode }) {
  const [plate, setPlate] = useState<Plate>(BLANK_PLATE);
  return (
    <>
      <LookMarker />
      <OfflineBanner />
      <OnboardingStage
        home
        light="sunrise"
        sideLabel="Your business"
        side={<PlateCard plate={plate} />}
        narrow={plate.madeBy === null ? <PlateLine plate={plate} /> : null}
      >
        <OnStage.Provider value={true}>
          <SetPlate.Provider value={setPlate}>
            {children}
            {/* Where a step ends in a bar these stand above it (`SetupLegal` in the form). */}
            <div className={`${STAGE_COLUMN} mt-auto pb-6 [[data-onboarding]:has([data-stage-bar])_&]:hidden`}>
              <SetupLegal />
            </div>
          </SetPlate.Provider>
        </OnStage.Provider>
      </OnboardingStage>
    </>
  );
}

/** Puts what is known of the business on the card. */
export function useSetupPlate({ name, address, leads, madeBy }: Plate) {
  const setPlate = useContext(SetPlate);
  const said = leads.join("\n");
  useEffect(() => {
    setPlate?.({ name, address, leads: said === "" ? [] : said.split("\n"), madeBy });
  }, [setPlate, name, address, said, madeBy]);
}

const LEGAL_LINK =
  "inline-flex items-center rounded-sm py-1 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

export function SetupLegal() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">
      <Link href="/legal/privacy" className={LEGAL_LINK}>
        Privacy
      </Link>
      <Link href="/legal/terms" className={LEGAL_LINK}>
        Terms
      </Link>
      <BuildStamp />
    </div>
  );
}

export function SetupPanel({ children }: { children: ReactNode }) {
  if (!useContext(OnStage)) return <AuthCard>{children}</AuthCard>;
  return <div className={`${SETUP_COLUMN} grow-0!`}>{children}</div>;
}

/** `arrived` as for `AuthHeading`: it took the place of a form, so focus comes to it. */
export function SetupHeading({ title, lead, arrived = false }: { title: string; lead?: ReactNode; arrived?: boolean }) {
  const open = useContext(OnStage);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open && arrived) heading.current?.focus();
  }, [open, arrived]);
  if (!open) return <AuthHeading title={title} lead={lead} arrived={arrived} />;
  return (
    <div>
      <h1 ref={heading} tabIndex={arrived ? -1 : undefined} className={QUESTION}>
        {title}
      </h1>
      {lead ? <p className={`mt-2 ${SAID}`}>{lead}</p> : null}
    </div>
  );
}

/** The line under the page's own work: the other way in, or the way back. */
export function SetupFoot({ children }: { children: ReactNode }) {
  if (!useContext(OnStage)) return <AuthFoot>{children}</AuthFoot>;
  return <p className={`${STAGE_COLUMN} pb-8 text-base text-ink-muted`}>{children}</p>;
}

/**
 * The business form before it can be typed in. Its own words are already where they will stand and
 * only what the server says is still a bar, so the form comes alive in place and nothing moves.
 */
export function BusinessFormWait() {
  return (
    <div className="flex min-w-0 grow flex-col">
      <div className={SETUP_COLUMN}>
        <SetupHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
        <div role="status">
          <span className="sr-only">Opening the form…</span>
          <div aria-hidden className="flex flex-col gap-6">
            <div className={FIRST_TWO}>
              {[NAME_QUESTION, KIND_QUESTION].map(({ label, empty, help }) => (
                <div key={label}>
                  <span className={`block ${PART}`}>{label}</span>
                  <div className={`${FIELD} mt-2 flex! ${STAGE_FIELD} items-center text-ink-muted`}>
                    <span className="truncate">{empty}</span>
                    {label === KIND_QUESTION.label ? <ChevronDown className="ml-auto h-4 w-4" /> : null}
                  </div>
                  <LineUnder two>{help}</LineUnder>
                </div>
              ))}
            </div>
            <div className="-my-3">
              <span className={`${TEXT_ACTION} text-base`}>{MORE_QUESTIONS}</span>
            </div>
            <PromisesWait />
          </div>
        </div>
      </div>
      <StageBar primary={<Bar className="h-12 w-44 rounded-full! max-sm:w-full" />} />
    </div>
  );
}

/** The two promises while their words are read from the server. */
export function PromisesWait() {
  return (
    <div aria-hidden className={`${PROMISES} space-y-6`}>
      <div className="h-18 space-y-3 pl-9 max-sm:h-24">
        <Bar className="h-3.5 w-full" />
        <Bar className="h-3.5 w-11/12" />
        <Bar className="h-3.5 w-2/3" />
      </div>
      <div className="h-56 space-y-3 rounded-2xl border border-line p-5">
        <Bar className="h-3.5 w-2/5" />
        <Bar className="h-3.5 w-full" />
        <Bar className="h-3.5 w-11/12" />
        <Bar className="h-3.5 w-full" />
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
      className="fixed inset-0 z-modal flex flex-col overflow-hidden bg-surface font-sans"
    >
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
