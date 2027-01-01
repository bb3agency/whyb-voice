"use client";

import Link from "next/link";
import { type ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD_INLINE, ProblemNotice } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useFormValidation } from "@/components/formValidation";

import { Verdict } from "./Verdict";
import { type ConsentForm } from "./consentForm";
import { CONSENT_COPY as COPY } from "./copy";

/**
 * "Can we message this number?" — the question people arrive with, and the one thing
 * every session on this account may do (`leads:read`, so it survives a D-22 read-only
 * support session).
 */
export function ConsentLookup({
  form,
  recordAction,
}: {
  form: ConsentForm;
  /** Offered under a verdict that is not a yes: the next thing someone does is record one. */
  recordAction?: ReactNode;
}) {
  /* Two forms on this screen, two `useFormValidation` instances: one refusal must never
     mark the other's field, and the ids the hook mints are per instance. */
  const valid = useFormValidation();
  const { lookup } = form;
  const { session, href } = useClientRealm();

  return (
    <LightBand light="sea">
      <LightTile className="sm:px-6! sm:py-5!">
      <section aria-label={COPY.lookupHeading}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[1.25rem] leading-7 font-semibold text-ink">{COPY.lookupHeading}</h2>
        <InfoTip label={COPY.lookupHeading.toLowerCase()} align="end">
          <p>{COPY.lookupTip}</p>
          <p>
            {COPY.description} {COPY.descriptionTip}
          </p>
        </InfoTip>
      </div>
      <form
        className="flex items-start gap-2"
        noValidate
        onSubmit={valid.onSubmit(() => {
          form.lookupFeedback.run(form.lookupPhone.trim());
        })}
      >
        {/* `min-w-0`: this wrapper is a flex item, and a flex item defaults to
            `min-width: auto` — so it took the search input's intrinsic width
            and would not shrink into a 320px phone's row. The input's own
            `max-w-full` can only cap it once the wrapper is allowed to give. */}
        <div className="min-w-0 max-sm:flex-1">
          <input
            {...valid.field("lookupPhone", COPY.lookupMissing)}
            required
            value={form.lookupPhone}
            onChange={(e) => {
              form.setLookupPhone(e.target.value);
              // A stale verdict beside a changed number is worse than no verdict.
              // (TanStack Query v5 `reset()` clears mutation state —
              // tanstack.com/query/v5/docs/framework/react/reference/useMutation)
              lookup.reset();
            }}
            minLength={8}
            maxLength={20}
            inputMode="tel"
            autoComplete="off"
            placeholder={COPY.phoneExample}
            aria-label={COPY.lookupLabel}
            className={`${FIELD_INLINE} w-80 max-w-full tabular-nums max-sm:w-full`}
          />
          {valid.error("lookupPhone")}
        </div>
        {/* Not disabled by the length rule: a button that is dead at seven digits explains
            nothing, and pressing it says what is wrong. */}
        <ActionButton
          type="submit"
          status={form.lookupFeedback.status}
          successLabel={COPY.checked}
          className="shrink-0"
        >
          {COPY.check}
        </ActionButton>
      </form>

      {/* A failed lookup is a refusal and nothing else. Every verdict this box can
          render is a claim about a PERSON's wishes; none of them may be printed on the
          strength of a request that never landed. */}
      {lookup.error != null && (
        <div className="mt-3">
          <ProblemNotice error={lookup.error} />
        </div>
      )}
      {/* Always mounted, so a screen reader hears the answer when it arrives. */}
      <div aria-live="polite">
        {lookup.data && (
          <div className="settings-enter mt-4 space-y-3 border-t border-line pt-4">
            <Verdict
              state={lookup.data}
              end={
                // The number is not carried over: it may never be in an address (hard rule 6).
                <Link href={href(`/c/${session.orgSlug}/do-not-call`)} className={`${TEXT_ACTION}`}>
                  {COPY.checkCalls}
                </Link>
              }
            />
            {lookup.data.messageable ? null : recordAction}
          </div>
        )}
      </div>
      </section>
      </LightTile>
    </LightBand>
  );
}
