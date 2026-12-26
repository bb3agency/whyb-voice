"use client";

import Link from "next/link";
import { ListTodo } from "lucide-react";

import {
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  type NoticeTone,
} from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { Section } from "@/components/console/section";
import { useTenant } from "@/lib/api/admin";
import { useTenantReadiness, type ReadinessActor, type ReadinessRow } from "@/lib/api/adminAccount";
import { useRowSurface } from "@/app/c/[slug]/agents/rowSurface";
import { noFill } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";

import { StatusPill } from "@/components/admin/kit";

import { ClientRow, RowParts } from "../clientRows";
import { ROW } from "../tenantSections";

/** Where a readiness rule is cleared in this console, and what the link says. */
type RuleScreen = { href: (tenantId: string) => string; cta: string };

/**
 * Where a readiness rule is cleared in this console.
 *
 * A `Record<string, …>` read through a miss-tolerant lookup rather than a map over a
 * union: the rule vocabulary grows whenever a gate does, and a console that only knew some
 * names would drop the rows it did not recognise — hiding a live blocker. A rule with no
 * entry renders its reason and next step with no link.
 *
 * `tests/admin_account_management_test.py` reads this file to check every key is a rule the
 * gates really emit.
 */
const RULE_SCREENS: Record<string, RuleScreen> = {
  kyc_missing: { href: (id) => `/admin/tenants/${id}/kyc`, cta: "Record verification" },
  kyc_not_verified: { href: (id) => `/admin/tenants/${id}/kyc`, cta: "Record verification" },
  // DELIBERATELY ABSENT: `national_dnd_scrub_missing`. The check needs a registered
  // telemarketer, which WHYB Voice is not (D-692), so no operator can honestly record one; the
  // row is filed as `outside`, not ours.
  // The cap is raised by `SpendCapPanel`, a row of the Money tab.
  spend_cap: { href: (id) => `/admin/tenants/${id}/spend#${ROW.limit}`, cta: "Open the spending limit" },
  no_credits: { href: (id) => `/admin/tenants/${id}/credits`, cta: "Open credits" },
  account_closed: { href: (id) => `/admin/tenants/${id}/closure`, cta: "Open closure" },
  account_suspended: { href: (id) => `/admin/tenants/${id}/lifecycle`, cta: "Open account state" },
  // The fee is recorded or waived by `PlatformFeePanel`, a row of the Money tab.
  platform_fee_overdue: {
    href: (id) => `/admin/tenants/${id}/commercials#${ROW.fee}`,
    cta: "Open the platform fee",
  },
  // D-692's outbound conditions beside KYC: DigiLocker when an admin required it, and the
  // pledge, both in the Identity row. The DLT entity chain is no longer a rule.
  kyc_digilocker_required: { href: (id) => `/admin/tenants/${id}/kyc`, cta: "Open verification" },
  outbound_pledge_missing: { href: (id) => `/admin/tenants/${id}/kyc`, cta: "Open verification" },
  outbound_pledge_outdated: { href: (id) => `/admin/tenants/${id}/kyc`, cta: "Open verification" },
  big_red_switch: { href: () => "/admin/ops", cta: "Open the ops switchboard" },
  // DELIBERATELY ABSENT: `agreements_not_accepted`. Accepting is the account owner's own
  // act and there is no admin path to it — `VIEW_AS_WITHHELD_ACTS` withholds it from a
  // view-as session for the same reason. A button here would be a door around that.
  //
  // DELIBERATELY ABSENT too: the `a2p_*` calling-number rules (D-941). The declaration is
  // the business's own statement about its numbers, the server refuses it from a view-as
  // session, and no admin screen records it; the row's next step says what to ask for.
};

const ACTOR_COPY = {
  whyb: {
    heading: "Ours to clear",
    tone: "warn",
    blurb: "Waiting on us. Nothing the client does moves these.",
  },
  client: {
    heading: "Theirs to clear",
    tone: "neutral",
    blurb: "The client's own to do. We can explain them, not do them.",
  },
  outside: {
    heading: "Not available yet",
    tone: "neutral",
    blurb:
      "Nobody can clear these yet. The national do-not-call check needs a registered telemarketer, which we are not.",
  },
} as const satisfies Record<ReadinessActor, { heading: string; tone: NoticeTone; blurb: string }>;

/**
 * Everything standing between this client and outbound calling, grouped by whose move it
 * is — the one decision an operator makes here: act, or chase the client.
 *
 * Read-only by design. Each row LINKS to the screen that clears it, because every gate is
 * an audited write with its own permission and confirmation; a shortcut here would be a
 * second door to a compliance decision. The first row that is ours carries the screen's
 * one primary action: it is the next thing to do.
 *
 * Not a `Checklist`: the server returns only the BLOCKERS, never the cleared gates, so a
 * "0 of 3 done" bar would describe a list the server never sent.
 */
