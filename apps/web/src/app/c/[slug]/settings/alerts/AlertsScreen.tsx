"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Users } from "lucide-react";

import { AlertTable, EmailLimitRow, QuietHoursRow, Samples, useAlertSettings } from "./AlertTable";
import { DailySummary } from "./DailySummary";
import { DesktopAlerts, DesktopAlertsLink } from "./DesktopAlerts";
import { LINK } from "./deviceLink";
import { EmailBouncing } from "./EmailBouncing";
import { JobAlertsList } from "./JobAlertsList";
import { PhoneAlerts, PhoneAlertsLink } from "./PhoneAlerts";
import { TeamList } from "./TeamList";

import { useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, SentenceList, SentenceRow, ValueChip, useOpenRow } from "@/components/callSentence";
import { PageStack, Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { StatusPill } from "@/components/console/statusPill";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
  formatISTStamp,
} from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { ApiProblem } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { addMobileNumberPath } from "@/lib/authn/mobileNumber";
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import { useClientRealm } from "@/lib/api/session";
import { useTeamContacts } from "@/lib/api/teamAlerts";
import { useEmailHealth } from "@/lib/api/emailHealth";
import { useMyAlertOptIn, useRecordMyAlertOptIn } from "@/lib/api/whatsappAlerts";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AfterNotices, answered } from "../../_ui/afterNotices";
import { GrantControl, WithdrawControl } from "./consentControls";

/** The read's refusal while the signed-in person's login holds no mobile number
 *  (`compliance/whatsapp_optin_routes._phone_of`). */
const NEEDS_A_NUMBER = "alert_optin_needs_a_number";

function needsANumber(error: unknown): boolean {
  return error instanceof ApiProblem && error.code === NEEDS_A_NUMBER;
}

/**
 * WHO HEARS ABOUT HOT LEADS (D-967): one list. The owner is its first row (email to the
 * account email unless the table above has it off; WhatsApp once they agree here), the team
 * addresses are the rest (`TeamList`). Everyone on it hears about the same calls, once per person per channel per
 * call. What counts is set on each agent: an outcome that makes a lead hot, plus anything its
 * own rule adds.
 *
 * The owner's WhatsApp is a CONSENT, and three things about it are the server's, never this
 * screen's:
 *
 * 1. The notice text and its version (`whatsapp_optin.ALERT_NOTICE_TEXT`), shown and sent back
 *    as given, so a cached build agreeing to an old text is refused rather than recorded.
 * 2. Whether the channel can deliver at all (`delivery_available`): the grant is withheld with
 *    its reason while it cannot. Withdrawing never is.
 * 3. Whether alerts are on (`messageable`), computed from the read the worker runs.
 *
 * A read in flight is a skeleton and a failed one a refusal; neither is "alerts are off".
 *
 * NO `<h1>`: the app shell renders the page title from the nav list it also renders.
 */
