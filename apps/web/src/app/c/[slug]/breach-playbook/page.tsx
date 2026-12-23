"use client";

import Link from "next/link";

import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { CopyButton } from "@/components/interior/copy-button";
import { NOTICE_BAR, NOTICE_BASE, PRIMARY_BUTTON_SM, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { resolvePlaceholders } from "@/lib/legal/placeholders";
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
  const supportEmail = resolvePlaceholders("{{SUPPORT_EMAIL}}");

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
      <PageTop summary={COPY.description} />
      <p role="note" className={`${NOTICE_BASE} ${NOTICE_BAR.warn} text-meta leading-snug`}>
        {COPY.notAdvice}
      </p>

      <Panel>
        <ol className="@container divide-y divide-line">
          {BREACH_STEPS.map((step, index) => (
            <li
              key={step.title}
              className="flex flex-col items-start gap-y-2 py-4 first:pt-0 last:pb-0 @lg:grid @lg:grid-cols-[minmax(0,1fr)_17rem] @lg:items-center @lg:gap-x-5 @4xl:grid-cols-[minmax(0,1fr)_17rem_17.5rem]"
            >
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-x-1 text-heading text-ink">
                  <span>
                    {index + 1}. {step.title}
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
                  <StatusPill wrap tone={step.when.startsWith("Now") ? "stop" : "warn"} className="@4xl:justify-self-start">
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
                      <a className={SECONDARY_BUTTON_SM} href={`mailto:${supportEmail}?subject=Possible%20data%20breach`}>
                        {COPY.tellUs}
                      </a>
                      {/* The address itself, for a computer with no mail program set up. */}
                      <InfoTip label="our address" align="end">
                        <p>Write to us at</p>
                        <CopyButton value={supportEmail} label={supportEmail} variant="text" />
                      </InfoTip>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Panel>
    </PageStack>
  );
}