/** What stands between this client and its calls, as a row: whose move each step is. */
export function ReadinessRow({ tenantId }: { tenantId: string }) {
  const readiness = useTenantReadiness(tenantId);
  const data = readiness.data;
  const count = (actor: ReadinessActor) => data?.rows.filter((row) => row.actor === actor).length ?? 0;
  const ours = count("whyb");
  const theirs = count("client");
  const nobody = (data?.rows.length ?? 0) - ours - theirs;
  return (
    <ClientRow
      id={ROW.readiness}
      title="Before their first call"
      tone="task"
      icon={ListTodo}
      failed={readiness.isError && !data}
      value={
        data === undefined
          ? null
          : data.may_operate
            ? "Nothing is in the way"
            : [ours > 0 && `${ours} for us`, theirs > 0 && `${theirs} for them`, nobody > 0 && `${nobody} not available yet`]
                .filter(Boolean)
                .join(", ") || "Blocked, but no reason was listed"
      }
      chip={ours > 0 ? `Ours: ${ours}` : undefined}
      chipTone="warn"
      done={data?.may_operate === true}
      hint="What is holding up their outgoing calls, and whose move each is."
      info={
        <>
          <p>
            This is the same list the client sees on their own readiness screen, with
            the same sentences, so a support call is two people quoting one line.
          </p>
          <p>
            A campaign&apos;s own blockers (its template, its number, its contact list)
            belong to that campaign and are not here.
          </p>
        </>
      }
    >
      <ReadinessScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function ReadinessScreen({ tenantId }: { tenantId: string }) {
  const tenantQuery = useTenant(tenantId);
  const readiness = useTenantReadiness(tenantId);

  const rows = readiness.data?.rows ?? [];
  const ours = rows.filter((row) => row.actor === "whyb");
  const theirs = rows.filter((row) => row.actor === "client");
  // Everybody else, so a row whose owner this build does not know is still listed.
  const outside = rows.filter((row) => row.actor !== "whyb" && row.actor !== "client");
  const groups: [ReadinessActor, ReadinessRow[]][] = [
    ["whyb", ours],
    ["client", theirs],
    ["outside", outside],
  ];
  const firstOurs = ours.find((row) => lookup(RULE_SCREENS, row.rule) !== undefined);

  /*
   * The rule names and the counts, not the prose: several `reason` strings interpolate an
   * operator's own free text (a rejection note), which is not ours to forward to a model.
   */
  useRowSurface({
    route: "/admin/tenants/{id}/readiness",
    title: "Before their first call",
    realm: "admin",
    fields: [],
    facts: [
      { key: "tenant_id", label: "Tenant id", value: tenantId },
      { key: "client", label: "Client", value: tenantQuery.data?.name ?? "could not be read" },
      {
        key: "may_operate",
        label: "Is anything blocking this account's outgoing calls",
        value: readiness.data
          ? readiness.data.may_operate
            ? "no, nothing"
            : "yes"
          : readiness.error
            ? "could not be read"
            : "still loading",
      },
      {
        key: "blocking_rules",
        label: "The blocking gates, by rule name",
        value: readiness.data ? rows.map((row) => row.rule).join(", ") || "none" : "not known",
      },
      {
        key: "ours",
        label: "How many of them are WHYB Voice's to clear",
        value: readiness.data ? String(readiness.data.blocked_on_whyb) : "not known",
      },
    ],
    apply: noFill,
  });

  return (
    <RowParts>
      {readiness.isLoading ? (
        <Skeleton rows={4} />
      ) : readiness.error ? (
        /* A failed read must not render as "nothing is in the way": that sentence would
           send an operator to tell a client they are clear to dial. */
        <div>
          <ProblemNotice what="These checks did not load." error={readiness.error} onRetry={() => void readiness.refetch()} />
        </div>
      ) : readiness.data?.may_operate ? (
        <NoticeBox tone="ok" title="Nothing is in the way">
          No account blocker. A campaign may still have its own.
        </NoticeBox>
      ) : rows.length === 0 ? (
        /* Unreachable by construction (`may_operate` is `not rows` on the server), and
           rendered rather than ignored so the screen is never blank under a blocked verdict. */
        <EmptyState
          message="Blocked, but no reason was listed. Report this before telling the client."
        />
      ) : (
        groups.map(([actor, group]) =>
          group.length ? (
            <Section
              key={actor}
              headingLevel={3}
              title={ACTOR_COPY[actor].heading}
              action={<StatusPill tone={ACTOR_COPY[actor].tone}>{group.length}</StatusPill>}
              description={ACTOR_COPY[actor].blurb}
            >
              <ul className="divide-y divide-line border-t border-line">
                {group.map((row) => (
                  <RuleRow
                    key={row.rule}
                    row={row}
                    tenantId={tenantId}
                    screen={lookup(RULE_SCREENS, row.rule)}
                    primary={row === firstOurs}
                  />
                ))}
              </ul>
            </Section>
          ) : null,
        )
      )}
    </RowParts>
  );
}

function RuleRow({
  row,
  tenantId,
  screen,
  primary,
}: {
  row: ReadinessRow;
  tenantId: string;
  screen: RuleScreen | undefined;
  primary: boolean;
}) {
  return (
    <li className="flex flex-col gap-3 py-4 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-body font-semibold text-ink">
          {row.title}
          {/* The rule code is for engineers and support, so it sits behind the ⓘ. */}
          <InfoTip label={row.title} afterWords>
            <p>Its code, for support:</p>
            <p className="break-all font-mono">{row.rule}</p>
          </InfoTip>
        </p>
        {/* The gate's own sentence, verbatim: the client is reading this same string. */}
        <p className="mt-1 max-w-prose text-body text-ink-muted">{row.reason}</p>
        <p className="mt-1.5 max-w-prose text-body text-ink">
          <span className="font-semibold">Next:</span> {row.next_step}
        </p>
      </div>
      {screen && (
        <Link
          href={screen.href(tenantId)}
          className={`${primary ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM} w-full shrink-0 justify-center sm:w-auto`}
        >
          {screen.cta}
        </Link>
      )}
    </li>
  );
}
