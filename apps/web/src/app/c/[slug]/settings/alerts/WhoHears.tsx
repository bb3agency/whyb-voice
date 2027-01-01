"use client";

import { Mail, Phone, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Drawer } from "@/components/console/drawer";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount, formatPhone } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useTeamContacts, type TeamContact } from "@/lib/api/teamAlerts";
import { useNamedPart } from "@/lib/useNamedPart";

import { TeamList } from "./TeamList";

/** The most people named on the tile; the rest are counted, and all stand in the drawer. */
const NAMED = 4;

/** Whether an address on the list gets anything: a code never entered, or a WhatsApp since gone. */
const getsAlerts = (contact: TeamContact) => contact.verified && !(contact.channel === "whatsapp" && !contact.whatsapp_account_id);

export interface OwnerRow {
  /** The reader is the owner, so the row is "You". */
  you: boolean;
  /** Whether the account email gets them; undefined until the alerts are read. */
  email: boolean | undefined;
  /** Whether their own WhatsApp does; undefined where the reader cannot know. */
  whatsapp: boolean | undefined;
}

/**
 * WHO HEARS ABOUT HOT LEADS (D-967): the owner first, then the business's own addresses. Everyone on
 * it hears about the same calls, once per person per channel per call. What counts is set on each
 * agent. Adding, confirming by code and removing are in the drawer (`TeamList`).
 */
export function WhoHears({
  title,
  each,
  owner,
  canWrite,
  reason,
}: {
  title: string;
  /** "Each person once per …" in this business's word. */
  each: string;
  owner: OwnerRow;
  canWrite: boolean;
  reason: string | null;
}) {
  const { session, href } = useClientRealm();
  const contacts = useTeamContacts(session);
  const [open, setOpen] = useState<"list" | "add" | null>(null);
  useNamedPart(true, (id) => {
    if (id === "who-hears") setOpen("list");
  });
  const people = contacts.data?.contacts;
  const room = contacts.data !== undefined && contacts.data.contacts.length < contacts.data.max_contacts;
  const toConfirm = people?.some((contact) => !contact.verified);
  const who = owner.you ? "You" : "The owner";
  return (
    <LightTile id="who-hears">
      <CardName icon={Users} place="sunrise" heading="h2">
        {title}
      </CardName>
      {people?.length === 0 ? (
        <TileFigure under={ownerBy(owner)}>{owner.you ? "Only you" : "Only the owner"}</TileFigure>
      ) : (
        <ul aria-label={title} className="mt-2 divide-y divide-line">
          <PersonRow mark={who.charAt(0)} name={who} email={owner.email} whatsapp={owner.whatsapp} />
          {people?.slice(0, NAMED - 1).map((contact) => (
            <PersonRow
              key={contact.id}
              mark={contact.channel === "whatsapp" ? undefined : contact.address.charAt(0).toUpperCase()}
              name={contact.channel === "whatsapp" ? formatPhone(contact.address) : contact.address}
              email={contact.channel === "email" && getsAlerts(contact)}
              whatsapp={contact.channel === "whatsapp" && getsAlerts(contact)}
              problem={!contact.verified ? "Code to enter" : getsAlerts(contact) ? null : "WhatsApp disconnected"}
            />
          ))}
        </ul>
      )}
      {people && people.length > NAMED - 1 ? (
        <p className="border-t border-line pt-2.5 text-meta text-ink-muted">and {formatCount(people.length - NAMED + 1)} more</p>
      ) : null}
      {people === undefined ? (
        contacts.error != null ? (
          <ProblemNotice error={contacts.error} what="Your team did not load." onRetry={() => void contacts.refetch()} />
        ) : (
          <Skeleton rows={2} label="Checking your team" />
        )
      ) : null}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        {room || people === undefined ? (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} max-sm:w-full`}
            disabled={!canWrite || people === undefined}
            title={reason ?? undefined}
            onClick={() => setOpen("add")}
          >
            <UserPlus aria-hidden className="size-4" />
            Add someone from your team
          </button>
        ) : null}
        {people && people.length > 0 ? (
          <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={() => setOpen("list")}>
            {!canWrite ? "See everyone" : toConfirm ? "Enter the code" : "Change"}
            <span className="sr-only">: {title.toLowerCase()}</span>
          </button>
        ) : null}
      </div>
      <Drawer open={open !== null} onClose={() => setOpen(null)} title={title} description={each}>
        <div className="space-y-4">
          <p className="text-body text-ink-muted">
            The email has the caller&apos;s name and a link to their page, so {owner.you ? "you" : "the owner"} and your team can call back.
          </p>
          <ul className="divide-y divide-line">
            <li className="pb-4">
              <p className="text-body font-semibold text-ink">{who}</p>
              <p className="text-meta text-ink-muted">
                Email to {owner.you ? "your" : "the"} account email
                {owner.email === undefined ? "" : owner.email ? " · On" : " · Off on the Email card"}
              </p>
            </li>
            <TeamList canWrite={canWrite} reason={reason} adding={open === "add"} />
          </ul>
          <p className="flex flex-wrap items-center gap-x-5 border-t border-line pt-2 text-meta text-ink-muted">
            <span>Each agent sets what counts.</span>
            <Link href={href(`/c/${session.orgSlug}/agents`)} className={`${TEXT_ACTION_SM} -ml-2`}>
              Open Agents
            </Link>
          </p>
        </div>
      </Drawer>
    </LightTile>
  );
}

function ownerBy({ email, whatsapp }: OwnerRow): string | undefined {
  if (email === undefined) return undefined;
  if (email) return whatsapp ? "By email and WhatsApp" : "By email";
  return whatsapp ? "By WhatsApp" : "Email is off on the card below";
}

/** One person and where theirs arrive. An address that gets nothing says why in place of its marks. */
function PersonRow({
  mark,
  name,
  email,
  whatsapp,
  problem = null,
}: {
  /** Their first letter; a phone's sign for a number. */
  mark: string | undefined;
  name: string;
  email: boolean | undefined;
  whatsapp: boolean | undefined;
  problem?: "Code to enter" | "WhatsApp disconnected" | null;
}) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span aria-hidden data-place="sunrise" className="grid size-8 shrink-0 place-items-center rounded-full bg-(--place-tint) text-meta font-semibold text-(--place)">
        {mark ?? <Phone className="size-4" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink">
        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        {problem ? <StatusPill tone={problem === "Code to enter" ? "warn" : "stop"}>{problem}</StatusPill> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-ink-muted empty:hidden">
        {email ? (
          <span title="Email">
            <Mail aria-hidden className="size-4.5" />
            <span className="sr-only">by email</span>
          </span>
        ) : null}
        {whatsapp ? (
          <span title="WhatsApp">
            <ServiceLogo service="whatsapp" className="size-4.5" />
            <span className="sr-only">by WhatsApp</span>
          </span>
        ) : null}
      </span>
    </li>
  );
}
