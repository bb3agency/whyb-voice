"use client";

import { AskUs } from "@/components/askUs/AskUs";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AlignLeft, BookUser, Phone, Plus, Shield } from "lucide-react";

import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { AskForMoreLines } from "@/components/callLines/AskForMoreLines";
import { OpenUnder, RowOpener, SentenceList, SentenceRow, ValueChip } from "@/components/callSentence";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { NOTICE_DOT, PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatPhone } from "@/components/ui";
import { useAgents, type Agent } from "@/lib/api/agents";
import { useCampaignNumbers, type CampaignNumber } from "@/lib/api/campaigns";
import type { Session } from "@/lib/api/client";
import { useForwarding } from "@/lib/api/forwarding";
import { useOwnAccess, useWriteAccess } from "@/lib/api/hooks";
import { useMyCallLines } from "@/lib/api/callLines";
import { useCallerMessages } from "@/lib/api/callerMessages";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useNewNumber } from "@/lib/api/newNumbers";
import { useOwnNumbersStatus } from "@/lib/api/ownNumbers";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere, useWayBack } from "@/lib/useWayBack";
import { EXISTING_SECTION, FROM_WHYB_SECTION } from "@/lib/phoneNumbersSection";

import { AddCallLine } from "./AddCallLine";
import { ConfirmCallingNumber } from "./CallingNumberConfirm";
import { SPAM_COPY, SpamSteps } from "./SpamLabels";
import { CallerMessagesPanel } from "@/components/whatsapp/CallerMessages";
import { ExistingNumberSection } from "./ExistingNumber";
import { AskForANumber, NewNumberTask, NewNumberWords, doneByBuying } from "./NewNumber";
import { NumberAssignment } from "./NumberAssignment";
import { OwnNumbersJourney, ReleaseOwnNumber } from "./OwnNumbers";
import { StoppedNumbersRow } from "./StoppedNumbers";
import { CampaignTop } from "../campaigns/CampaignTop";
import { TrialLockNotice } from "../TrialLockNotice";
import { HeldNumberLine } from "../HeldNumberNotice";

/**
 * PHONE NUMBERS: the numbers this business answers and calls from, in two sections of one
 * screen. The first is the numbers we provide (D-537) and what goes with them, one line each
 * (D-1229); "Your existing number", which a row of it opens, is the line callers already know,
 * forwarded to one of them (D-746). The section is in the address (`?section=existing`), so the
 * retired forwarding screen's redirect, a bookmark and "Get codes and test" all open the right one.
 */
export function PhoneNumberScreen() {
  const { session } = useClientRealm();
  const params = useSearchParams();
  const wayBack = useWayBack();
  const sectionHref = (to: string) => {
    // The rest of the address stays: where the owner came from, above all.
    const next = new URLSearchParams(params);
    if (to === FROM_WHYB_SECTION) next.delete("section");
    else next.set("section", to);
    const query = next.toString();
    return `/c/${session.orgSlug}/phone-number${query ? `?${query}` : ""}`;
  };

  return (
    <PageStack>
      {params.get("section") === EXISTING_SECTION ? (
        <>
          <PageTop back={wayBack ?? { href: sectionHref(FROM_WHYB_SECTION), label: "Phone numbers" }} />
          <ExistingNumberSection fromWhybHref={sectionHref(FROM_WHYB_SECTION)} />
        </>
      ) : (
        <WhybNumbers wayBack={wayBack} existingHref={sectionHref(EXISTING_SECTION)} />
      )}
    </PageStack>
  );
}

/**
 * NUMBERS FROM WHYB VOICE (D-537). PRIMARY JOB: see every number this business rents, what each one
 * does and that it works. One line a number; the number does what its line or its agent does, so
 * there is nothing else to ask. Getting another is the page's one button.
 */
