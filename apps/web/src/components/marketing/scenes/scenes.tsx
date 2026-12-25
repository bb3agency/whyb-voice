import type { ReactNode } from "react";
import {
  CalendarCheck,
  Check,
  FileText,
  Lock,
  MessageCircle,
  Phone,
  PhoneForwarded,
  PhoneIncoming,
  PhoneMissed,
  UserCheck,
  UserRound,
} from "lucide-react";

import { CALL_TURNS, type CallTurn } from "@/components/marketing/home/mockups/callCards";
import { StatusPill, Tag } from "@/components/marketing/home/mockups/kit";
import { FIRST_CALL_MINUTES } from "@/lib/sampleCall";

import { enters, Step, Swap, Then, VoiceBubble, type Beat } from "./parts";
import { Scene } from "./scene";

/**
 * The site's scenes. Each shows one thing the product does, in the console's own states, on
 * made-up people. The spoken lines are the founder's (`demoCall.json`).
 */

/** Somebody rings, the agent answers, and what they wanted is written down. */
export function AnswerScene({
  noted = [
    ["Wants", "EAMCET long-term batch"],
    ["When", "Saturday morning"],
    ["Name", "Kavya"],
  ],
}: {
  /** What is written down; a name alone is shown as noted. */
  noted?: readonly (readonly [name: string, value?: string])[];
}) {
  return (
    <Scene label="Someone calls. The AI agent answers and saves what they want as a new lead.">
      <Step icon={PhoneIncoming} title="Someone calls" note="+91 98XXX XX123" end={<Swap beat={2} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Answered</Tag>} />} />
      <Then beat={1} />
      <span className={`flex justify-center rounded-2xl border border-line bg-surface py-6 ${enters(2)}`}>
        <VoiceBubble className="size-24" />
      </span>
      <Then beat={4} />
      <span className={`block rounded-2xl border border-line bg-surface p-4 ${enters(5)}`}>
        <span className="flex items-center justify-between gap-3 text-base text-ink">
          New lead <StatusPill status="new" />
        </span>
        {noted.map(([name, value], i) => (
          <span key={name} className={`mt-2 flex justify-between gap-4 text-base ${enters((6 + i) as Beat)}`}>
            <span className="text-ink-muted">{name}</span>
            {value ? <span className="text-right text-ink">{value}</span> : <Check className="size-5 text-brand-strong" strokeWidth={2} />}
          </span>
        ))}
      </span>
    </Scene>
  );
}

/** A missed call, rung back. */
export function MissedScene() {
  return (
    <Scene label="A call is missed. Five minutes later the agent calls the person back, they answer, and they are saved as a lead.">
      <Step icon={PhoneMissed} tone="stop" title="Missed call" note="+91 98XXX XX123" />
      <Then beat={1} words="5 minutes later" />
      <Step title="The agent calls back" beat={3} end={<Swap beat={5} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Answered</Tag>} />} />
      <Then beat={6} />
      <Step icon={UserCheck} tone="go" title="Wants a visit on Saturday" beat={7} end={<StatusPill status="interested" />} />
    </Scene>
  );
}

/** A form comes in and is rung; only the lead who is ready reaches the team. `cost` is the call's, worked out by the caller. */
export function LeadScene({ cost = null }: { cost?: string | null }) {
  const length = `${FIRST_CALL_MINUTES} minute call`;
  return (
    <Scene label={`Someone fills in a form on your website. The agent calls them and asks your questions${cost ? `, in a ${length} that costs ${cost}` : ""}. A hot lead goes to your team. Somebody who is only looking stays on your list, and takes none of your team's time.`}>
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className="block text-sm text-ink-muted">Your website form</span>
        <span className={`mt-2 block rounded-lg bg-app px-3 py-2 text-base text-ink ${enters(1)}`}>Sneha Rao</span>
        <span className={`mt-1.5 block rounded-lg bg-app px-3 py-2 text-base text-ink ${enters(2)}`}>+91 98XXX XX456</span>
      </span>
      <Then beat={3} />
      <Step
        title="It asks your questions"
        note={cost ? `${length}, ${cost}` : length}
        beat={4}
        end={<Swap beat={6} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Answered</Tag>} />}
      />
      <Then beat={7} />
      <span className="flex flex-col gap-2">
        <Step icon={UserCheck} tone="go" title="Ready to join" note="Your team takes over" beat={8} end={<StatusPill status="hot" />} />
        <Step icon={UserRound} title="Only looking" note="None of your team’s time" beat={9} end={<StatusPill status="contacted" />} />
      </span>
    </Scene>
  );
}

