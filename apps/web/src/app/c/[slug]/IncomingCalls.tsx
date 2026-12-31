"use client";

import Link from "next/link";
import { ChevronRight, PhoneCall, PhoneIncoming, PhoneMissed, type LucideIcon } from "lucide-react";

import { AgentName } from "@/components/console/agentMark";
import { INLINE_LINK } from "@/components/contactUs";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useExistingNumberOffer } from "@/components/forwarding/existingNumberOffer";
import { CopyButton } from "@/components/interior/copy-button";
import { ProblemNotice, SECONDARY_BUTTON_SM, formatCount, formatPhone } from "@/components/ui";
import { useForwarding } from "@/lib/api/forwarding";
import { useInboundLines, type InboundLine } from "@/lib/api/inboundLines";
import { useInboundToday } from "@/lib/api/inboundToday";
import { useClientRealm } from "@/lib/api/session";
import type { Place } from "@/lib/places";
import { say, sayWith } from "@/lib/words/say";

/** More lines than this are on the Inbound page, one press away. */
const LINES_SHOWN = 3;

/**
 * WHAT HAPPENS WHEN PEOPLE RING THE BUSINESS, in one box (founder, 26 Dec 2026: an average owner did not
 * see that "Keep the number your callers already know" was about incoming calls). The number callers
 * dial, who answers it, how today went, and the offer to keep an old number, in the colour Inbound has
 * in the menu. Drawn once the business has a number; before that the steps above offer one.
 */