function WhybNumbers({ wayBack, existingHref }: { wayBack: ReturnType<typeof useWayBack>; existingHref: string }) {
  const { session } = useClientRealm();
  const numbers = useCampaignNumbers(session);
  const agents = useAgents(session);
  const rows = numbers.data;
  const waiting = useWaitingLines(rows);
  const none = rows !== undefined && rows.length === 0;
  // Where numbers are sold on this screen (D-1097, D-1134), one way: the journey. Elsewhere we add
  // a number when the business asks.
  const own = useOwnNumbersStatus(session);
  const ownNumbers = own.data?.available === true;
  // A business moving to its new number does that one thing: the screen offers no other way to
  // get one, and buying one where its calls are leaving would be money spent on nothing. Where it
  // buys its own, choosing it is that one thing, so the buying screen stands in for the task.
  const newNumber = useNewNumber(session);
  const callLines = useMyCallLines(session);
  const messages = useCallerMessages(session);
  const buying =
    newNumber.data !== undefined && own.data?.available !== false && doneByBuying(newNumber.data);
  const moving =
    newNumber.data !== undefined && !buying && !["not_started", "done"].includes(newNumber.data.step);
  // Its numbers are where calls no longer run, so the next one is its own new one, not one more.
  const old = newNumber.data?.old_numbers ?? [];
  const left = newNumber.data?.step === "not_started" && old.length > 0;
  // Getting a number comes first while there is none or the new one is on its way, and stays where
  // it is once it is bought: moved below the list it was drawn afresh, and "is yours", with what was
  // charged and the line to put live, was gone as it appeared.
  const getsFirst = none || buying;
  const [gettingFirst, setGettingFirst] = useState(false);
  if (getsFirst && !gettingFirst) setGettingFirst(true);
  const getFirst = getsFirst || gettingFirst;
  // Asked for with the page's button; open by itself where the ones it has no longer run
  // calls, and while a purchase or a refusal waits on the owner.
  const [adding, setAdding] = useState<boolean | null>(null);
  const waits = left || (ownNumbers && (own.data?.unconfirmed_number != null || own.data?.business_status === "rejected"));
  const getNumber = moving ? null : own.isLoading || newNumber.isLoading ? (
    <Panel>
      <Skeleton rows={3} label="Loading how to get a number" />
    </Panel>
  ) : !own.data ? (
    <Panel>
      <ProblemNotice
        what="Your number options did not load."
        error={own.error ?? new Error("Your number options did not load.")}
        onRetry={() => void own.refetch()}
      />
    </Panel>
  ) : ownNumbers ? (
    <OwnNumbersJourney status={own.data}>
      <ReadAgainFailed what="Your number options did not load again." read={own} />
      {buying && newNumber.data && <NewNumberWords task={newNumber.data} />}
    </OwnNumbersJourney>
  ) : own.data.trial !== null ? (
    <Panel className="empty:hidden">
      <TrialLockNotice lock="numbers" />
    </Panel>
  ) : (
    none || left ? <AskForANumber /> : <AskForAnother />
  );

  const canAdd = getNumber !== null && !getFirst && rows !== undefined;
  const addOpen = canAdd && (adding ?? waits);
  const top = (
    <>
      {/* On a phone the button stands beside the title, unless a way back takes a line over it. */}
      {canAdd && !wayBack ? <CampaignTop list /> : null}
      <PageTop
        back={wayBack}
        actions={
          canAdd ? (
            <button type="button" className={addOpen ? SECONDARY_BUTTON : PRIMARY_BUTTON} aria-expanded={addOpen} onClick={() => setAdding(!addOpen)}>
              {addOpen ? null : <Plus aria-hidden className="size-4" />}
              {addOpen ? "Close" : "Get a number"}
            </button>
          ) : undefined
        }
      />
    </>
  );

  // One outage is one notice: every read of this screen failing together is our service
  // out of reach, and a list of what each would have shown says nothing more.
  if (!numbers.data && !own.data && numbers.error && own.error && newNumber.error && callLines.error) {
    return (
      <>
        {top}
        <Panel>
          <ProblemNotice
            what="Your phone numbers did not load."
            error={numbers.error}
            onRetry={() => {
              for (const read of [numbers, own, newNumber, agents, callLines, messages]) void read.refetch();
            }}
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      {top}
      {newNumber.error && (
        <Panel>
          <ProblemNotice
            what="Where your new number stands did not load."
            error={newNumber.error}
            onRetry={() => void newNumber.refetch()}
          />
        </Panel>
      )}
      {moving && newNumber.data && <NewNumberTask task={newNumber.data} />}
      {(getFirst || addOpen) && getNumber}

      {numbers.error && (
        <Panel>
          <ProblemNotice what="Your numbers did not load." error={numbers.error} onRetry={() => numbers.refetch()} />
        </Panel>
      )}
      {numbers.isLoading || !rows ? (
        !numbers.error && (
          <Panel>
            <Skeleton rows={3} />
          </Panel>
        )
      ) : none ? null : agents.isLoading ? (
        <Panel>
          <Skeleton rows={3} label="Loading your agents" />
        </Panel>
      ) : agents.data === undefined ? (
        // Each card's state is read off its agent, so without the agents it would claim
        // "No agent yet" for a number that has one.
        <Panel>
          <ProblemNotice
            what="Your agents did not load."
            error={agents.error ?? new Error("Your agents did not load.")}
            onRetry={() => void agents.refetch()}
          />
        </Panel>
      ) : (
        <Panel className="py-1!">
          <h2 className="sr-only">Your numbers</h2>
          <ul className="divide-y divide-line">
            {rows.map((number) => (
              <NumberRow
                key={number.id}
                number={number}
                old={!ownNumbers && old.includes(number.e164)}
                anotherCalls={moving || buying || rows.some((other) => other.places_calls)}
                agent={agents.data.find((agent) => agent.id === number.agent_id && agent.status !== "archived")}
                waiting={waiting}
                releasable={ownNumbers && number.releasable === true}
              />
            ))}
          </ul>
        </Panel>
      )}

      <SentenceList>
        <CallsAtOnceRow session={session} />
        <KnownNumberRow session={session} href={existingHref} />
        <SaveNumberRow messages={messages} session={session} />
        <SpamRow />
        <StoppedNumbersRow session={session} />
      </SentenceList>
    </>
  );
}

/** One more, where numbers are not picked and paid for on this screen: we add it when asked. */
function AskForAnother() {
  const { session } = useClientRealm();
  return (
    <Section
      panel
      title="Need another number?"
      action={
        <AskUs session={session} kind="phone_number" look="button" className="text-meta text-ink-muted">
          Ask us
        </AskUs>
      }
    >
      <p className="text-body text-ink-muted">Tell us your city and we will add one here for you.</p>
    </Section>
  );
}

/** How many calls the account can have at once, and how many it is on. Only WHYB Voice raises it past
 *  the ones an account adds itself, so past those the row offers a request. */
function CallsAtOnceRow({ session }: { session: Session }) {
  const lines = useMyCallLines(session);
  const [open, setOpen] = useState(false);
  if (!lines.data) {
    return (
      <SentenceRow icon={AlignLeft} place="sea" plain>
        {lines.error != null ? (
          <ProblemNotice what="Your call lines did not load." error={lines.error} onRetry={() => void lines.refetch()} />
        ) : (
          <Skeleton rows={1} label="Loading calls at once" />
        )}
      </SentenceRow>
    );
  }
  const { call_lines: most, guaranteed, in_progress: now } = lines.data;
  return (
    <SentenceRow
      icon={AlignLeft}
      place="sea"
      end={
        <span className="text-ink-muted tabular-nums">
          {now} <span className="sr-only">on a call</span> now
        </span>
      }
    >
      Up to{" "}
      <ValueChip name="Calls at the same time" open={open} onPress={() => setOpen(!open)}>
        {`${most} ${most === 1 ? "call" : "calls"}`}
      </ValueChip>{" "}
      at the same time
      <OpenUnder open={open}>
        <div className="text-body text-ink">
          {guaranteed > 0 && guaranteed < most ? <p className="mb-1">{`${guaranteed} are always yours, the rest when lines are free.`}</p> : null}
          <AskForMoreLines session={session} />
          <div className="-mb-3">
            <AddCallLine session={session} />
          </div>
        </div>
      </OpenUnder>
    </SentenceRow>
  );
}

/** The number callers already know (D-746), set up and tested in its own section. */
function KnownNumberRow({ session, href }: { session: Session; href: string }) {
  const lines = useForwarding(session).data?.lines;
  const set = lines !== undefined && lines.length > 0;
  // As its own section says it: a number that forwards to one that is gone does not work.
  const broken = set && lines.some((line) => !line.whyb_number_e164 || line.status === "not_working");
  return (
    <SentenceRow
      icon={Phone}
      place="green"
      plain
      end={
        <Link href={href} className={`${TEXT_ACTION} mx-0 -mr-2`}>
          {lines?.length === 0 ? "Set up" : "Open"}
          <span className="sr-only">: Keep the number callers already know</span>
        </Link>
      }
    >
      <b className="font-semibold">Keep the number callers already know</b>{" "}
      {set ? (
        <span className="whitespace-nowrap text-ink-muted tabular-nums">{lines.length === 1 ? formatPhone(lines[0]!.e164) : `${lines.length} numbers`}</span>
      ) : null}{" "}
      {broken ? <span className="whitespace-nowrap text-danger">Not working</span> : null}
    </SentenceRow>
  );
}

/** The WhatsApp that asks a caller to save the number (D-1152), for an account that has it. */
function SaveNumberRow({ messages, session }: { messages: ReturnType<typeof useCallerMessages>; session: Session }) {
  const [open, setOpen] = useState(false);
  const mine = messages.data?.messages.find((one) => one.message === "save_number");
  if (messages.data ? !mine : !messages.error) return null;
  const about = "Ask callers to save your number";
  // On, and nothing goes out: its own words say why once it is open.
  const stuck = mine?.enabled && !mine.sends;
  return (
    <SentenceRow
      icon={BookUser}
      place="sunrise"
      plain
      end={
        <RowOpener label={mine && !mine.enabled ? "Set up" : "Open"} about={about} open={open} onPress={() => setOpen(!open)} />
      }
    >
      <b className="font-semibold">{about}</b>
      {stuck ? <span className="text-warn"> Paused</span> : mine && !mine.enabled ? null : <span className="text-ink-muted"> {mine ? "On" : "Did not load"}</span>}
      <OpenUnder open={open}>
        <CallerMessagesPanel session={session} only="save_number" />
      </OpenUnder>
    </SentenceRow>
  );
}

function SpamRow() {
  const [open, setOpen] = useState(false);
  return (
    <SentenceRow
      icon={Shield}
      place="festival"
      plain
      end={<RowOpener label="See them" about={SPAM_COPY.when} open={open} onPress={() => setOpen(!open)} />}
    >
      <b className="font-semibold">{SPAM_COPY.title}</b> <span className="text-ink-muted">{SPAM_COPY.closed}</span>
      <OpenUnder open={open}>
        <SpamSteps />
      </OpenUnder>
    </SentenceRow>
  );
}

const NO_AGENT_YET = { text: "No agent yet", tone: "neutral" } as const;

/** The Inbound lines that answer one of these numbers and are not live. A number the first line took
 *  as it was bought is on a draft: "Ready" over it would contradict the notice that says so. */
function useWaitingLines(rows: CampaignNumber[] | undefined): ReadonlySet<string> {
  const { session } = useClientRealm();
  const lines = useInboundLines(session, rows?.some((number) => number.inbound_line_id) ?? false);
  return new Set(lines.data?.filter((line) => !line.live).map((line) => line.id));
}

/** A number's state in a word. `old`: calls no longer run where it is, so it waits for the new
 *  number and not for us. */
function numberState(
  number: CampaignNumber,
  agent: Agent | undefined,
  old: boolean,
  waiting: ReadonlySet<string>,
): { text: string; tone: "ok" | "warn" | "stop" | "neutral" } {
  if (number.held) return { text: "Calls stopped", tone: "stop" };
  if (!number.supplied_by_us && number.dlt_status !== "registered") return { text: "Registration in progress", tone: "neutral" };
  if (number.inbound_line_id && waiting.has(number.inbound_line_id)) return { text: "Line not live yet", tone: "warn" };
  if (agent === undefined || agent.status === "archived") return NO_AGENT_YET;
  // Only a switched-on agent answers or calls (`engine_numbers.wanted_attachment` needs
  // `live`). An answering number is Ready only once the platform routes it (`answerable`);
  // until then it is still being set up, which is ours to finish, not the owner's.
  if (agent.status !== "live") return { text: `${agent.name} is off`, tone: "neutral" };
  if (agent.direction !== "outbound" && number.supplied_by_us && !number.answerable)
    return { text: old ? "Old number" : "Setting up", tone: "neutral" };
  if (receivesOnlyOf(number)) return { text: "Receives calls only", tone: "warn" };
  return { text: "Ready", tone: "ok" };
}

/** It was got to call out from and no longer can (`places_calls`, the launch gate's own rule). */
function receivesOnlyOf(number: CampaignNumber): boolean {
  return !number.held && !number.places_calls && number.direction !== "inbound";
}

/** One number on one line: what it does, how it stands, and what can be done with it. */
function NumberRow({
  number,
  old,
  anotherCalls,
  agent,
  waiting,
  releasable,
}: {
  number: CampaignNumber;
  /** Calls no longer run where this one is: it waits for the new number, not for us. */
  old: boolean;
  /** One of this business's numbers can call out or is on its way, so nothing is needed when this
   *  one cannot. */
  anotherCalls: boolean;
  /** The number's agent, when it has one that is not deleted. */
  agent: Agent | undefined;
  /** The lines that are not live. */
  waiting: ReadonlySet<string>;
  releasable: boolean;
}) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const assigns = useWriteAccess(session, "org:manage", "choose which agent uses a number");
  const releases = useOwnAccess(session, "org:manage", "give a phone number up");
  const [picking, setPicking] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const receivesOnly = receivesOnlyOf(number);
  const status = numberState(number, agent, old, waiting);
  const phone = formatPhone(number.e164);
  // A number on an Inbound line answers with the line, so naming its agent here would describe the
  // agent-centred model the line replaced.
  const line = number.inbound_line_id
    ? {
        href: href(`/c/${session.orgSlug}/inbound/${number.inbound_line_id}`),
        name: number.inbound_line_name ?? "",
        waiting: waiting.has(number.inbound_line_id),
      }
    : null;
  const off = line === null && agent !== undefined && agent.status !== "live";
  const agentHref = agent ? href(`/c/${session.orgSlug}/agents/${agent.id}`) : "";
  const items: MenuItem[] = [];
  if (line) {
    items.push({ id: "line", label: line.waiting ? "Open the line" : "Change in Inbound", href: line.href });
  } else {
    items.push({
      id: "agent",
      label: picking ? "Close the agent choice" : agent ? "Change the agent" : "Pick an agent",
      disabled: !assigns.allowed,
      detail: assigns.reason ?? undefined,
      onSelect: () => setPicking(!picking),
    });
    if (agent) items.push({ id: "open-agent", label: `Open ${agent.name}`, href: agentHref });
  }
  if (releasable) {
    items.push({
      id: "release",
      label: "Give up this number",
      tone: "danger",
      separated: true,
      disabled: !releases.allowed,
      detail: releases.reason ?? undefined,
      onSelect: () => setReleasing(true),
    });
  }
  return (
    <li className="space-y-3 py-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:gap-x-4">
        {/* The client's OWN number, not a called party's (hard rule 6 is about those). */}
        <p className="text-base font-semibold whitespace-nowrap tabular-nums text-ink">{phone}</p>
        <p className="min-w-0 text-body text-ink-muted [overflow-wrap:anywhere] max-sm:order-last max-sm:col-span-full">
          {line ? (
            <>
              {line.name ? `Answers with ${line.name}` : "Answers with one of your Inbound lines"}
              {line.waiting ? (
                <>
                  , once that line is live.{" "}
                  <Link href={line.href} className="font-semibold text-brand-strong underline underline-offset-2">
                    Open the line
                  </Link>
                </>
              ) : null}
            </>
          ) : agent === undefined ? (
            picking ? (
              "Pick an agent to use this number."
            ) : (
              <button
                type="button"
                className={`${TEXT_ACTION} -mx-2`}
                disabled={!assigns.allowed}
                title={assigns.reason ?? undefined}
                onClick={() => setPicking(true)}
              >
                Pick an agent to use this number
              </button>
            )
          ) : (
            whatItDoes(agent, receivesOnly)
          )}
          {off && agent ? (
            <>
              .{" "}
              <Link href={agentHref} className="font-semibold text-brand-strong underline underline-offset-2">
                Switch {agent.name} on
              </Link>
            </>
          ) : null}
        </p>
        <span className={`flex items-center justify-end gap-1.5 text-body sm:whitespace-nowrap ${status.tone === "stop" ? "text-danger" : "text-ink-muted"}`}>
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${NOTICE_DOT[status.tone]}`} />
          {status.text}
        </span>
        <RowMenu label={phone} items={items} className="border border-line bg-surface last:mr-0! touch:last:mr-0!" />
      </div>
      {receivesOnly && !anotherCalls && (
        <p className="text-body text-ink-muted">To call out again, get a new number.</p>
      )}
      <HeldNumberLine number={number} topUpHref={from(href(`/c/${session.orgSlug}/billing?tab=credits`))} />
      {/* One notice at a time, the worst first: a held number loses its calls whatever is confirmed. */}
      {!number.held && <ConfirmCallingNumber e164={number.e164} />}
      {picking && line === null ? (
        <div className="rounded-card bg-app p-4">
          <NumberAssignment numberId={number.id} currentAgentId={number.agent_id ?? null} />
          <button type="button" className={`${TEXT_ACTION} mt-2`} onClick={() => setPicking(false)}>
            Close
          </button>
        </div>
      ) : null}
      {releasable ? (
        <ReleaseOwnNumber numberId={number.id} e164={number.e164} open={releasing} onClose={() => setReleasing(false)} />
      ) : null}
    </li>
  );
}

/** What the number's agent does with it. */
function whatItDoes(agent: Agent, receivesOnly: boolean): string {
  if (agent.direction === "inbound" || (receivesOnly && agent.direction !== "outbound")) return `${agent.name} answers it`;
  if (agent.direction === "outbound") return receivesOnly ? `${agent.name} can no longer call out from it` : `${agent.name} calls out from it`;
  return `${agent.name} answers it and calls out from it`;
}
