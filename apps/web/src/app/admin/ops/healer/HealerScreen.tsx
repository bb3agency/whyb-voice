"use client";

import Link from "next/link";
import { useState } from "react";
import {
  BellRing,
  CalendarCheck,
  Globe,
  Hourglass,
  LoaderCircle,
  Megaphone,
  WandSparkles,
  Wrench,
} from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { configHref } from "@/app/admin/ops/config/configSections";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { KeepRoom } from "@/components/arc/waiting";
import { StatusPill } from "@/components/console/statusPill";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowValue } from "@/components/console/rowValue";
import {
  MonoValue,
  NoticeBox,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
  Skeleton,
} from "@/components/ui";
import { Why } from "@/components/why";
import {
  useHealerOverview,
  useHealerResults,
  type HealerOverview,
} from "@/lib/api/opsHealer";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { ToolFold, Wrong } from "../ToolFold";
import { Checks, Results } from "./Results";
import { NeedsYou, useProblems } from "./Problems";
import { STATUS_PAGE, StatusDialog } from "./StatusNotice";

/**
 * The auto-healer, for the operator, as Pip's own repair work (D-776): the problems that need
 * a person now with the one button each takes, then a row each for what waits, what came of its work,
 * its scheduled checks, what each playbook may do, where alarms go and what the public reads. The kill
 * switches are console settings (`healer_enabled`, `healer_paused_playbooks`); this screen shows them
 * and links to where they are changed rather than being a second writer.
 */
