"use client";

import Link from "next/link";

import { ROW_LINK, useCallAgain } from "@/components/calls/callAgain";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { ProblemNotice, formatCount, formatCountOf, formatIST, formatPhone } from "@/components/ui";
import { useCutShort, type CutShortPerson } from "@/lib/api/cutShort";
import { useClientRealm } from "@/lib/api/session";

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
      <ProblemNotice
        what="Calls we cut short did not load."
        error={cut.error}
        onRetry={() => void cut.refetch()}
      />
    );
  }
  if (!cut.data || cut.data.total === 0) return null;
  const { total, people } = cut.data;
  return (
    <FoldSection
      title="Calls we cut short"
      tone="people"
      aside={formatCountOf(total, "person", "people")}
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

function PersonRow({ slug, person }: { slug: string; person: CutShortPerson }) {
  const { href } = useClientRealm();
  const number = formatPhone(person.phone_e164);
  const who = person.name ?? number;
  const again = useCallAgain(person.call_id, who);
  return (
    <ActionRow
      wordy
      title={
        <Link href={href(`/c/${slug}/calls/${person.call_id}`)} className={ROW_LINK}>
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
