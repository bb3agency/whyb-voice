"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, CircleCheck, Mail, MessageCircle, Mic } from "lucide-react";

import { LightBand } from "@/components/console/lightCards";
import { PageStack } from "@/components/console/panel";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { StatusPill } from "@/components/console/statusPill";
import { formatCount, formatCountOf } from "@/components/ui";
import { useAgreementsReadiness } from "@/lib/api/agreements";
import { useCallNotices } from "@/lib/api/agents";
import { useBillingAddress, useOwnsBillingAddress } from "@/lib/api/billingAddress";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useRightsDesk } from "@/lib/api/compliancePack";
import { DNC_LIST_LIMIT, useDncList } from "@/lib/api/dnc";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useKycRecord } from "@/lib/api/kyc";
import { useMembers, usePendingInvitations, type Member } from "@/lib/api/members";
import { notesLanguageName, useNotesLanguage } from "@/lib/api/notesLanguage";
import { useOwnWords, useOwnWordsRead } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useTeamContacts } from "@/lib/api/teamAlerts";
import { useOutboundPledge } from "@/lib/api/verifyBusiness";
import { agentInitial } from "@/lib/agentColour";
import { clientNavigation, type NavItem } from "@/lib/clientNav";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AppLanguageCard } from "./AppLanguage";
import { BillingAddressCard } from "./BillingAddress";
import { BookingsPageCard } from "./BookingsPage";
import { CardFigure, CardFoot, CardGroup, CardWaits, PageCard, PaperCard } from "./cards";
import { verificationState, useNeeds } from "./needs";
import { NeedsYou } from "./NeedsYou";
import { NotesLanguageCard } from "./NotesLanguage";
import { PipCard } from "./PipCard";
import { Signboard } from "./Signboard";

/** The pages Settings opens, by the last word of their address. */
export const SETTINGS_PAGES = [
  "business",
  "team",
  "alerts",
  "your-words",
  "call-notices",
  "do-not-call",
  "messaging-consent",
  "agreements",
  "verify-business",
  "data-rights",
  "caller-notice",
  "breach-playbook",
  "close-account",
] as const;
type SettingsPage = (typeof SETTINGS_PAGES)[number];

/** On a phone two small cards share a line; a card that needs the width takes both places. */
const WIDE = "col-span-2 @3xl:col-span-1";
/** Equal columns for as many cards as this account has. */
const AS_MANY_AS_THERE_ARE = "grid-cols-2 @3xl:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]";

/**
 * EVERYTHING SET ONCE, AND THE PAPERS, on one page of pictured cards (founder, 1 Jan 2027). The business
 * as its own sign and what waits on this person stand first, over a band of light. Under them a card
 * for each page, saying what it holds now from that page's own read, and the few settings that are
 * changed here in their own cards.
 */