export function IncomingCalls({ slug, noCredit = false }: { slug: string; /** Nothing is left to pay for calls with: callers hear a short apology. */ noCredit?: boolean }) {
  const { session, href } = useClientRealm();
  const forwarding = useForwarding(session);
  const offer = useExistingNumberOffer(slug);
  const has = forwarding.data !== undefined && forwarding.data.whyb_numbers.length > 0;
  const lines = useInboundLines(session, has);
  const today = useInboundToday(session, has);
  if (forwarding.isError && !forwarding.data)
    return (
      <Panel>
        <ProblemNotice what={say("Incoming calls did not load.")} error={forwarding.error} onRetry={() => void forwarding.refetch()} />
      </Panel>
    );
  if (!forwarding.data || forwarding.data.whyb_numbers.length === 0) return null;

  const { whyb_numbers: numbers, lines: ownLines } = forwarding.data;
  const inbound = href(`/c/${slug}/inbound`);
  const answering = numbers.filter((number) => number.answering);
  const lineOf = (e164: string) => lines.data?.find((line) => line.numbers.some((number) => number.e164 === e164));
  const shown = (answering.length > 0 ? answering : numbers).slice(0, LINES_SHOWN);
  const own = ownLines.filter((line) => line.status === "working");
  const totals = today.data?.lines.reduce(
    (sum, line) => ({
      answered: sum.answered + line.answered,
      missed: sum.missed + line.missed,
      waiting: sum.waiting + line.waiting,
    }),
    { answered: 0, missed: 0, waiting: 0 },
  );

  return (
    <Panel as="section" aria-labelledby="incoming-calls" className="overflow-hidden p-0!">
      {/* Two lines on a wide screen, three on a phone: today stands beside the heading where there is
          room, and under the numbers where there is not. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-auto items-center gap-3 max-sm:basis-full">
          <span aria-hidden data-place="sea" className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place) text-surface">
            <PhoneIncoming className="size-4" />
          </span>
          <h2 id="incoming-calls" className="min-w-0 text-heading text-ink">
            {say("Incoming calls")}
          </h2>
          <span className="max-sm:ml-auto">
            {noCredit ? (
              <StatusPill tone="stop">{say("Stopped: no credit")}</StatusPill>
            ) : (
              <StatusPill tone={answering.length > 0 ? "ok" : "warn"}>{answering.length > 0 ? say("Answering") : say("Not answering")}</StatusPill>
            )}
          </span>
        </div>
        {today.isError && !today.data ? (
          <div className="basis-full max-sm:order-last">
            <ProblemNotice what={say("Today's incoming calls did not load.")} error={today.error} onRetry={() => void today.refetch()} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-body text-ink-muted max-sm:order-last max-sm:basis-full max-sm:pb-0.5">
            <span>{say("Today")}</span>
            <dl className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <Today place="garden" icon={PhoneCall} label={say("Answered")} value={totals?.answered} />
              <Today place="sunrise" icon={PhoneMissed} label={say("Missed")} value={totals?.missed} />
              <Today place="festival" icon={PhoneIncoming} label={say("To call back")} value={totals?.waiting} />
            </dl>
          </div>
        )}

        <div className="basis-full space-y-1">
          {noCredit ? (
            <p className="text-body text-ink">
              {sayWith("Callers hear that you cannot take the call now. {add} and your agent answers again at once.", {
                add: (
                  <Link href={href(`/c/${slug}/billing?tab=credits`)} className={INLINE_LINK}>
                    {/* The space keeps it apart from the button of the same words, which Telugu ends in another way. */}
                    {say("Add credit ").trim()}
                  </Link>
                ),
              })}
            </p>
          ) : null}
          <ul>
            {shown.map((number) => (
              <NumberRow key={number.id} e164={number.e164} line={lineOf(number.e164)} answering={number.answering} noCredit={noCredit} href={inbound} />
            ))}
          </ul>
          {own.map((line) => (
            <p key={line.id} className="text-body text-ink-muted">
              {sayWith("Calls to your own number {part} come here too.", { part: <span className="whitespace-nowrap text-ink">{formatPhone(line.e164)}</span> })}
            </p>
          ))}
          {numbers.length > shown.length ? (
            <Link href={inbound} className={TEXT_ACTION}>
              {say("All {n} numbers", { n: formatCount(numbers.length) })}
            </Link>
          ) : null}
        </div>
      </div>

      {offer.shown && ownLines.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-3 sm:px-5">
          <p className="min-w-0 text-body text-ink-muted">
            <span className="font-semibold text-ink">{say("Already have a business number?")}</span> {say("Keep it. Your agent can answer its calls too.")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={href(`/c/${slug}/phone-number/existing-number`)} className={SECONDARY_BUTTON_SM}>
              {say("Connect my number")}
            </Link>
            <button type="button" className={TEXT_ACTION} onClick={offer.dismiss}>
              {say("Not now")}
            </button>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function NumberRow({
  e164,
  line,
  answering,
  noCredit,
  href,
}: {
  e164: string;
  line: InboundLine | undefined;
  answering: boolean;
  noCredit: boolean;
  href: string;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between">
      <span className="flex min-w-0 items-center text-heading tabular-nums text-ink sm:gap-1">
        <span className="sr-only">{say("People ring")}</span>
        <span className="whitespace-nowrap">{formatPhone(e164)}</span>
        <CopyButton value={e164} label={say("Copy the number")} about={formatPhone(e164)} />
      </span>
      <Link
        href={href}
        className="flex min-w-0 items-center gap-1 rounded-sm text-body text-ink underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
      >
        {line && answering ? (
          <>
            <AgentName id={line.agent_id} name={line.agent_name} />
            {noCredit ? null : <span className="text-ink-muted">{say("answers")}</span>}
          </>
        ) : answering ? (
          say("Answered")
        ) : (
          say("Choose who answers")
        )}
        <span className="sr-only">{`: ${formatPhone(e164)}`}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
      </Link>
    </li>
  );
}

/** One of today's three figures, in its own colour. Unsaid until the day has been read. */
function Today({ place, icon: Icon, label, value }: { place: Place; icon: LucideIcon; label: string; value: number | undefined }) {
  return (
    <div data-place={place} className="flex items-center gap-1.5 whitespace-nowrap">
      <dt className="order-2">{label}</dt>
      <dd className="flex items-center gap-1.5 font-semibold tabular-nums text-(--place)">
        {/* No room for it on a phone, where the three stand on one line. */}
        <Icon aria-hidden className="size-4 shrink-0 max-sm:hidden" />
        {value === undefined ? <span className="sr-only">{say("Loading")}</span> : formatCount(value)}
      </dd>
    </div>
  );
}
