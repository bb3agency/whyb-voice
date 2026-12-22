"use client";

/**
 * Where an outside service's balance is shown outside its own page (D-1169): the state chip, the
 * card on the admin home, and the strip over every other admin page when calls are at risk.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAdminAccess } from "@/app/admin/access";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { NOTICE_DOT, SITE_STRIP, type NoticeTone } from "@/components/ui";
import {
  callsAtRisk,
  cannotSayForCalls,
  daysLeft,
  inTrouble,
  stateSentence,
  useBalances,
  type BalanceState,
  type ServiceBalance,
} from "@/lib/api/balances";
import { useLastAnswer } from "@/lib/lastAnswer";

export const BALANCES_HREF = "/admin/balances";
/** What `GET /v1/ops/balances` asks for. */
export const BALANCES_READ = "ops:manage";

const STATES: Record<BalanceState, { tone: NoticeTone; word: string; dot?: string }> = {
  out: { tone: "stop", word: "Out" },
  very_low: { tone: "stop", word: "Very low" },
  low: { tone: "warn", word: "Low" },
  // Hollow, so "we do not know" is not read as "fine" at a glance.
  not_known: { tone: "neutral", word: "Not known", dot: STATE_DOT.draft },
  fine: { tone: "ok", word: "Fine" },
};

export function BalanceChip({ service }: { service: Pick<ServiceBalance, "state" | "why"> }) {
  const { tone, word, dot } = STATES[service.state];
  return (
    <StatusPill tone={tone} dot={dot}>
      {service.state === "out" && service.why === "key_refused" ? "Key refused" : word}
    </StatusPill>
  );
}

/** "About ₹312, about 7 days"; what stops, once nothing is left. */
function leftLine(service: ServiceBalance): string {
  if (service.state === "out") return service.stops;
  const days = daysLeft(service);
  if (!service.left_text) return days ?? "Not known";
  return days ? `${service.left_text}, ${days.replace(/^./, (c) => c.toLowerCase())}` : service.left_text;
}

/** How many of the worst the home card names before it points at the page. */
const HOME_ROWS = 3;

/** On the admin home: one quiet line while nothing runs out, the worst services when one does. */
export function BalancesHomeCard() {
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const balances = useBalances(access.allowed);
  if (!access.allowed || balances.isPending) return null;
  const open = (
    <Link href={BALANCES_HREF} className={TEXT_ACTION}>
      Open balances
    </Link>
  );
  if (!balances.data) {
    return (
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-body text-ink">
          <span className="font-semibold">Balances could not be read.</span>{" "}
          <span className="text-ink-muted">Check them yourself.</span>
        </p>
        {open}
      </Panel>
    );
  }
  const { services, counts, calls_stopped: stopped } = balances.data;
  const trouble = services.filter(inTrouble);
  if (trouble.length === 0 && !stopped) {
    const unknown = counts.not_known;
    return (
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-body text-ink-muted">
          {cannotSayForCalls(services) ?? `No service is running out.${unknown > 0 ? ` ${unknown} not known.` : ""}`}
        </p>
        {open}
      </Panel>
    );
  }
  const rest = trouble.length - HOME_ROWS;
  return (
    <Section
      panel
      title={stopped ? "Calls have stopped" : trouble.some(callsAtRisk) ? "Calls may stop soon" : "Running low"}
      action={open}
    >
      <ActionRows label="Services running out">
        {trouble.slice(0, HOME_ROWS).map((service) => (
          <ActionRow
            key={service.key}
            title={service.name}
            status={<BalanceChip service={service} />}
            detail={leftLine(service)}
          />
        ))}
      </ActionRows>
      {rest > 0 ? <p className="mt-3 text-meta text-ink-muted">{`And ${rest} more.`}</p> : null}
    </Section>
  );
}

/** Over every admin page but the two that say it in full. */
export function BalancesStrip() {
  const pathname = usePathname();
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const balances = useBalances(access.allowed);
  const data = balances.data;
  const risky = data?.services.filter(callsAtRisk) ?? [];
  const waiting = access.reason === null && !data && !balances.error;
  // Only which of the two sentences it was: what is left at a service is not kept in the browser.
  const shown = useLastAnswer<"stopped" | "soon">(
    "admin.balances",
    waiting ? undefined : data?.calls_stopped ? "stopped" : risky.length > 0 ? "soon" : null,
  );
  if (shown === null || pathname === "/admin" || pathname === BALANCES_HREF) return null;
  const more = risky.length - 1;
  return (
    <div role="status" className={SITE_STRIP}>
      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${NOTICE_DOT.stop}`} />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-semibold">
          {shown === "stopped" ? "Calls have stopped." : "Calls may stop soon."}
        </span>{" "}
        {risky[0] ? stateSentence(risky[0]) : ""}
        {more > 0 ? ` And ${more} more.` : ""}{" "}
        <Link
          href={BALANCES_HREF}
          className="font-semibold underline underline-offset-2 hover:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          Open balances
        </Link>
      </p>
    </div>
  );
}