export function SettingsScreen() {
  const { session, href } = useClientRealm();
  const needs = useNeeds();
  const papers = useAgreementsReadiness(session).data;
  const kyc = useKycRecord(session).data;
  const pledge = useOutboundPledge(session).data;
  const desk = useRightsDesk(session).data;
  const items = new Map(clientNavigation(session.orgSlug).flatMap((group) => group.items).map((item): [string, NavItem] => [item.href.split("/").pop() ?? "", item]));
  /** Its address, its icon and its name, from the menu's own list. */
  const page = (key: SettingsPage) => {
    const item = items.get(key)!;
    return { href: href(item.href), icon: item.icon, title: item.label };
  };
  const verification = kyc && pledge ? verificationState(kyc, pledge) : null;
  useSettingsFacts(needs, items);
  const close = page("close-account");
  const CloseIcon = close.icon;

  return (
    <PageStack>
      <LightBand light="green" className="md:grid-cols-[1fr_1.12fr]">
        <Signboard />
        {/* On a phone what waits is read before the sign; when nothing does, after it. */}
        <NeedsYou all={needs} className={needs.needs.length > 0 || needs.state === "unknown" ? "max-md:order-first" : ""} />
      </LightBand>

      <div className="@container space-y-7 pt-2">
        <CardGroup heading="Your business" className={AS_MANY_AS_THERE_ARE}>
          <PageCard {...page("team")} place="sea">
            <TeamNow />
          </PageCard>
          <PageCard {...page("alerts")} place="festival">
            <AlertsNow />
          </PageCard>
          <PageCard {...page("your-words")} place="rose" className={WIDE}>
            <WordsNow />
          </PageCard>
          <BookingsPageCard className={WIDE} />
        </CardGroup>

        <CardGroup heading="On every call" className="grid-cols-2 @5xl:grid-cols-[1fr_1fr_1fr_1.45fr]">
          <PageCard {...page("call-notices")} place="evening" className="col-span-2 @3xl:col-span-1">
            <NoticesNow />
          </PageCard>
          <PageCard {...page("do-not-call")} place="sunrise">
            <DoNotCallNow />
          </PageCard>
          <PageCard {...page("messaging-consent")} place="sea">
            <span className="mt-3 block text-body text-ink">Who agreed to your WhatsApp messages</span>
            <CardFoot>
              <ServiceLogo service="whatsapp" className="size-5.5" />
            </CardFoot>
          </PageCard>
          <NotesLanguageCard className={WIDE} />
        </CardGroup>

        <CardGroup heading="This account" className="@2xl:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
          <AppLanguageCard />
          <PipCard />
          <BillingAddressCard />
        </CardGroup>

        <section aria-label="Papers">
          <h2 className="mb-3 text-heading text-ink">Papers</h2>
          <div className="grid grid-cols-2 gap-3.5 @2xl:grid-cols-3 @5xl:grid-cols-5">
            <PaperCard
              {...page("agreements")}
              about="Our terms with you"
              state={
                papers ? (
                  papers.outstanding_documents > 0 ? <StatusPill tone="warn">{`${formatCount(papers.outstanding_documents)} to accept`}</StatusPill> : <Done>All accepted</Done>
                ) : null
              }
            />
            <PaperCard
              {...page("verify-business")}
              about="So your agents can call people"
              state={verification ? verification.tone === "done" ? <Done>{verification.says}</Done> : <StatusPill tone={verification.tone}>{verification.says}</StatusPill> : null}
            />
            <PaperCard
              {...page("data-rights")}
              about="When someone asks for their data"
              state={
                desk ? (
                  desk.overdue > 0 ? (
                    <StatusPill tone="stop">{`${formatCount(desk.overdue)} overdue`}</StatusPill>
                  ) : (
                    <StatusPill>{desk.open > 0 ? `${formatCount(desk.open)} open` : "None open"}</StatusPill>
                  )
                ) : null
              }
            />
            <PaperCard {...page("caller-notice")} about="For you to give your callers" />
            <PaperCard {...page("breach-playbook")} about="What to do, in order" className="@max-2xl:col-span-2" />
          </div>
          <Link
            href={close.href}
            className="mt-5 inline-flex min-h-11 items-center gap-2.5 rounded-sm text-body text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand max-sm:flex"
          >
            <CloseIcon aria-hidden className="size-4.5 shrink-0" />
            <span className="min-w-0">
              <span className="font-semibold text-ink max-sm:block">{close.title}</span> <span className="text-meta">Stop using it for good</span>
            </span>
            <ChevronRight aria-hidden className="size-4.5 shrink-0 max-sm:ml-auto" />
          </Link>
        </section>
      </div>
    </PageStack>
  );
}

function Done({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-meta font-semibold text-brand-strong dark:text-brand-bright">
      <CircleCheck aria-hidden className="size-4 shrink-0" />
      {children}
    </span>
  );
}

/** A round mark on a card's own tint: a person's first letter, or the way an alert goes out. */
function Mark({ className = "", children }: { className?: string; children: ReactNode }) {
  return <span className={`grid size-8.5 shrink-0 place-items-center rounded-full bg-surface text-meta font-semibold text-(--place) ${className}`}>{children}</span>;
}

/** The most people drawn on a card's one line; the rest are a number. */
const DRAWN = { narrow: 3, wide: 5 };

function TeamMarks({ members }: { members: readonly Member[] }) {
  const line = (most: number, when: string) => {
    const shown = members.length > most ? most - 1 : members.length;
    return (
      <span aria-hidden className={`flex gap-1.25 ${when}`}>
        {members.slice(0, shown).map((member) => (
          <Mark key={member.id}>{agentInitial(member.name)}</Mark>
        ))}
        {members.length > shown ? <Mark className="tabular-nums">+{members.length - shown}</Mark> : null}
      </span>
    );
  };
  return (
    <>
      {line(DRAWN.narrow, "@3xl:hidden")}
      {line(DRAWN.wide, "hidden @3xl:flex")}
    </>
  );
}