export function AlertsScreen() {
  const { session, href } = useClientRealm();
  // "hot leads" only for a business that sells; otherwise its own words (G6).
  const words = leadWords(useAccountCapabilities());
  // What `words` is made of.
  const copy = useBusinessCopy(session);
  const roster = useAgents(session);
  const settings = useAlertSettings();
  const [whoOpen, setWhoOpen, whoRow] = useOpenRow("who-hears");
  const heading = `Who hears about ${words.hotLeads}`;
  const state = useMyAlertOptIn(session, !session.impersonateOrg);
  const record = useRecordMyAlertOptIn(session);
  const recordFeedback = useActionFeedback(record, { errorDisplay: "inline" });
  // One mutation drives both controls, and the refetch after it swaps Grant for Withdraw
  // inside the success hold: each control shows the feedback only for its own act, or the
  // new button reads "Stopped" right after the owner agreed.
  const feedbackFor = (act: "granted" | "withdrawn") =>
    record.variables?.status === act ? recordFeedback.status : "idle";
  /**
   * `org:manage`, which only the owner holds: agreeing to receive WhatsApp is the owner's own
   * consent, and choosing who else receives a caller's full number is the owner's decision.
   */
  const write = useWriteAccess(session, "org:manage", `change who hears about ${words.hotLeads}`);

  // The first row is the owner's. To anybody else it is not "You": they get none of these, and the
  // WhatsApp state read is their own login's, which says nothing about the owner's.
  const viewing = Boolean(session.impersonateOrg);
  const forOwner = !viewing && (write.allowed || write.unknown);

  // The email cell of the list above is what the worker reads; nothing is said of it until it loads.
  const emailCell = settings.read.data?.kinds.find((kind) => kind.key === "hot_lead")?.cells.email;
  const emailOff = emailCell === undefined ? undefined : emailCell === "off";

  const current = state.data;
  // Nothing is said while it is not known.
  const whatsAppWhy = !forOwner
    ? null
    : needsANumber(state.error)
      ? "it needs your mobile number"
      : current && !current.messageable
        ? "you have not agreed to it"
        : null;
  // The read `TeamList` makes, from the cache.
  const contacts = useTeamContacts(session);
  const health = useEmailHealth(session);
  const team = contacts.data?.contacts.filter((contact) => contact.verified).length;
  // On the list and getting nothing: their code was never entered, or their WhatsApp is gone.
  // Undefined while the list is not read, when the row claims neither; `TeamList` says it did not load.
  const unproven = contacts.data?.contacts.some((contact) => !contact.verified);
  const gone = contacts.data?.contacts.some(
    (contact) => contact.verified && contact.channel === "whatsapp" && !contact.whatsapp_account_id,
  );

  /*
   * NOTHING IS WRITABLE BY THE ASSISTANT HERE: the owner's WhatsApp is a consent recorded
   * against a person and a notice version, and team addresses are confirmed by a code typed
   * here. Pip adds or removes team emails through its own `team_alert_contact` action.
   */
  useCopilotSurface({
    route: "/c/{slug}/settings/alerts",
    title: heading,
    realm: "client",
    fields: [],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: current
          ? "the alert list below has loaded"
          : needsANumber(state.error)
            ? "WhatsApp alerts are off: this login has no mobile number; the owner adds it under Your account"
          : state.error != null
            ? "the settings failed to load — this is NOT evidence that alerts are off"
            : "still loading",
      },
      ...(current
        ? [
            {
              key: "messageable",
              label: "Are these alerts going to the owner's WhatsApp?",
              value: current.messageable ? "yes" : "no",
            },
            { key: "opt_in_status", label: "Recorded consent status", value: current.status },
            { key: "captured_at", label: "When it was recorded (IST)", value: formatISTStamp(current.captured_at, "never") },
            {
              key: "delivery_available",
              label: "Can we deliver WhatsApp at all right now?",
              value: current.delivery_available
                ? "yes"
                : `no — ${current.delivery_unavailable_reason ?? "no reason given"}`,
            },
          ]
        : []),
      {
        key: "may_change",
        label: "May this session change who hears?",
        value: write.allowed ? "yes" : `no — ${write.reason ?? "no reason given"}`,
      },
    ],
    apply: noFill,
  });

  return (
    <PageStack>
      <EmailBouncing canWrite={write.allowed} reason={write.reason} />

      {/* The business's own word for a hot lead is in the heading, the table and the devices, so
          none of them is drawn with a general one that changes a moment later. */}
      <AfterNotices ready={answered(health) && answered(copy) && answered(roster)} label="Loading your alerts">
        <RestrictionNote
          reason={write.reason ?? (viewing ? "Each person sets their own alerts in their own sign-in." : null)}
        />
        {viewing ? null : (
          <AlertTable
            settings={settings}
            whatsAppWaits={
              whatsAppWhy
                ? {
                    why: whatsAppWhy,
                    onSetUp: () => {
                      setWhoOpen(true);
                      whoRow.current?.scrollIntoView?.({ block: "start" });
                    },
                  }
                : null
            }
          />
        )}
        <SentenceList>
          {viewing ? null : <QuietHoursRow settings={settings} />}
          {viewing ? null : <EmailLimitRow settings={settings} />}
          <DailySummary />
          <SentenceRow
            ref={whoRow}
            id="who-hears"
            icon={Users}
            place="sunrise"
            end={
              gone ? (
                <StatusPill tone="stop" wrap>
                  WhatsApp disconnected
                </StatusPill>
              ) : unproven ? (
                <StatusPill tone="warn">Code to enter</StatusPill>
              ) : null
            }
          >
            Tell{" "}
            <ValueChip name="Who hears" verb={write.allowed ? "Change" : "Open"} open={whoOpen} onPress={() => setWhoOpen(!whoOpen)}>
              {team === undefined || team === 0
                ? `${team === undefined ? "" : "only "}${forOwner ? "you" : "the owner"}${team === undefined ? " and your team" : ""}`
                : `${forOwner ? "you" : "the owner"} and ${formatCount(team)} ${team === 1 ? "other" : "others"}`}
            </ValueChip>
            <OpenUnder open={whoOpen}>
              <div className="sm:max-w-xl">
                <Section
                  headingLevel={3}
                  title={heading}
                  description={`Each person once per ${words.hotLead}, within two minutes.`}
                  descriptionOnPhone
                  info={
                    <p>
                      {forOwner ? "You get" : "The owner gets"} the caller&apos;s name and a link. Your team
                      gets their full number too, so they can call back.
                    </p>
                  }
                >
                  <ul className="divide-y divide-line">
                    <li className="space-y-3 pb-4">
                      <div>
                        <p className="text-body font-semibold text-ink">{forOwner ? "You" : "The owner"}</p>
                        <p className="text-meta text-ink-muted">
                          Email to {forOwner ? "your" : "the"} account email{emailOff === undefined ? "" : emailOff ? " · Off in the list above" : " · On"}
                        </p>
                      </div>
                      {!forOwner ? null : needsANumber(state.error) ? (
                        // A state, not a fault: the read refuses while the owner's login has no mobile
                        // number. The number is added on Your account (D-976), so say "off" and give
                        // that one way forward.
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="flex items-center gap-2 text-body text-ink">
                            <ServiceLogo service="whatsapp" className="h-5 w-5" />
                            <span>WhatsApp</span> <StatusPill>Off · needs your mobile number</StatusPill>
                          </p>
                          <Link className={SECONDARY_BUTTON_SM} href={href(addMobileNumberPath(session.orgSlug))}>
                            Add your mobile number
                          </Link>
                        </div>
                      ) : state.error != null ? (
                        <ProblemNotice error={state.error} what="Your WhatsApp alerts did not load." onRetry={() => state.refetch()} />
                      ) : !current ? (
                        <Skeleton rows={1} label="Checking your WhatsApp alerts" />
                      ) : (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-2 text-body text-ink">
                              <ServiceLogo service="whatsapp" className="h-5 w-5" />
                              <span>WhatsApp</span>{" "}
                              <StatusPill wrap tone={current.messageable ? "ok" : "neutral"}>
                                {current.messageable
                                  ? current.captured_at
                                    ? `On since ${formatIST(current.captured_at)}`
                                    : "On"
                                  : "Off"}
                              </StatusPill>
                            </p>
                          </div>
                          {!current.delivery_available && !current.messageable ? (
                            <NoticeBox tone="warn" title="WhatsApp is not ready yet">
                              <p>Our side, not yours. Email still works.</p>
                            </NoticeBox>
                          ) : null}
                          {current.messageable ? (
                            <WithdrawControl
                              allowed={write.allowed}
                              status={feedbackFor("withdrawn")}
                              onWithdraw={() =>
                                record.mutate({
                                  status: "withdrawn",
                                  noticeVersion: current.current_notice_version,
                                })
                              }
                            />
                          ) : (
                            // The agreement is the server's own sentence and a button that means it,
                            // never a switch that records consent without the notice on screen.
                            <GrantControl
                              notice={current.current_notice_text}
                              allowed={write.allowed && current.delivery_available}
                              reason={current.delivery_available ? null : "Opens once WhatsApp is ready."}
                              status={feedbackFor("granted")}
                              onGrant={() =>
                                record.mutate({
                                  status: "granted",
                                  noticeVersion: current.current_notice_version,
                                })
                              }
                            />
                          )}
                          {record.error != null && <ProblemNotice error={record.error} />}
                        </div>
                      )}
                    </li>
                    <TeamList canWrite={write.allowed} reason={write.reason} />
                  </ul>
                  <p className="mt-4 flex flex-wrap items-center gap-x-5 border-t border-line pt-2 text-meta text-ink-muted">
                    <span>Each agent sets what counts.</span>
                    <Link href={href(`/c/${session.orgSlug}/agents`)} className={`${TEXT_ACTION_SM} -ml-2`}>
                      Open Agents
                    </Link>
                  </p>
                </Section>
              </div>
            </OpenUnder>
          </SentenceRow>
          <JobAlertsList />
        </SentenceList>
        {viewing ? null : <MoreAlerts whatsapp={settings.read.data !== undefined && settings.read.data.governs_account} />}
      </AfterNotices>
    </PageStack>
  );
}

