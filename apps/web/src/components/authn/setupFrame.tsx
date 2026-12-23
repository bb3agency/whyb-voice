"use client";

import type { ReactNode } from "react";

import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { Bar } from "@/components/authn/skeletons";
import { LookMarker } from "@/components/lookMarker";

export const BUSINESS_TITLE = "Tell us about your business";
export const BUSINESS_LEAD = "Then you meet your agent.";

/** The page a business is set up on: one column on still ground, for the form and for every wait before it. */
export function SetupFrame({ children }: { children: ReactNode }) {
  return (
    <AuthPageFrame width="form" still>
      {children}
    </AuthPageFrame>
  );
}

/** The business form's own shape, with its heading already in place, so nothing jumps when it comes. */
export function BusinessFormWait() {
  return (
    <AuthCard>
      <AuthHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
      <div role="status">
        <span className="sr-only">Opening the form…</span>
        <div aria-hidden className="flex flex-col gap-5">
          {["w-28", "w-32"].map((label) => (
            <div key={label} className="space-y-2">
              <Bar className={`h-3.5 ${label}`} />
              <Bar className="h-3 w-52" />
              <Bar className="h-10 w-full" />
            </div>
          ))}
          <Bar className="h-3.5 w-56" />
          <Bar className="h-40 w-full" />
          <Bar className="h-11 w-full" />
        </div>
      </div>
    </AuthCard>
  );
}

/** The set-up form, opening: over the whole window, as `ConsoleOpening` is for the dashboard. */
export function SetupOpening({ over = false }: { over?: boolean }) {
  const page = (
    <div inert={over} data-setup-opening className="fixed inset-0 z-modal flex flex-col overflow-hidden bg-app font-sans">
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