export function HealerScreen() {
  const access = useAdminAccess("ops:manage", "read and steer the auto-healer");
  const ready = useMayRead(access);
  const overview = useHealerOverview(ready);
  const results = useHealerResults(ready);
  const problems = useProblems(ready);
  const [posting, setPosting] = useState(false);
  const { waiting, working } = problems;
  if (access.refused || !ready) {
    return (
      <PageStack>
        <Panel>
          {access.refused ? <Refused reason={access.reason} /> : <Skeleton rows={4} label="Loading the auto-healer" />}
        </Panel>
      </PageStack>
    );
  }
  const post = (
    <button type="button" className={SECONDARY_BUTTON_SM} aria-label="Post a notice" onClick={() => setPosting(true)}>
      <Megaphone aria-hidden className="h-4 w-4" />
      {/* Beside the page's name on a phone, where there is room for one word. */}
      <span>
        Post<span className="max-sm:hidden"> a notice</span>
      </span>
    </button>
  );
  const notices = problems.items.filter((item) => item.public);
  return (
    <PageStack>
      <CampaignTop list />
      <PageTop actions={post} />
      {/* First: nothing else on the page says that no repair is running. */}
      {overview.error != null ? (
        <Panel>
          <ReadFailure
            error={overview.error}
            what="Whether the auto-healer is on did not load."
            onRetry={() => void overview.refetch()}
          />
        </Panel>
      ) : overview.data && !overview.data.enabled ? (
        <Panel>
          <SwitchedOff />
        </Panel>
      ) : null}

      <KeepRoom name="healer.problems">
        <NeedsYou problems={problems} total={overview.error == null ? overview.data?.escalated_incidents : undefined} />
      </KeepRoom>

      {/* These follow a card with no tabs over them, so Open all goes under the rows. */}
      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className={EVEN_ROWS}>
          {waiting.length > 0 && (
            <FoldSection
              id="healer-waiting"
              title="Waiting for something else"
              tone="details"
              icon={Hourglass}
              value={formatCount(waiting.length)}
              hint="Each is checked again when what it waits for changes. Nothing is being tried meanwhile."
            >
              <div className={LIST_IN_ROW}>{problems.rows(waiting)}</div>
            </FoldSection>
          )}
          {working.length > 0 && (
            <FoldSection
              id="healer-working"
              title={`${ASSISTANT_NAME} is on these`}
              tone="settings"
              icon={LoaderCircle}
              value={formatCount(working.length)}
            >
              <div className={LIST_IN_ROW}>{problems.rows(working)}</div>
            </FoldSection>
          )}
          <Changed query={results} />
          <ScheduledChecks query={results} />
          {overview.data && <Playbooks data={overview.data} />}
          {overview.data && <AlarmsReachYou paging={overview.data.paging} />}
          <FoldSection
            id="healer-status-page"
            title="Public status page"
            tone="people"
            icon={Globe}
            value={
              !problems.incidents.data
                ? null
                : notices.length === 0
                  ? "No notice on it"
                  : `${formatCountOf(notices.length, "notice")} on it`
            }
            done={problems.incidents.data !== undefined && notices.length === 0}
          >
            <div className="space-y-3">
              {notices.length > 0 && (
                <ul className="space-y-1 text-body text-ink">
                  {notices.map((item) => (
                    <li key={item.id} className="[overflow-wrap:anywhere]">
                      “{item.public_title}”
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-body text-ink-muted">
                Post a notice to tell the public about something that is not in the list. Each problem&apos;s own menu
                shows it there, changes it or takes it off.
              </p>
              <a href={STATUS_PAGE} target="_blank" rel="noopener" className={SECONDARY_BUTTON_SM}>
                See the page
              </a>
            </div>
          </FoldSection>
        </FoldGroup>
      </div>
      {problems.dialog}
      {posting && <StatusDialog incident={null} onClose={() => setPosting(false)} />}
    </PageStack>
  );
}

/** A list of rows inside an open row: from edge to edge, as the row round it already has its room. */
const LIST_IN_ROW = "-mx-(--panel-x) -my-(--panel-y)";

type ResultsQuery = ReturnType<typeof useHealerResults>;
const readOf = (query: ResultsQuery) => (query.data ? "read" : query.error != null ? "failed" : "reading");

/** What came of its work. A change that came back is said on the folded row. */
function Changed({ query }: { query: ResultsQuery }) {
  const counts = query.data?.counts;
  return (
    <ToolFold
      id="healer-changed"
      title={`What ${ASSISTANT_NAME} changed`}
      tone="results"
      icon={WandSparkles}
      read={readOf(query)}
      value={
        counts && query.data ? (
          <RowValue chip={counts.came_back > 0 ? `${formatCount(counts.came_back)} came back` : null}>
            {counts.repaired === 0 ? "Nothing" : formatCount(counts.repaired)} in {formatCountOf(query.data.days, "day")}
          </RowValue>
        ) : null
      }
    >
      <Results query={query} />
    </ToolFold>
  );
}

function ScheduledChecks({ query }: { query: ResultsQuery }) {
  const data = query.data;
  // A failed read is already said on the row above, which comes from the same one.
  if (!data) return null;
  const failed = data.checks.filter((check) => check.state === "failed").length;
  const off = data.checks.filter((check) => check.state === "off").length;
  return (
    <FoldSection
      id="healer-checks"
      title="Scheduled checks"
      tone="settings"
      icon={CalendarCheck}
      value={
        <RowValue
          chip={failed > 0 ? `${formatCount(failed)} failed` : off > 0 ? `${formatCount(off)} off` : null}
          tone={failed > 0 ? "stop" : "warn"}
        >
          {data.checks.length === 0 ? "None ran" : formatCount(data.checks.length)}
        </RowValue>
      }
      done={data.checks.length > 0 && failed + off === 0}
    >
      <Checks data={data} />
    </FoldSection>
  );
}

type Paging = HealerOverview["paging"];

/** What keeps alarm pages off WhatsApp, in words, with the one setting that is missing. */
function whatsappMissing(paging: Paging): { says: string; label: string; href: string } {
  if (!paging.whatsapp_available) {
    switch (paging.whatsapp_reason) {
      case "cloud_api_access_token_missing":
        return {
          says: "WhatsApp's access token is not saved.",
          label: "Save the token",
          href: configHref("credentials", { credential: "whatsapp_cloud_access_token" }),
        };
      case "cloud_api_phone_number_id_missing":
        return {
          says: "The WhatsApp number we send from is not set.",
          label: "Set the number",
          href: configHref("notifications", { setting: "whatsapp_cloud_phone_number_id" }),
        };
      default:
        return {
          says: "WhatsApp is not set up yet.",
          label: "Set up WhatsApp",
          href: configHref("notifications", { setting: "whatsapp_provider" }),
        };
    }
  }
  if (!paging.whatsapp_enabled) {
    return {
      says: "WhatsApp sending is switched off.",
      label: "Switch it on",
      href: configHref("notifications", { setting: "whatsapp_enabled" }),
    };
  }
  return {
    says: paging.founder_number_set
      ? "Your WhatsApp number is set only on the server. Save it here too."
      : "Your WhatsApp number is not set.",
    label: "Set your number",
    href: configHref("healer", { setting: "healer_founder_whatsapp" }),
  };
}

function SwitchedOff() {
  return (
    <NoticeBox
      tone="stop"
      title="The auto-healer is switched off"
      action={
        <Link href={configHref("healer", { setting: "healer_enabled" })} className={SECONDARY_BUTTON_SM}>
          Switch it on
        </Link>
      }
      info="Only the agent settings check runs, because it also enforces the AI disclosure. Detection and notices carry on."
      infoLabel="a switched-off healer"
    >
      No repair, line hold or scheduled sweep runs on its own.
    </NoticeBox>
  );
}

const PAUSED_HREF = configHref("healer", { setting: "healer_paused_playbooks" });

/** Where an alarm goes when it cannot wait for somebody to open this page. */
function AlarmsReachYou({ paging }: { paging: Paging }) {
  const whatsappReady =
    paging.whatsapp_available &&
    paging.whatsapp_enabled &&
    paging.founder_number_set &&
    paging.founder_number_from_console;
  const missing = whatsappMissing(paging);
  const ways = [whatsappReady ? "WhatsApp" : null, paging.email_set ? "Email" : null].filter(Boolean);
  return (
    <FoldSection
      id="healer-alarms"
      title="Alarms reach you by"
      tone="compliance"
      icon={BellRing}
      value={
        <RowValue
          chip={ways.length === 0 ? "Nobody is told" : whatsappReady ? null : "Add WhatsApp"}
          tone={ways.length === 0 ? "stop" : "warn"}
        >
          {ways.length === 0 ? <Wrong>Nothing</Wrong> : ways.join(", ")}
        </RowValue>
      }
      done={whatsappReady && paging.email_set}
    >
      {whatsappReady ? (
        <div className="space-y-3">
          <p className="text-body text-ink">
            Alarm pages go to your WhatsApp{paging.email_set ? " and to the alert email" : ". No alert email is set"}.
          </p>
          <Link
            href={configHref(
              paging.email_set ? "healer" : "notifications",
              { setting: paging.email_set ? "healer_founder_whatsapp" : "alerts_email" },
            )}
            className={SECONDARY_BUTTON_SM}
          >
            {paging.email_set ? "Change your number" : "Set the email"}
          </Link>
        </div>
      ) : (
        <NoticeBox
          tone="warn"
          title={paging.email_set ? "Alarm pages reach you by email only" : "Alarm pages reach nobody"}
          action={
            <>
              <Link href={missing.href} className={SECONDARY_BUTTON_SM}>{missing.label}</Link>
              {!paging.email_set && (
                <Link href={configHref("notifications", { setting: "alerts_email" })} className={SECONDARY_BUTTON_SM}>
                  Set the email
                </Link>
              )}
            </>
          }
        >
          <p>
            {missing.says}
            {!paging.email_set && " No alert email is set either."}
          </p>
          {paging.whatsapp_reason && (
            <Why className="mt-1">
              <p>
                The server says <MonoValue>{paging.whatsapp_reason}</MonoValue>.
              </p>
            </Why>
          )}
        </NoticeBox>
      )}
    </FoldSection>
  );
}

/** What limits the repairs right now; draws nothing when nothing does. */
function RepairLimits({ data }: { data: HealerOverview }) {
  const titleOf = (key: string) => data.playbooks.find((p) => p.key === key)?.title ?? key;
  const forwarding = data.line_forwarding === "best_effort";
  if (!forwarding && data.unknown_paused.length === 0 && data.shadow.length === 0) return null;
  return (
    <div className="mb-4 flex flex-col gap-3">
      {forwarding && (
        <NoticeBox tone="warn" title="A held line is passed on by the agent itself">
          <p>
            Only our own Plivo numbers on Bolna forward to the backup phone. Others rely on the
            agent handing callers over, which a broken agent may not do.
          </p>
        </NoticeBox>
      )}
      {data.unknown_paused.length > 0 && (
        <NoticeBox
          tone="warn"
          title="Some paused playbooks do not exist"
          action={
            <Link href={PAUSED_HREF} className={SECONDARY_BUTTON_SM}>
              Open the list
            </Link>
          }
        >
          <p>The paused list names {data.unknown_paused.join(", ")}, which no playbook is called.</p>
        </NoticeBox>
      )}
      {data.shadow.length > 0 && (
        <NoticeBox
          tone="warn"
          title="Some repairs only record"
          action={
            <Link href={configHref("healer", { setting: "healer_shadow_playbooks" })} className={SECONDARY_BUTTON_SM}>
              Change
            </Link>
          }
        >
          <p>
            {data.shadow.map(titleOf).join(", ")}: they write what they would do and change nothing.
          </p>
        </NoticeBox>
      )}
    </div>
  );
}

function Playbooks({ data }: { data: HealerOverview }) {
  const automatic = data.playbooks.filter((p) => p.automatic);
  const on = automatic.filter((p) => !p.paused).length;
  const chip =
    data.unknown_paused.length > 0
      ? "Look"
      : data.shadow.length > 0
        ? `${formatCount(data.shadow.length)} only record`
        : data.line_forwarding === "best_effort"
          ? "Look"
          : null;
  return (
    <FoldSection
      id="healer-playbooks"
      title={`What ${ASSISTANT_NAME} may fix alone`}
      tone="agent"
      icon={Wrench}
      value={
        <RowValue chip={chip}>
          {!data.enabled ? <Wrong>Switched off</Wrong> : automatic.length === 0 ? "None" : `${formatCount(on)} of ${formatCount(automatic.length)} on`}
        </RowValue>
      }
      done={data.enabled && chip === null && on === automatic.length}
    >
      <RepairLimits data={data} />
      <ul className="divide-y divide-line">
        {data.playbooks.map((p) => (
          <li key={p.key} className="space-y-1 py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">
                {p.title} <MonoValue className="text-meta font-normal text-ink-muted">{p.key}</MonoValue>
              </p>
              <StatusPill className="shrink-0" tone={p.paused ? "warn" : "neutral"}>
                {!p.automatic ? "Tells you only" : p.paused ? "Switched off" : p.pausable ? "On" : "Always on"}
              </StatusPill>
            </div>
            <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-meta text-ink-muted sm:grid-cols-[8rem_minmax(0,1fr)]">
              <dt className="font-semibold text-ink">Does</dt>
              <dd>{p.action}</dd>
              <dt className="font-semibold text-ink">How it checks</dt>
              <dd>{p.verify}</dd>
              <dt className="font-semibold text-ink">Undo</dt>
              <dd>{p.undo}</dd>
              {p.automatic && (
                <>
                  <dt className="font-semibold text-ink">Limits</dt>
                  <dd>
                    {p.max_attempts} tr{p.max_attempts === 1 ? "y" : "ies"},{" "}
                    {Math.round(p.cooldown_s / 60)} min apart · a mistake could reach{" "}
                    {p.blast_radius === "tenant"
                      ? "one client"
                      : p.blast_radius === "platform"
                        ? "every client"
                        : "one agent"}
                    {p.job && <> · runs on a schedule</>}
                  </dd>
                </>
              )}
              {p.woken_by.length > 0 && (
                <>
                  <dt className="font-semibold text-ink">Starts when</dt>
                  <dd className="break-words">{p.woken_by.map((k) => k.title).join("; ")}</dd>
                </>
              )}
            </dl>
          </li>
        ))}
      </ul>
      <Link href={PAUSED_HREF} className={`${SECONDARY_BUTTON_SM} mt-3`}>
        Switch repairs on or off
      </Link>
    </FoldSection>
  );
}