type More = "sample" | "on-your-phone" | "on-this-computer";

/** Under the cards: a sample, and this phone or computer. Each opens its own part, one at a time; a link
 *  that names a device (`#on-your-phone`) opens it too. */
function MoreAlerts({ whatsapp }: { whatsapp: boolean }) {
  const [open, setOpen] = useState<More | null>(null);
  const part = useRef<HTMLDivElement>(null);
  const press = (which: More) => () => setOpen(open === which ? null : which);
  useEffect(() => {
    const named = () => {
      const id = window.location.hash.slice(1);
      if (id === "on-your-phone" || id === "on-this-computer") setOpen(id);
    };
    named();
    window.addEventListener("hashchange", named);
    return () => window.removeEventListener("hashchange", named);
  }, []);
  useEffect(() => {
    if (open && window.location.hash.slice(1) === open) part.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  return (
    <div className="space-y-3">
      <div className="-mx-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" className={LINK} aria-expanded={open === "sample"} onClick={press("sample")}>
          Send me a sample
        </button>
        <PhoneAlertsLink open={open === "on-your-phone"} onPress={press("on-your-phone")} />
        <DesktopAlertsLink open={open === "on-this-computer"} onPress={press("on-this-computer")} />
      </div>
      {open ? (
        <div ref={part} id={open === "sample" ? undefined : open} className="scroll-mt-24">
          <Panel>
            {open === "sample" ? <Samples whatsapp={whatsapp} /> : open === "on-your-phone" ? <PhoneAlerts /> : <DesktopAlerts />}
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
