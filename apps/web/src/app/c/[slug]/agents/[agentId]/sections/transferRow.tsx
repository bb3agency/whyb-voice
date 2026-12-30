"use client";

/** The row of the agent's page that opens Transfer to a person, which is a page of its own: it has a
 *  team to list and two kinds of call to set, side by side. Drawn as the rows it stands among. */

import { Check, ChevronRight, PhoneForwarded } from "lucide-react";
import Link from "next/link";

import { useHandoff, type Agent } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";

import { NOT_LOADED } from "../../../campaigns/FoldSection";
import { AGENT_TABS, ROW_ID, transferPath } from "./agentSections";

export function TransferRow({ agent, slug }: { agent: Agent; slug: string }) {
  const { href } = useClientRealm();
  const { value, chip, done } = useTransferLine(agent);
  return (
    <section id={ROW_ID.handover} data-fold-row className="scroll-mt-24 border-line bg-surface">
      <Link
        href={href(transferPath(slug, agent.id))}
        data-place="sea"
        className="flex min-h-14.5 items-center gap-x-3 rounded-[inherit] px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
      >
        <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)">
          <PhoneForwarded className="size-4.25" />
        </span>
        <h2 className="min-w-0 text-body font-semibold text-ink max-sm:flex-1">{AGENT_TABS.handover}</h2>
        <span className="min-w-0 flex-1 truncate text-body text-ink-muted max-sm:hidden">{value}</span>
        {chip ? (
          <span data-place="festival" className="rounded-[7px] bg-(--place-tint) px-2 py-0.5 text-meta font-semibold text-(--place) sm:shrink-0">
            {chip}
          </span>
        ) : null}
        {done ? <Check role="img" aria-label="Done" className="size-4 shrink-0 text-brand" /> : null}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
      </Link>
    </section>
  );
}

/** What the row says of the saved list, and what in it needs the owner. */
function useTransferLine(agent: Agent): { value?: string; chip?: string; done: boolean } {
  const { session } = useClientRealm();
  const handoff = useHandoff(session, agent.id);
  if (!handoff.data) return { value: handoff.error ? NOT_LOADED() : undefined, done: false };
  const { enabled, members, urgent, unavailable_reason: why } = handoff.data;
  if (why === "platform_cannot_transfer") return { value: "Not available now", done: false };
  const urgentOn = urgent.available && urgent.enabled;
  const choose = urgent.suggested ? "Choose who we ring" : undefined;
  if (!enabled && !urgentOn) return { value: "Off, they get a call-back", chip: choose, done: false };
  const called = members.filter((member) => member.active && enabled && member.takes_calls);
  const rung = members.filter((member) => member.active && urgentOn && member.takes_urgent);
  const names = members.filter((member) => called.includes(member) || rung.includes(member)).map((member) => member.label);
  const chip =
    (enabled && called.length === 0) || (urgentOn && rung.length === 0)
      ? "Nobody chosen"
      : enabled && why === "hours_unknown"
        ? "Check the hours"
        : choose;
  const value = names.length > 0 ? names.join(", ") : "On";
  return { value: enabled ? value : `Urgent calls: ${value}`, chip, done: chip === undefined };
}
