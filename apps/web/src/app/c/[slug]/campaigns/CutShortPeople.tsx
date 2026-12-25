"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { ROW_LINK, useCallAgain } from "@/components/calls/callAgain";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { ProblemNotice, Skeleton, formatCount, formatCountOf, formatIST, formatPhone } from "@/components/ui";
import { useCutShort, type CutShortPerson } from "@/lib/api/cutShort";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import { unanswered, useHold } from "@/lib/useHold";

import { FoldSection } from "./FoldSection";

/**
 * THE PEOPLE WHOSE CALL WE CUT SHORT (D-1149), first on the campaign's page because only the
 * owner can act on them: nobody is rung again by itself. Nothing is drawn while nobody waits.
 */
export function CutShortPeople({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session } = useClientRealm();
  const cut = useCutShort(session, campaignId);
  if (cut.error && !cut.data) {
    return (
      <Panel>
        <ProblemNotice
          what="Calls we cut short did not load."
          error={cut.error}
          onRetry={() => void cut.refetch()}
        />
      </Panel>
    );
  }
  if (!cut.data || cut.data.total === 0) return null;
  const { total, people } = cut.data;
  return (
    <FoldSection
      title="Calls we cut short"
      tone="people"
      // Only the owner can act on it, so it stands open until they fold it.
      defaultOpen
      value={formatCountOf(total, "person", "people")}
      hint="A fault on our side ended these early. Nobody is called again unless you say so."
    >
      <ActionRows label="People to call again">
        {people.map((person) => (
          <PersonRow key={person.call_id} slug={slug} person={person} />
        ))}
      </ActionRows>
      {total > people.length && (
        <p className="mt-3 text-meta text-ink-muted">
          Showing the latest {formatCount(people.length)} of {formatCount(total)}.
        </p>
      )}
    </FoldSection>
  );
}

/**
 * Those people, then the rest of the page. The rest waits for them: drawn first, it was pushed most
 * of a screen down when they arrived. Hidden rather than held back, so its own reads start at once.
 */
export function AfterCutShort({
  slug,
  campaignId,
  children,
}: {
  slug: string;
  campaignId: string;
  children: ReactNode;
}) {
  const { session } = useClientRealm();
  const held = useHold(unanswered(useCutShort(session, campaignId)));
  return (
    <>
      {held ? (
        <Panel>
          <Skeleton rows={4} label="Loading how it stands" />
        </Panel>
      ) : null}
      <CutShortPeople slug={slug} campaignId={campaignId} />
      <div hidden={held} className="fold-rows">
        {children}
      </div>
    </>
  );
}

function PersonRow({ slug, person }: { slug: string; person: CutShortPerson }) {
  const { href } = useClientRealm();
  const from = useFromHere();
  const number = formatPhone(person.phone_e164);
  const who = person.name ?? number;
  const again = useCallAgain(person.call_id, who);
  return (
    <ActionRow
      wordy
      title={
        <Link href={from(href(`/c/${slug}/calls/${person.call_id}`))} className={ROW_LINK}>
          {who}
        </Link>
      }
      detail={
        <>
          <span className="tabular-nums">
            {person.name ? `${number} · ` : null}
            {formatIST(person.at)}
          </span>
          {person.last_words ? (
            <span className="block">
              {person.last_said_by === "agent" ? "Agent" : "They"} said last: “{person.last_words}”
            </span>
          ) : null}
          {again.answer}
        </>
      }
      action={
        person.call_back_at ? (
          <p className="text-meta text-ink">
            Call booked <span className="whitespace-nowrap tabular-nums">{formatIST(person.call_back_at)}</span>
          </p>
        ) : (
          again.buttons
        )
      }
    />
  );
}