function TeamNow() {
  const { session } = useClientRealm();
  const members = useMembers(session);
  const invited = usePendingInvitations(session).data;
  if (!members.data) return <CardWaits read={members} />;
  return (
    <>
      <CardFigure under={invited && invited.length > 0 ? `${formatCount(invited.length)} invited` : null}>{formatCountOf(members.data.length, "person", "people")}</CardFigure>
      <CardFoot>
        <TeamMarks members={members.data} />
      </CardFoot>
    </>
  );
}

/** Who hears about the most interested callers: the owner, and the confirmed addresses that get alerts. */
function useWhoHears() {
  const { session } = useClientRealm();
  const me = useMe(session).data;
  const owners = useMembers(session).data?.filter((member) => member.role === "owner");
  const read = useTeamContacts(session);
  const team = read.data?.contacts.filter((contact) => contact.verified && !(contact.channel === "whatsapp" && !contact.whatsapp_account_id));
  // With two owners the alerts are the account's, and not known to be this one's.
  const you = me !== undefined && !me.impersonating && owners?.length === 1 && owners[0]!.id === me.user_id;
  return { read, team, you };
}

function AlertsNow() {
  const { read, team, you } = useWhoHears();
  if (!team) return <CardWaits read={read} />;
  // Addresses are counted and not people: one person may hear by email and on WhatsApp.
  const emails = team.filter((contact) => contact.channel === "email").length;
  const where = [
    ...(emails > 0 ? [formatCountOf(emails, "email address", "email addresses")] : []),
    ...(team.length > emails ? [formatCountOf(team.length - emails, "WhatsApp number")] : []),
  ].join(", ");
  return (
    <>
      <CardFigure under={where || null}>
        {team.length === 0 ? (you ? "Only you hear" : "Only the owner hears") : you ? "You and your team" : "The owner and your team"}
      </CardFigure>
      <CardFoot>
        <span aria-hidden className="flex gap-1.25">
          <Mark className={you ? "" : "w-auto! px-2.5"}>{you ? "You" : "Owner"}</Mark>
          {team.some((contact) => contact.channel === "email") ? (
            <Mark>
              <Mail className="size-4" />
            </Mark>
          ) : null}
          {team.some((contact) => contact.channel === "whatsapp") ? (
            <Mark>
              <ServiceLogo service="whatsapp" className="size-4.5" />
            </Mark>
          ) : null}
        </span>
      </CardFoot>
    </>
  );
}

function WordsNow() {
  const { session } = useClientRealm();
  const read = useOwnWordsRead(session);
  const words = useOwnWords();
  const mayName = useWriteAccess(session, "org:manage", "change your words").allowed;
  if (!read.data) return <CardWaits read={read} />;
  const books = words.takesBookings !== false;
  if (!words.known && read.data.owner_set.length === 0) {
    return (
      <>
        <CardFigure>{books ? `${words.People}, ${words.bookings}` : words.People}</CardFigure>
        {mayName ? (
          <CardFoot>
            <span className="text-meta text-ink-muted">What should we call them?</span>
          </CardFoot>
        ) : null}
      </>
    );
  }
  return (
    <>
      <CardFigure>{words.People}</CardFigure>
      <CardFoot>
        <span className="flex flex-wrap gap-2">
          {[words.aPerson, ...(books ? [words.bookings] : [])].map((word) => (
            <span key={word} className="max-w-full rounded-full bg-surface px-3 py-1 text-body text-ink [overflow-wrap:anywhere]">
              {word}
            </span>
          ))}
        </span>
      </CardFoot>
    </>
  );
}

