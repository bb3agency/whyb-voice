"use client";

import type { ReactNode } from "react";

import { PageStack } from "@/components/console/panel";
import { LinkRow, LinkRows } from "@/components/console/linkRows";
import { formatCount, formatCountOf } from "@/components/ui";
import { useAgreementsReadiness } from "@/lib/api/agreements";
import { useCallNotices } from "@/lib/api/agents";
import { useBillingAddress, useOwnsBillingAddress } from "@/lib/api/billingAddress";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useRightsDesk } from "@/lib/api/compliancePack";
import { DNC_LIST_LIMIT, useDncList } from "@/lib/api/dnc";
import { useKycRecord } from "@/lib/api/kyc";
import { useOrganizationLlmDefaults } from "@/lib/api/llmModels";
import { useMembers, usePendingInvitations } from "@/lib/api/members";
import { notesLanguageName, useNotesLanguage } from "@/lib/api/notesLanguage";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useTeamContacts } from "@/lib/api/teamAlerts";
import { useOutboundPledge } from "@/lib/api/verifyBusiness";
import { clientNavigation, type NavItem } from "@/lib/clientNav";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { placeOf } from "@/lib/places";

import { stepStatuses } from "../verify-business/Steps";
import { AppLanguageRow } from "./AppLanguage";
import { BillingAddressRow } from "./BillingAddress";
import { BookingMessagesRow, BookingsPageRow } from "./BookingsPage";
import { NotesLanguageRow } from "./NotesLanguage";
import { PipRow } from "./PipRow";

/** What a row says of its page now. Nothing at all while that is not read, or may not be. */
type Now = { value?: string; chip?: string; done?: boolean };

/** The rows, by the last word of their address, in the menu's own order under each heading. */
const PARTS: readonly { heading: string; fold?: ReactNode; rows: readonly string[] }[] = [
  { heading: "Business", fold: <><BookingsPageRow /><BookingMessagesRow /></>, rows: ["business", "your-words", "team", "alerts"] },
  { heading: "Calls", fold: <NotesLanguageRow />, rows: ["call-notices", "models", "do-not-call", "messaging-consent"] },
  { heading: "Papers", rows: ["agreements", "verify-business", "data-rights", "caller-notice", "breach-playbook"] },
  { heading: "Account", fold: <><AppLanguageRow /><PipRow /><BillingAddressRow /></>, rows: ["close-account"] },
];
export const SETTINGS_ROWS = PARTS.flatMap((part) => part.rows);

/**
 * EVERYTHING SET ONCE, AND THE PAPERS, as one page of rows (founder, 26 Dec 2026): each says what it holds
 * now and opens its own page. The figures are the pages' own reads, from the same cache. One that is on
 * its way, failed or is not this person's to see leaves its row without a figure, and the page it opens
 * says why. The billing address and the language of notes have no page of their own: their rows open
 * in place.
 */
export function SettingsScreen() {
  const { session, href } = useClientRealm();
  const now = useNow();
  const slug = session.orgSlug;
  const owner = useOwnsBillingAddress(session);
  const billing = useBillingAddress(session, owner).data;
  const notes = useNotesLanguage(session).data;
  const items = new Map(clientNavigation(slug).flatMap((group) => group.items).map((item): [string, NavItem] => [item.href.split("/").pop() ?? "", item]));

  useCopilotSurface({
    route: "/c/{slug}/settings",
    title: "Settings",
    realm: "client",
    fields: [],
    facts: [
      ...Object.entries(now).map(([key, { value, chip }]) => ({
        key: key.replaceAll("-", "_"),
        label: items.get(key)?.label ?? key,
        value: [value, chip].filter(Boolean).join(", ") || "not read yet",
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

  return (
    <PageStack>
      {PARTS.map(({ heading, fold, rows }) => (
        <LinkRows key={heading} heading={heading} fold={fold}>
          {rows.map((row) => {
            const item = items.get(row);
            return item ? (
              <LinkRow key={row} href={href(item.href)} icon={item.icon} place={placeOf(item.href)} title={item.label} {...now[row]} />
            ) : null;
          })}
        </LinkRows>
      ))}
    </PageStack>
  );
}

function useNow(): Record<string, Now> {
  const { session } = useClientRealm();
  const words = useOwnWords();
  const profile = useBusinessProfile(session).data?.setup.steps;
  const members = useMembers(session).data;
  const invited = usePendingInvitations(session).data;
  const contacts = useTeamContacts(session).data?.contacts.filter((contact) => contact.verified).length;
  const notices = useCallNotices(session).data;
  const model = useOrganizationLlmDefaults(session).data;
  const dnc = useDncList(session).data;
  const papers = useAgreementsReadiness(session).data;
  const kyc = useKycRecord(session).data;
  const pledge = useOutboundPledge(session).data;
  const desk = useRightsDesk(session).data;

  const answered = profile?.filter((step) => step.state === "done").length;
  const steps = kyc ? stepStatuses(kyc, pledge) : undefined;
  const stepsDone = steps?.filter((step) => step.state === "done").length;
  const both = notices && notices.ai_disclosure_enabled === notices.recording_notice_enabled;
  return {
    business: profile
      ? { value: `${formatCount(answered ?? 0)} of ${formatCount(profile.length)} answers given`, done: answered === profile.length }
      : {},
    "your-words": words.ready ? { value: `${words.People}, ${words.bookings}` } : {},
    team: members
      ? {
          value: `${formatCountOf(members.length, "person", "people")}${Array.isArray(invited) && invited.length > 0 ? `, ${formatCount(invited.length)} invited` : ""}`,
        }
      : {},
    alerts: contacts === undefined ? {} : { value: contacts === 0 ? "Only the owner hears" : `The owner and ${formatCount(contacts)} from your team` },
    "call-notices": notices
      ? {
          value: both
            ? notices.ai_disclosure_enabled ? "Both on" : "Both off"
            : `AI notice ${notices.ai_disclosure_enabled ? "on" : "off"}, recording notice ${notices.recording_notice_enabled ? "on" : "off"}`,
        }
      : {},
    models: model ? { value: model.effective_tier_label } : {},
    "do-not-call": Array.isArray(dnc) ? { value: dnc.length === 0 ? "No numbers" : dnc.length >= DNC_LIST_LIMIT ? `${formatCount(DNC_LIST_LIMIT)} numbers or more` : formatCountOf(dnc.length, "number") } : {},
    "messaging-consent": { value: "Who agreed to your WhatsApp messages" },
    agreements: papers
      ? papers.outstanding_documents > 0
        ? { chip: `${formatCount(papers.outstanding_documents)} to accept` }
        : { value: "All accepted", done: true }
      : {},
    "verify-business": steps
      ? stepsDone === steps.length
        ? { value: "Verified", done: true }
        : { value: `${formatCount(stepsDone ?? 0)} of ${formatCount(steps.length)} steps done`, chip: `${formatCount(steps.length - (stepsDone ?? 0))} left` }
      : {},
    "data-rights": desk
      ? desk.overdue > 0
        ? { chip: `${formatCount(desk.overdue)} overdue` }
        : { value: desk.open > 0 ? `${formatCount(desk.open)} open` : "None open" }
      : {},
    "caller-notice": { value: "For you to give your callers" },
    "breach-playbook": { value: "What to do, in order" },
    "close-account": { value: "Stop using it for good" },
  };
}