const PEOPLE = [
  { name: "Ravi Kumar", beat: 1, end: <Tag tone="emerald">Answered</Tag> },
  { name: "Lakshmi P", beat: 2, end: <Tag tone="amber">No answer</Tag> },
  { name: "Imran Shaik", beat: 3, end: <Tag tone="emerald">Answered</Tag> },
  { name: "Manasa Rao", beat: 4, end: <Tag>Do not call</Tag> },
  { name: "Sai Charan", beat: 5, end: <Tag tone="emerald">Answered</Tag> },
  { name: "Anitha Naidu", beat: 6, end: <Tag tone="emerald">Answered</Tag> },
] as const;

/** A list, called from the top. */
export function ListScene() {
  return (
    <Scene label="A list of people is called one after another. Some answer, one does not, and one on the do-not-call list is skipped.">
      <span className="block overflow-hidden rounded-2xl border border-line bg-surface">
        <span className="block px-4 pt-4 text-base text-ink">Open day invitations</span>
        <span className="mx-4 mt-3 block h-1.5 overflow-hidden rounded-full bg-surface-muted">
          <span className="sc-fill block h-full bg-brand" />
        </span>
        <span className="mt-2 block divide-y divide-line px-4">
          {PEOPLE.map(({ name, beat, end }) => (
            <span key={name} className="flex h-12 items-center justify-between gap-3 text-base text-ink">
              {name}
              <Swap beat={beat} from={<span className="text-sm text-ink-faint">Waiting</span>} to={end} />
            </span>
          ))}
        </span>
      </span>
    </Scene>
  );
}

/** A date, a message the day before, a call, an answer. */
export function ReminderScene() {
  return (
    <Scene label="An appointment on Saturday at 10. A WhatsApp message goes the day before, then a call, and the person says they are coming.">
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className="flex justify-between gap-px text-center text-sm text-ink-muted">
          {["Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => (
            <span key={day} className={`flex max-w-11 min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-2 ${day === "Sat" ? "bg-action text-on-action" : ""}`}>
              <span className="text-[length:min(0.875rem,16px)]">{day}</span>
              <span className="text-[length:min(1.125rem,22px)] tabular-nums">{14 + i}</span>
            </span>
          ))}
        </span>
        <span className="mt-3 block text-base text-ink">Check-up, 10:00 am</span>
      </span>
      <Then beat={1} words="The day before" />
      <Step icon={MessageCircle} tone="go" title="A WhatsApp message" beat={3} />
      <Then beat={4} />
      <Step title="Then a call" beat={5} end={<Swap beat={7} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Coming</Tag>} />} />
    </Scene>
  );
}

/** Callers sorted into the stages your team works from. */
export function SortScene() {
  const rows = [
    { name: "Priya Nair", said: "Asked the price", end: <StatusPill status="interested" />, beat: 2 },
    { name: "Karthik Varma", said: "Wants to order now", end: <StatusPill status="hot" />, beat: 4 },
    { name: "Fatima Begum", said: "Only comparing", end: <StatusPill status="contacted" />, beat: 6 },
  ] as const;
  return (
    <Scene label="Three callers, each marked by how interested they are, so your team knows who to call first.">
      <span className="flex flex-col gap-2">
        {rows.map(({ name, said, end, beat }) => (
          <Step key={name} icon={UserRound} title={name} note={said} beat={(beat - 1) as Beat} end={<span className={enters(beat, "sc-pop")}>{end}</span>} />
        ))}
      </span>
      <Then beat={7} />
      <Step icon={Phone} tone="go" title="Your team calls Karthik first" beat={8} />
    </Scene>
  );
}

function Said({ turn, beat }: { turn: CallTurn; beat: Beat }) {
  const agent = turn.who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-end" : "justify-start"} ${enters(beat)}`}>
      <span className={`max-w-[90%] rounded-2xl px-4 py-2.5 ${agent ? "rounded-br-sm bg-brand-soft" : "rounded-bl-sm border border-line bg-surface"}`}>
        <span lang="te" className="block text-base leading-normal text-ink">
          {turn.te}
        </span>
        <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{turn.en}</span>
      </span>
    </span>
  );
}

/** A Telugu conversation, line by line. */
export function TalkScene({ turns = CALL_TURNS.slice(1) }: { turns?: readonly CallTurn[] }) {
  return (
    <Scene label="A caller asks a question in Telugu, the AI agent answers in Telugu, and a visit is noted.">
      <span className="flex flex-col gap-2">
        {turns.map((turn, i) => (
          <Said key={turn.en} turn={turn} beat={(i * 2) as Beat} />
        ))}
      </span>
    </Scene>
  );
}

