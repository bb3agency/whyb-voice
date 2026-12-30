"use client";

import type { ReactNode } from "react";
import Link from "next/link";

import { InfoTip } from "@/components/console/infoTip";
import { Section } from "@/components/console/section";
import { viewAsHref } from "@/lib/api/session";
import { Term } from "@/lib/glossary";

const LINK =
  "rounded-sm font-emphasis text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:inline-flex touch:min-h-11 touch:items-center";

/**
 * What the operator does next for a client just created and invited: what to do at the left, where
 * to do it at the right. Numbers and calls out are held on the identity check, so it is a step here and
 * not left to be found in Held accounts. The account pays from credit at the standard price from its
 * first minute (D-707), so terms are a step only for limits of ours.
 */
export function NextSteps({ created }: { created: { id: string; slug: string } }) {
  const client = `/admin/tenants/${created.id}`;
  return (
    <Section panel title="What happens next">
      <ol className="divide-y divide-line text-body text-ink">
        <Step
          n={1}
          why="The trial started on the new-account terms, and the owner makes their first agent themselves. Terms you set here replace the ones it started with."
          action={
            <Link href={`${client}/credits`} className={LINK}>
              Trial terms
            </Link>
          }
        >
          Change the free trial, if you agreed other terms
        </Step>
        <Step
          n={2}
          action={
            <a href={viewAsHref(created.slug, "/settings/business")} className={LINK}>
              View as client
            </a>
          }
        >
          Help the owner fill in their business
        </Step>
        <Step
          n={3}
          why="Numbers and calls out stay held until it is on file."
          action={
            <Link href={`${client}/kyc`} className={LINK}>
              Identity check
            </Link>
          }
        >
          Record their identity check
        </Step>
        <Step
          n={4}
          why="They pay from credit at the standard price without this. Terms hold the spending and minute limits we set."
          action={
            <Link href={`${client}/commercials`} className={LINK}>
              Terms
            </Link>
          }
        >
          Set our limits, if you agreed any
        </Step>
        {/* D-692: outbound needs verified KYC and the owner's no-cold-calls pledge, and no DLT
            registration; D-693: the owner buys the number in their business's name. */}
        <Step
          n={5}
          why={
            <>
              Once their business is verified, and they accept the no-cold-calls pledge before
              calling out. No <Term id="dlt" /> registration is needed.
            </>
          }
        >
          The owner gets a number from Go live
        </Step>
        <Step n={6}>Make a test call yourself before they go live</Step>
      </ol>
    </Section>
  );
}

function Step({ n, why, action, children }: { n: number; why?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-12 items-center gap-3 py-2 first:pt-0 last:pb-0">
      {/* The screen reader hears the place from the list itself. */}
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-meta font-semibold tabular-nums text-ink-muted"
      >
        {n}
      </span>
      <span className="min-w-0 flex-1">
        {children}
        {why ? (
          <InfoTip label={`step ${n}`} afterWords>
            {why}
          </InfoTip>
        ) : null}
      </span>
      {action ? <span className="shrink-0">{action}</span> : null}
    </li>
  );
}
