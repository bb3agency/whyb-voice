"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { LightBand } from "@/components/console/lightCards";
import { PageStack } from "@/components/console/panel";
import { RestrictionNote, formatISTStamp } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useEmailHealth } from "@/lib/api/emailHealth";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords, useOwnWordsRead } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useMyAlertOptIn, useRecordMyAlertOptIn } from "@/lib/api/whatsappAlerts";
import { addMobileNumberPath } from "@/lib/authn/mobileNumber";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { leadWords } from "@/lib/ownWords";

import { AfterNotices, answered } from "../../_ui/afterNotices";
import { AlertCards } from "./AlertCards";
import { DailySummary } from "./DailySummary";
import { EmailBouncing } from "./EmailBouncing";
import { JobAlertsList } from "./JobAlertsList";
import { QuietHours } from "./QuietHours";
import { useAlertSettings } from "./useAlertSettings";
import type { WhatsAppState } from "./WhatsAppPart";
import { WhoHears } from "./WhoHears";

/** The read's refusal while the signed-in person's login holds no mobile number
 *  (`compliance/whatsapp_optin_routes._phone_of`). */
const NEEDS_A_NUMBER = "alert_optin_needs_a_number";

function needsANumber(error: unknown): boolean {
  return error instanceof ApiProblem && error.code === NEEDS_A_NUMBER;
}

/**
 * ALERTS: who hears, when it is quiet and the daily summary on the light; then a card for each place
 * an alert arrives (`AlertCards`); then the answers a campaign or line tells the team about.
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
  // "hot leads" only for a business that calls its people leads; otherwise its own words (G6).
  const words = leadWords(useOwnWords());
  const named = useOwnWordsRead(session);
  const settings = useAlertSettings();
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

  const current = state.data;
  const whatsapp: WhatsAppState = !forOwner
    ? { kind: "not-yours" }
    : needsANumber(state.error)
      ? { kind: "needs-number", href: href(addMobileNumberPath(session.orgSlug)) }
      : !current
        ? state.error != null
          ? { kind: "failed", error: state.error, onRetry: () => void state.refetch() }
          : { kind: "loading" }
        : {
            kind: current.messageable ? "on" : "off",
            optIn: current,
            allowed: write.allowed,
            error: record.error,
            granting: feedbackFor("granted"),
            withdrawing: feedbackFor("withdrawn"),
            onGrant: () => record.mutate({ status: "granted", noticeVersion: current.current_notice_version }),
            onWithdraw: () => record.mutate({ status: "withdrawn", noticeVersion: current.current_notice_version }),
          };
  // What the worker reads for the first owner; nothing is said of it until it loads.
  const cells = settings.read.data?.kinds.find((kind) => kind.key === "hot_lead")?.cells;
  const health = useEmailHealth(session);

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
      <AfterNotices ready={answered(health) && answered(named)} label="Loading your alerts">
        <RestrictionNote
          reason={write.reason ?? (viewing ? "Each person sets their own alerts in their own sign-in." : null)}
        />
        <LightBand light="sea" className="md:grid-cols-2 lg:grid-cols-[11fr_10fr_10fr]">
          <div className="grid min-w-0 md:max-lg:col-span-2">
            <WhoHears
              title={heading}
              each={`Each person once per ${words.hotLead}, within two minutes.`}
              owner={{
                you: forOwner,
                email: cells && cells.email !== "off",
                whatsapp: forOwner && current ? current.messageable && cells?.whatsapp === "on" : undefined,
              }}
              canWrite={write.allowed}
              reason={write.reason}
            />
          </div>
          {viewing ? null : <QuietHours settings={settings} />}
          <DailySummary />
        </LightBand>
        {viewing ? null : <AlertCards settings={settings} whatsapp={whatsapp} />}
        <JobAlertsList />
      </AfterNotices>
    </PageStack>
  );
}