/** What an owner types is what a caller hears. */
export function TeachScene() {
  return (
    <Scene label="You type a fact, such as your Sunday hours. The next caller who asks is told exactly that.">
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className="block text-sm text-ink-muted">You type it once</span>
        <span className="mt-2 block rounded-lg bg-app px-3 py-2.5 text-base text-ink">
          <span className="sc-type inline-block">Open on Sundays, 10 to 2.</span>
        </span>
      </span>
      <Then beat={3} />
      <span className={`flex justify-start ${enters(4)}`}>
        <span className="rounded-2xl rounded-bl-sm border border-line bg-surface px-4 py-2.5 text-base text-ink">Are you open on Sunday?</span>
      </span>
      <span className={`mt-2 flex items-end justify-end gap-2 ${enters(6)}`}>
        <span className="rounded-2xl rounded-br-sm bg-brand-soft px-4 py-2.5 text-base text-ink">Yes, from 10 to 2.</span>
        <VoiceBubble className="size-10" />
      </span>
    </Scene>
  );
}

/** The caller asks for a person and gets one. */
export function HandoverScene() {
  return (
    <Scene label="A caller asks for a person. The agent puts the call through to your phone and tells you what they want.">
      <Step title="“Can I speak to someone?”" note="On the line with your agent" />
      <Then beat={1} />
      <Step icon={PhoneForwarded} title="Put through to your phone" beat={2} end={<Swap beat={4} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Connected</Tag>} />} />
      <Then beat={5} />
      <Step icon={FileText} tone="go" title="You already know what they want" note="Asked about the fee" beat={6} />
    </Scene>
  );
}

const PLACES = [
  { name: "Google Sheets", mark: "google-sheets.svg" },
  { name: "Your CRM", mark: "hubspot.png" },
  { name: "WhatsApp", mark: "whatsapp.svg" },
] as const;

/** One lead, in every place it is needed. */
export function ToolsScene({ places = PLACES }: { places?: readonly { name: string; mark: string }[] }) {
  return (
    <Scene label="One lead from a call arrives in your sheet, your CRM and on WhatsApp by itself.">
      <Step icon={UserCheck} tone="go" title="Kavya, long-term batch" note="From a call" />
      <Then beat={1} />
      <span className="flex flex-col gap-2">
        {places.map(({ name, mark }, i) => (
          <span key={name} className={`flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 pr-4 ${enters((2 + i) as Beat)}`}>
            <span className="flex size-10 items-center justify-center rounded-full bg-app">
              <img src={`/brand/services/${mark}`} alt="" width={20} height={20} className="size-5 object-contain" />
            </span>
            <span className="flex-1 text-base text-ink">{name}</span>
            <span className={enters((4 + i * 2) as Beat, "sc-pop")}>
              <Tag tone="emerald">Arrived</Tag>
            </span>
          </span>
        ))}
      </span>
    </Scene>
  );
}

/** Who sees a caller's number, by role. */
export function PrivateScene() {
  return (
    <Scene label="Numbers and IDs are hidden in a transcript. Only somebody with the right role sees them, and that look is recorded.">
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className="block text-sm text-ink-muted">Transcript</span>
        <span className="mt-2 block text-base leading-7 text-ink">
          My number is{" "}
          <span className="relative inline-block">
            <span className="tabular-nums">98XXX XX123</span>
            <span className={`absolute -inset-x-1 inset-y-0.5 rounded bg-ink ${enters(2, "sc-draw")} sc-across`} />
          </span>
          , please call me.
        </span>
      </span>
      <Then beat={3} />
      <Step icon={Lock} title="Shown to an owner only" note="And written in the record" beat={4} end={<span className={enters(6, "sc-pop")}><Tag tone="emerald">Recorded</Tag></span>} />
    </Scene>
  );
}

