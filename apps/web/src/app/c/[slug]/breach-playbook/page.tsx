"use client";

import Link from "next/link";

import { InfoTip } from "@/components/console/infoTip";
import { PageStack } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { CopyButton } from "@/components/interior/copy-button";
import { NOTICE_BAR, NOTICE_BASE, PRIMARY_BUTTON_SM, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { BREACH_COPY as COPY, BREACH_STEPS, CUSTOMER_MESSAGE, RECORD_SHEET } from "./copy";

/**
 * What a business does if its customers' data leaks (D-943). Primary job: the next step,
 * in order, with the button for it. Static: nothing here is read from or written to us,
 * so it works when everything else is on fire.
 *
 * The timelines are the DPDP Rules 2025 as reported by secondary sources (the Rules' own
 * text was not read; `apps/api/compliance/breach.py` carries the same caveat), and the
 * duties commence about 13 May 2027 — earlier if a proposed shortening is notified, which
 * is UNKNOWN. The page says "about" and "reported" where the source is secondary.
 */
export default function BreachPlaybookPage() {
  const { session, href } = useClientRealm();

  useCopilotSurface({
    route: "/c/{slug}/breach-playbook",
    title: "If customer data leaks",
    realm: "client",
    fields: [],
    facts: [
      { key: "steps", label: "Steps on this page, in order", value: BREACH_STEPS.map((s) => s.title).join("; ") },
      { key: "advice", label: "Status of this page", value: "general steps, not legal advice" },
    ],
    apply: noFill,
  });

  return (
    <PageStack>
      <p role="note" className={`${NOTICE_BASE} ${NOTICE_BAR.warn} text-meta leading-snug`}>
        {COPY.notAdvice}
      </p>

      <ol className="@container space-y-3">
          {BREACH_STEPS.map((step, index) => (
            <li
              key={step.title}
              data-place={index === 0 ? "rose" : "green"}
              className={`flex gap-3.5 rounded-[1.125rem] p-4 sm:p-4.5 ${index === 0 ? "bg-(--place-tint)" : "border border-line bg-surface"}`}
            >
              <span
                aria-hidden
                className={`grid size-8 shrink-0 place-items-center rounded-full text-meta font-semibold ${index === 0 ? "bg-(--place) text-surface" : "bg-(--place-tint) text-(--place)"}`}
              >
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col items-start gap-y-2 @lg:grid @lg:grid-cols-[minmax(0,1fr)_17rem] @lg:items-center @lg:gap-x-5 @4xl:grid-cols-[minmax(0,1fr)_17rem_17.5rem]">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-x-1 text-heading text-ink">
                  <span>
                    <span className="sr-only">{index + 1}. </span>
                    {step.title}
                  </span>
                  {step.why && (
                    <InfoTip label={step.title}>
                      <p>{step.why}</p>
                    </InfoTip>
                  )}
                </h2>
                <p className="mt-0.5 text-body text-ink-muted">{step.line}</p>
              </div>
              {/* One column beside the words, the deadline over its button, until there is room for two. */}
              <div className="flex flex-col items-start gap-2 @4xl:contents">
                {step.when && (
                  <StatusPill wrap tone={step.when.startsWith("Now") ? "stop" : "warn"} className={`@4xl:justify-self-start ${index === 0 ? "bg-surface!" : ""}`}>
                    {step.when}
                  </StatusPill>
                )}
                <div className="flex flex-wrap items-center gap-2 empty:hidden @4xl:col-start-3 @4xl:justify-end">
                  {step.action === "record" && <CopyButton value={RECORD_SHEET} label={COPY.copyRecord} variant="text" />}
                  {step.action === "message" && (
                    <CopyButton value={CUSTOMER_MESSAGE} label={COPY.copyMessage} variant="text" />
                  )}
                  {step.action === "rights" && (
                    <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/data-rights`)}>
                      {COPY.openRights}
                    </Link>
                  )}
                  {step.action === "stop" && (
                    <>
                      <Link className={PRIMARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/settings/team`)}>
                        {COPY.openTeam}
                      </Link>
                      <a className={SECONDARY_BUTTON_SM} href={`mailto:${SUPPORT_EMAIL}?subject=Possible%20data%20breach`}>
                        {COPY.tellUs}
                      </a>
                      {/* The address itself, for a computer with no mail program set up. */}
                      <InfoTip label="our address" align="end">
                        <p>Write to us at</p>
                        <CopyButton value={SUPPORT_EMAIL} label={SUPPORT_EMAIL} variant="text" />
                      </InfoTip>
                    </>
                  )}
                </div>
              </div>
              </div>
            </li>
          ))}
        </ol>
    </PageStack>
  );
}
