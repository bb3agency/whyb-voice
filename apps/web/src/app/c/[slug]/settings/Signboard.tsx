"use client";

import Link from "next/link";
import { ChevronRight, Store } from "lucide-react";

import { Skeleton } from "@/components/ui";
import { DAY_LABELS, useBusinessProfile, type BusinessProfile } from "@/lib/api/businessProfile";
import { useClientRealm } from "@/lib/api/session";
import { languageName } from "@/lib/languageNames";

import { hoursLine, weekOf } from "./openingHours";

const QUIET = "text-white/80";
const LINE = "border-white/50";
/** The chips under the name are few; the page has every language. */
const MOST_LANGUAGES = 4;

/** The business as its own sign: its name, its hours and the languages it is served in. */
export function Signboard() {
  const { session, href } = useClientRealm();
  const profile = useBusinessProfile(session);
  return (
    <div className="relative flex min-w-0 flex-col rounded-[0.9375rem] bg-brand-strong px-4 py-3.5 text-white has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-white has-[a:focus-visible]:ring-inset sm:px-5.5 sm:py-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-body font-semibold">
          <Link href={href(`/c/${session.orgSlug}/settings/business`)} className="flex items-center gap-2.5 after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:outline-none">
            <Store aria-hidden className="size-4.5" />
            Your business
          </Link>
        </h2>
        <ChevronRight aria-hidden className={`size-4.5 shrink-0 ${QUIET}`} />
      </div>
      {profile.data ? (
        <Sign profile={profile.data} />
      ) : profile.isError ? (
        <div className="mt-3.5 text-body">
          <p>Your business details did not load.</p>
          <button
            type="button"
            className="relative mt-2 rounded-sm font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch:min-h-11"
            onClick={() => void profile.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="mt-4 opacity-40">
          <Skeleton rows={3} label="Reading your business details" />
        </div>
      )}
    </div>
  );
}

function Sign({ profile }: { profile: BusinessProfile }) {
  const hours = hoursLine(profile.hours);
  const steps = profile.setup.steps;
  const missing = [
    hours === null && "Opening hours",
    profile.branches.length === 0 && "Address",
    profile.services.length === 0 && "What you offer",
    profile.languages.length === 0 && "Languages",
  ].filter((part): part is string => part !== false);
  const more = profile.languages.length - MOST_LANGUAGES;
  return (
    <>
      <p className="mt-3.5 text-[1.625rem] leading-8 font-semibold tracking-[-0.015em] [overflow-wrap:anywhere] sm:text-[1.875rem] sm:leading-9">{profile.business_name}</p>
      {hours ? (
        <>
          <p className={`mt-1 text-body ${QUIET}`}>{hours}</p>
          <div aria-hidden className="mt-3.5 flex gap-1.5">
            {weekOf(profile.hours).map(({ day, says }) => {
              const open = says !== null && says !== "closed";
              return (
                <span
                  key={day}
                  data-open={open || undefined}
                  className={`grid size-7.5 place-items-center rounded-full text-meta font-semibold ${open ? "bg-white text-brand-strong" : `border border-dashed ${LINE} ${QUIET}`}`}
                >
                  {DAY_LABELS[day][0]}
                </span>
              );
            })}
          </div>
        </>
      ) : null}
      {profile.languages.length > 0 ? (
        <ul aria-label="Languages" className="mt-3.5 flex flex-wrap gap-2">
          {profile.languages.slice(0, MOST_LANGUAGES).map((tag) => (
            <li key={tag} className="rounded-full bg-white/15 px-2.75 py-0.5 text-meta">
              {languageName(tag) ?? tag}
            </li>
          ))}
          {more > 0 ? <li className={`py-0.5 text-meta ${QUIET}`}>and {more} more</li> : null}
        </ul>
      ) : null}
      {missing.length > 0 ? (
        <ul aria-label="Not given yet" className="mt-4 flex flex-wrap gap-2">
          {missing.map((part) => (
            <li key={part} className={`rounded-[0.5625rem] border border-dashed px-3 py-1.5 text-body ${LINE} ${QUIET}`}>
              {part}
            </li>
          ))}
        </ul>
      ) : null}
      <p className={`mt-auto pt-4 text-body tabular-nums ${QUIET}`}>
        {steps.filter((step) => step.state === "done").length} of {steps.length} answers given
      </p>
    </>
  );
}