function NoticesNow() {
  const { session } = useClientRealm();
  const read = useCallNotices(session);
  if (!read.data) return <CardWaits read={read} />;
  return (
    <span className="mt-3.5 grid gap-2.5 text-body text-ink">
      {[
        { icon: MessageCircle, name: "AI notice", on: read.data.ai_disclosure_enabled },
        { icon: Mic, name: "Recording notice", on: read.data.recording_notice_enabled },
      ].map(({ icon: Icon, name, on }) => (
        <span key={name} className="flex items-center gap-2">
          <Icon aria-hidden className="size-4.25 shrink-0 text-(--place)" />
          <span className="min-w-0 flex-1">{name}</span>
          <span className="font-semibold">{on ? "On" : "Off"}</span>
        </span>
      ))}
    </span>
  );
}

/** A list as long as the read can be may go on past it. */
function dncWords(count: number): string {
  if (count === 0) return "No numbers";
  return count >= DNC_LIST_LIMIT ? `${formatCount(DNC_LIST_LIMIT)} numbers or more` : formatCountOf(count, "number");
}

function DoNotCallNow() {
  const { session } = useClientRealm();
  const read = useDncList(session);
  if (!read.data) return <CardWaits read={read} />;
  return (
    <>
      <CardFigure>{dncWords(read.data.length)}</CardFigure>
      <CardFoot>
        <span className="text-meta text-ink-muted">Your agents never call these</span>
      </CardFoot>
    </>
  );
}

/** What the page says, for Pip. */
function useSettingsFacts(needs: ReturnType<typeof useNeeds>, items: ReadonlyMap<string, NavItem>) {
  const { session } = useClientRealm();
  const words = useOwnWords();
  const steps = useBusinessProfile(session).data?.setup.steps;
  const members = useMembers(session).data;
  const invited = usePendingInvitations(session).data;
  const { team } = useWhoHears();
  const notices = useCallNotices(session).data;
  const dnc = useDncList(session).data;
  const papers = useAgreementsReadiness(session).data;
  const kyc = useKycRecord(session).data;
  const pledge = useOutboundPledge(session).data;
  const desk = useRightsDesk(session).data;
  const owner = useOwnsBillingAddress(session);
  const billing = useBillingAddress(session, owner).data;
  const notes = useNotesLanguage(session).data;
  const onOff = (on: boolean) => (on ? "on" : "off");

  const now: Partial<Record<SettingsPage, string | undefined>> = {
    business: steps && `${steps.filter((step) => step.state === "done").length} of ${steps.length} answers given`,
    team: members && `${formatCountOf(members.length, "person", "people")}${invited && invited.length > 0 ? `, ${invited.length} invited` : ""}`,
    alerts: team && (team.length === 0 ? "only the owner hears" : `the owner and ${team.length} from the team`),
    "your-words": words.ready ? `${words.People}, ${words.bookings}` : undefined,
    "call-notices": notices && `AI notice ${onOff(notices.ai_disclosure_enabled)}, recording notice ${onOff(notices.recording_notice_enabled)}`,
    "do-not-call": dnc && dncWords(dnc.length),
    agreements: papers && (papers.outstanding_documents > 0 ? `${papers.outstanding_documents} to accept` : "all accepted"),
    "verify-business": kyc && pledge && verificationState(kyc, pledge).says,
    "data-rights": desk && (desk.overdue > 0 ? `${desk.overdue} overdue` : `${desk.open} open`),
  };
  useCopilotSurface({
    route: "/c/{slug}/settings",
    title: "Settings",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "needs_you",
        label: "What waits on this person, as the top of the page lists it",
        value:
          needs.state === "waiting"
            ? "still being checked"
            : [...needs.needs.map((need) => need.title), ...(needs.failed.length > 0 ? [`could not check: ${needs.failed.join(", ")}`] : [])].join("; ") || "nothing",
      },
      ...Object.entries(now).map(([key, value]) => ({
        key: key.replaceAll("-", "_"),
        label: items.get(key)?.label ?? key,
        value: value ?? "not read yet",
      })),
      {
        key: "notes_language",
        label: "Language of notes: summaries and details from calls",
        value: notes ? notesLanguageName(notes) : "not read yet",
      },
      {
        key: "billing_address",
        label: "Billing address (the address itself is not sent)",
        value: !owner
          ? "only an owner sees and changes it here"
          : !billing
            ? "not read yet"
            : billing.pending
              ? "a new one waits for the code emailed to it"
              : billing.address === null
                ? "none"
                : "set",
      },
    ],
    apply: noFill,
  });
}
