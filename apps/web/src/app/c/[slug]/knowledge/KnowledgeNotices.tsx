"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { useToast } from "@/components/arc/toast";
import { Panel } from "@/components/console/panel";
import { PipMark } from "@/components/illustration/pip";
import { ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, formatCountOf } from "@/components/ui";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useStillInScripts, type ScriptStillSays } from "@/lib/api/stillInScripts";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { pipLocked, usePipConsent } from "@/lib/copilot/conversation";

import { WHITE_CARD } from "./cards";

/**
 * While Pip is off, an agent finds an answer only by the business's own words: nothing is sent to
 * be understood by meaning or put into another language (D-952, D-1142). Said once, beside the
 * switch that changes it, and not at all while the read is out.
 */
export function FindByMeaning() {
  const session = useClientSession();
  const { href } = useClientRealm();
  const consent = usePipConsent(session);
  if (consent.isError && !consent.data) {
    return (
      <Panel>
        <ProblemNotice
          what={`We could not check whether ${ASSISTANT_NAME} is on.`}
          error={consent.error}
          onRetry={() => void consent.refetch()}
        />
      </Panel>
    );
  }
  if (!consent.data || !pipLocked(consent.data)) return null;
  const termsDue = consent.data.status === "terms_due";
  return (
    <div className={`${WHITE_CARD} gap-3 sm:flex-row! sm:items-center`}>
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[0.5625rem] bg-brand-soft">
        <PipMark size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-ink">Callers say things their own way</p>
        <p className="text-body text-ink-muted">
          With {ASSISTANT_NAME} on, agents also find answers by meaning, across languages.
          {consent.data.can_accept
            ? null
            : termsDue
              ? " It starts once the account owner accepts our terms."
              : " The account owner can turn it on."}
        </p>
      </div>
      {consent.data.can_accept ? (
        <Link href={href(`/c/${session.orgSlug}/${termsDue ? "agreements" : "assistant"}`)} className={`${SECONDARY_BUTTON} shrink-0`}>
          {termsDue ? "Read our terms" : `Turn on ${ASSISTANT_NAME}`}
        </Link>
      ) : null}
    </div>
  );
}

const PLACE: Record<ScriptStillSays["kind"], string> = {
  inbound_line: "inbound",
  campaign: "campaigns",
};

/** A removed price or number an owner's own script still says: a button for each script. */
export function StillInScripts() {
  const session = useClientSession();
  const { href } = useClientRealm();
  const { scripts, dismiss } = useStillInScripts(session.orgSlug);
  const { toast } = useToast();
  const top = useRef<HTMLDivElement>(null);
  const which = scripts.map((script) => script.id).join();
  const said = `${
    scripts.length === 1 ? "One script still says" : `${formatCountOf(scripts.length, "script")} still say`
  } what you removed.`;
  // What was removed may be far down the page. The toast says it there and offers the way up,
  // rather than moving the page and losing the owner's place in the list. Only news is told:
  // coming back to the page, or one script fewer, is not.
  const told = useRef(which);
  useEffect(() => {
    const before = told.current.split(",");
    told.current = which;
    if (!which || which.split(",").every((id) => before.includes(id))) return;
    toast({
      id: "still-in-scripts",
      title: said,
      action: {
        label: "See them",
        onClick: () => {
          top.current?.scrollIntoView?.({ block: "center" });
          top.current?.focus({ preventScroll: true });
        },
      },
    });
  }, [which, said, toast]);
  if (scripts.length === 0) return null;
  return (
    <div ref={top} tabIndex={-1} className="focus:outline-none">
    <Panel className="space-y-3">
      <p className="text-body text-ink">{said}</p>
      <ul className="divide-y divide-line border-y border-line">
        {scripts.map((script) => (
          <li key={script.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">{script.name}</span>
            <Link
              href={href(`/c/${session.orgSlug}/${PLACE[script.kind]}/${script.id}`)}
              className={SECONDARY_BUTTON_SM}
            >
              Open script
            </Link>
          </li>
        ))}
      </ul>
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={dismiss}>
        Done
      </button>
    </Panel>
    </div>
  );
}
