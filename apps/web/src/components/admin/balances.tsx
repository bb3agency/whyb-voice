"use client";

/**
 * Where an outside service's balance is shown outside its own page (D-1169): the state chip, the
 * card on the admin home, and the strip over every other admin page when calls are at risk.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAdminAccess } from "@/app/admin/access";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { LinkRow, LinkRows } from "@/components/console/linkRows";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { Wallet } from "lucide-react";

import { NOTICE_DOT, SITE_STRIP, formatIST, type NoticeTone } from "@/components/ui";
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
import { lookup } from "@/lib/lookup";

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
  // A state a newer server names is not known here: better than losing the whole page.
  const { tone, word, dot } = lookup(STATES, service.state) ?? STATES.not_known;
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

type Balances = NonNullable<ReturnType<typeof useBalances>["data"]>;

/** The services calls are waiting for, by name: the answer names them by key. */
function stoppedNames({ calls_stopped: stopped, services }: Balances): string[] {
  return (stopped?.services ?? []).map((key) => services.find((service) => service.key === key)?.name ?? key);
}

/** "Plivo and Sarvam. No calls since 13 Dec, 5:30 pm." */
function stoppedLine(balances: Balances): string {
  const names = stoppedNames(balances);
  const since = balances.calls_stopped?.since;
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [listed ? `${listed}.` : "", since ? `No calls since ${formatIST(since)}.` : "No calls are going through."]
    .filter(Boolean)
    .join(" ");
}

/** Nothing to say over the list of clients: no service is out or low, and none that calls need is unknown. */
function allQuiet({ services, calls_stopped: stopped }: Balances): boolean {
  return !stopped && !services.some(inTrouble) && cannotSayForCalls(services) === null;
}

/** On the admin home, over the clients: the worst services when one runs out, and a read that failed.
 *  While all is well it draws nothing and `BalancesHomeRow` says so under the list. */
export function BalancesHomeCard() {
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const balances = useBalances(access.allowed);
  const waiting = access.reason === null && balances.isPending;
  // Its place is kept while a warning that stood here last time is read again: the list under it is
  // typed into. Only that it stood is kept, no figure.
  const stood = useLastAnswer<"stood">(
    "admin.balances.home",
    waiting ? undefined : access.allowed && !(balances.data && allQuiet(balances.data)) ? "stood" : null,
  );
  if (stood === null) return null;
  const open = (
    // Pulled back by the height its touch target adds, so the panel's foot is not deeper than its head.
    <Link href={BALANCES_HREF} className={`${TEXT_ACTION} touch:-my-2.5`}>
      Open balances
    </Link>
  );
  if (waiting) {
    return (
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-body text-ink-muted">Checking what is left at each service…</p>
        {open}
      </Panel>
    );
  }
  if (!balances.data) {
    return (
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-body text-ink">
          <span className="font-semibold">Balances did not load.</span>{" "}
          <span className="text-ink-muted">Check them yourself.</span>
        </p>
        {open}
      </Panel>
    );
  }
  const { services, calls_stopped: stopped } = balances.data;
  const trouble = services.filter(inTrouble);
  if (trouble.length === 0 && !stopped) {
    return (
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-body text-ink">{cannotSayForCalls(services)}</p>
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
      {stopped ? (
        // The title says calls have stopped; the dot is the red it needs.
        <p className="flex gap-2.5 text-body text-ink">
          <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${NOTICE_DOT.stop}`} />
          {stoppedLine(balances.data)}
        </p>
      ) : null}
      {trouble.length > 0 ? (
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
      ) : null}
      {rest > 0 ? <p className="mt-3 text-meta text-ink-muted">{`And ${rest} more.`}</p> : null}
    </Section>
  );
}

/** On the admin home, under the clients: one line while no service is running out. */
export function BalancesHomeRow() {
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const balances = useBalances(access.allowed);
  if (!balances.data || !allQuiet(balances.data)) return null;
  const unknown = balances.data.counts.not_known;
  return (
    <LinkRows>
      <LinkRow
        href={BALANCES_HREF}
        icon={Wallet}
        place="festival"
        title="Balances"
        value={`No service is running out.${unknown > 0 ? ` ${unknown} not known.` : ""}`}
      />
    </LinkRows>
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
  const stopped = data?.calls_stopped ? stoppedNames(data) : [];
  const first = shown === "stopped" ? (stopped[0] ?? risky[0]?.name) : risky[0]?.name;
  return (
    <div role="status" className={SITE_STRIP}>
      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${NOTICE_DOT.stop}`} />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-semibold">
          {shown === "stopped" ? "Calls have stopped." : "Calls may stop soon."}
        </span>{" "}
        {/* On a phone the bar stands over every page, so it names the first service and where to look. */}
        {first ? <span className="sm:hidden">{first}.</span> : null}
        <span className="max-sm:hidden">
          {risky[0] ? stateSentence(risky[0]) : stopped.length > 0 ? stoppedLine(data!) : ""}
          {more > 0 ? ` And ${more} more.` : ""}
        </span>{" "}
        <Link
          href={BALANCES_HREF}
          className="font-semibold underline underline-offset-2 hover:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          Open
          {/* Heard, not seen: with it the bar was two lines on a phone. */}
          <span className="max-sm:sr-only"> balances</span>
        </Link>
      </p>
    </div>
  );
}