/** The four rules every call keeps, as four small pictures. */
export function RulesScene() {
  const tile = "flex min-w-0 flex-col items-center gap-3 rounded-2xl border border-line bg-surface px-2 py-5 text-center";
  return (
    <Scene label="Four rules on every call: calls only between 9 in the morning and 9 at night, the do-not-call list is checked first, the agent says it is an AI when asked, and recordings are kept at least 90 days.">
      <span className="grid grid-cols-1 gap-2 min-[21rem]:grid-cols-2">
        <span className={tile}>
          <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
            <circle cx="32" cy="32" r="26" className="fill-none stroke-line" strokeWidth="5" />
            <circle cx="32" cy="32" r="26" pathLength="100" className="sc-dial fill-none stroke-brand" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <span className="text-base leading-5 text-ink">9 am to 9 pm</span>
        </span>
        <span className={tile}>
          <span className="flex h-16 flex-col justify-center gap-1.5 text-sm tabular-nums text-ink-muted">
            <span>98XXX XX456</span>
            <span className="relative text-ink">
              98XXX XX123
              <span className={`absolute inset-x-0 top-1/2 h-px bg-chart-danger ${enters(3, "sc-draw")} sc-across`} />
            </span>
            <span>98XXX XX789</span>
          </span>
          <span className="text-base leading-5 text-ink">Do-not-call first</span>
        </span>
        <span className={tile}>
          <span className="flex h-16 w-full flex-col justify-center gap-1.5 text-sm whitespace-nowrap">
            <span className="self-start rounded-xl rounded-bl-sm border border-line px-2 py-1 text-ink">Are you an AI?</span>
            <span className={`self-end rounded-xl rounded-br-sm bg-brand-soft px-2.5 py-1 text-ink ${enters(5)}`}>Yes, I am.</span>
          </span>
          <span className="text-base leading-5 text-ink">Says so when asked</span>
        </span>
        <span className={tile}>
          <span className={`flex h-16 items-center text-4xl tracking-tight tabular-nums text-ink ${enters(7, "sc-pop")}`}>90</span>
          <span className="text-base leading-5 text-ink">Days a recording is kept, at least</span>
        </span>
      </span>
    </Scene>
  );
}

/** Credit in, minutes out: `call` is what one example call used, worked out by the caller. */
export function MinutesScene({ minutes, amount, voice }: { minutes: number; amount: string; voice: string }) {
  return (
    <Scene label={`You add credit. A ${minutes} minute call on the ${voice} voice uses ${amount} of it. A quiet day uses nothing.`}>
      <Step icon={PhoneIncoming} title={`A ${minutes} minute call`} note={`${voice} voice`} />
      <span className="mt-3 block rounded-2xl border border-line bg-surface p-5">
        <span className="block h-2 overflow-hidden rounded-full bg-surface-muted">
          <span className="sc-fill block h-full bg-brand" />
        </span>
        <span className={`mt-5 block text-5xl leading-none tracking-[-0.03em] tabular-nums text-ink ${enters(6, "sc-pop")}`}>{amount}</span>
        <span className={`mt-2 block text-base text-ink-muted ${enters(7)}`}>used from your credit</span>
      </span>
      <Then beat={8} />
      <Step icon={CalendarCheck} title="A quiet day" beat={9} end={<span className="text-base text-ink">Costs nothing</span>} />
    </Scene>
  );
}

/** A service by its own mark, as a step. */
function Service({ name, mark, note, beat, end }: { name: string; mark: ReactNode; note?: string; beat: Beat; end?: ReactNode }) {
  return (
    <span className={`flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 pr-4 ${enters(beat)}`}>
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-5 text-ink">{name}</span>
        {note ? <span className="mt-0.5 block text-sm text-ink-muted">{note}</span> : null}
      </span>
      {end}
    </span>
  );
}

/** One connected service, at the moment it matters: before, during or after a call. */
export function ServiceScene({
  when,
  name,
  mark,
}: {
  when: "leads-in" | "during-the-call" | "after-the-call";
  name: string;
  mark: ReactNode;
}) {
  if (when === "leads-in") {
    return (
      <Scene label={`An enquiry arrives from ${name}. The agent calls the person, who answers, and your team sees how interested they are.`}>
        <Service name={name} mark={mark} note="New enquiry" beat={0} />
        <Then beat={1} />
        <Step title="The agent calls them" beat={2} end={<Swap beat={4} from={<Tag>Ringing</Tag>} to={<Tag tone="emerald">Answered</Tag>} />} />
        <Then beat={5} />
        <Step icon={UserCheck} tone="go" title="On your list" beat={6} end={<StatusPill status="interested" />} />
      </Scene>
    );
  }
  if (when === "during-the-call") {
    return (
      <Scene label={`While the caller is on the line, the agent uses ${name}, and tells the caller it is done.`}>
        <Step title="A caller is on the line" note="With your agent" />
        <Then beat={1} />
        <Service name={name} mark={mark} beat={2} end={<Swap beat={4} from={<Tag>Asking</Tag>} to={<Tag tone="emerald">Done</Tag>} />} />
        <Then beat={5} />
        <Step title="The caller hears it is done" beat={6} />
      </Scene>
    );
  }
  return (
    <Scene label={`The call ends, and what the caller wanted arrives in ${name} by itself.`}>
      <Step title="The call ends" />
      <Then beat={1} />
      <Step icon={UserCheck} tone="go" title="Kavya, long-term batch" note="What she wanted, written down" beat={2} />
      <Then beat={3} />
      <Service name={name} mark={mark} beat={4} end={<span className={enters(6, "sc-pop")}><Tag tone="emerald">Arrived</Tag></span>} />
    </Scene>
  );
}
