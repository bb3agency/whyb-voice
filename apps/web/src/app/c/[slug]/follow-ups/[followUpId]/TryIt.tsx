"use client";

import { Bell, CircleDot, Clock, Eye, MessageCircle, Phone, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { Combobox } from "@/components/arc/combobox";
import { Drawer } from "@/components/console/drawer";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatPhone } from "@/components/ui";
import { useFollowUpPeople, useTryFollowUp, type FollowUpTry, type TryStep } from "@/lib/api/followUpPeople";
import { useFind } from "@/lib/api/leadNotes";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { listWords, whenSentence } from "@/lib/dayWords";
import { scriptLang } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";
import type { OwnWords } from "@/lib/ownWords";
import { useNow } from "@/lib/useNow";

import { exitWords } from "../followUpCopy";

interface Who {
  leadId: string;
  name: string;
}

const WHY_NOT: Record<NonNullable<TryStep["why_not"]>, string> = {
  do_not_call: "On do-not-call",
  no_permission: "They said no to calls",
  permission_over: "The days you may call them are over",
  not_agreed: "They have not agreed to WhatsApp",
  not_connected: "WhatsApp is not connected",
  not_approved: "The message is not approved",
  already_had: "They had this message before",
  never_open: "No calling hours are open",
  too_late: "The Follow-up is over by then",
  no_date: "No date is on file for them",
  off_for_now: "It is switched off for now",
};
const MOVED: Record<NonNullable<TryStep["moved"]>, string> = {
  their_time: "after the time they named",
  quiet: "a while after they last heard from you",
  hours: "when your hours open",
};

function startsNot(why: NonNullable<FollowUpTry["starts_not"]>, own: OwnWords): string {
  switch (why) {
    case "already_in":
      return "They are in it now. This is how it goes from its start.";
    case "not_again":
      return "They went through it before, so it would not start again.";
    case "not_matched":
      return `It is not for ${own.people} like this one, so it would not start.`;
    case "with_colleague":
      return "A colleague has them, so it would not start.";
    case "a_campaigns":
      return "The form they filled in belongs to a campaign, which calls them itself. This would not start.";
    case "stands_in_the_way":
      return `It would not start now: they wait for something else${own.takesBookings ? ` (a call, ${own.aBooking})` : ""}, or have not agreed to WhatsApp.`;
  }
}

/** What this would do to one real person: dates and exact words. The server only works it out. */
export function TryIt({ followUpId, hasDraft }: { followUpId: string; hasDraft: boolean }) {
  const own = useOwnWords();
  const session = useClientSession();
  const [who, setWho] = useState<Who | null>(null);
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  // Somebody to begin with: the next person of the account, who is real and on file.
  const next = useFollowUpPeople(session, { view: "next" }).data?.pages[0]?.items.find((person) => person.lead_id !== null);
  const first: Who | null = next?.lead_id ? { leadId: next.lead_id, name: next.name ?? formatPhone(next.phone_e164) } : null;
  const chosen = who ?? first;
  const term = typed.trim();
  const found = useFind(session, term.length >= 2 ? term : "");
  const people = term.length >= 2 && found.data ? found.data.people.map((person) => ({ leadId: person.lead_id, name: person.name?.trim() || `Number ending ${person.phone_last4}` })) : [];
  const options = [...new Map([...(term ? people : []), ...(chosen ? [chosen] : [])].map((person) => [person.leadId, person])).values()];
  return (
    <TintCard icon={Eye} place="sea" title="Try it on one person">
      <p className="mt-2.5 text-body text-ink">See the dates and the exact words they would get. Nothing is sent.</p>
      <div className="mt-3 space-y-3">
        <Combobox
          label={own.Person}
          options={options.map((person) => ({ value: person.leadId, label: person.name }))}
          value={chosen?.leadId ?? null}
          onChange={(leadId) => setWho(options.find((person) => person.leadId === leadId) ?? null)}
          onQueryChange={setTyped}
          loading={found.isFetching}
          placeholder="Name or number"
          emptyText={(query) => (query.trim().length < 2 ? "Type a name or a number" : found.error || !found.data ? "The search did not answer. Try again." : `Nobody matches “${query}”`)}
        />
        <button type="button" className={SECONDARY_BUTTON} disabled={!chosen} onClick={() => setOpen(true)}>
          Show me
        </button>
      </div>
      {open && chosen ? <Shown followUpId={followUpId} who={chosen} hasDraft={hasDraft} onClose={() => setOpen(false)} /> : null}
    </TintCard>
  );
}

const KIND_ICON: Record<string, LucideIcon> = { call: Phone, whatsapp: MessageCircle, tell_team: Bell, wait: Clock };

function Shown({ followUpId, who, hasDraft, onClose }: { followUpId: string; who: Who; hasDraft: boolean; onClose: () => void }) {
  const own = useOwnWords();
  const now = useNow();
  const read = useTryFollowUp(useClientSession(), followUpId, who.leadId);
  return (
    <Drawer open onClose={onClose} title={`What ${who.name} would get`} width="md">
      {read.data ? (
        <div className="space-y-4">
          <p className="text-body text-ink-muted">
            {hasDraft ? "If it started now, with the changes not published yet. Nothing is sent." : "If it started now. Nothing is sent."}
          </p>
          {read.data.starts_not ? <p className="rounded-md bg-warn-soft px-3 py-2 text-body text-ink">{startsNot(read.data.starts_not, own)}</p> : null}
          {read.data.steps.length === 0 ? (
            <p className="text-body text-ink">Nothing would go out to them.</p>
          ) : (
            <ol aria-label={`What ${who.name} would get`} className="space-y-4">
              {read.data.steps.map((step) => (
                <Step key={step.step_id} step={step} now={now} />
              ))}
            </ol>
          )}
        </div>
      ) : read.error ? (
        <ProblemNotice what="It could not be worked out." error={read.error} onRetry={() => void read.refetch()} />
      ) : (
        <Skeleton rows={5} label="Working out the dates" />
      )}
    </Drawer>
  );
}

function Step({ step, now }: { step: TryStep; now: number }) {
  const Icon = lookup(KIND_ICON, step.kind) ?? CircleDot;
  const when = whenSentence(step.at, now);
  return (
    <li className="flex gap-3">
      <span aria-hidden data-place="sea" className={`grid size-8 shrink-0 place-items-center rounded-full ${step.why_not ? "bg-chip-neutral text-ink-muted" : "bg-(--place-tint) text-(--place)"}`}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        {step.after_exit ? <p className="text-meta font-semibold text-ink-muted">{`If: ${exitWords(step.after_exit).toLowerCase()}`}</p> : null}
        <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{step.line}</p>
        {step.why_not ? (
          <p className="text-body text-warn">{`Would not go out. ${WHY_NOT[step.why_not]}.`}</p>
        ) : (
          <p className="text-body text-ink-muted">{`${when.replace(/^./, (letter) => letter.toUpperCase())}${step.moved ? `, ${MOVED[step.moved]}` : ""}`}</p>
        )}
        {step.tries.length > 0 ? <p className="text-body text-ink-muted">{`If nobody picks up: ${listWords(step.tries.map((at) => whenSentence(at, now)))}`}</p> : null}
        {step.words && !step.why_not ? (
          <blockquote lang={scriptLang(step.words)} className="mt-2 whitespace-pre-line rounded-md bg-ink/[0.04] px-3 py-2 text-body text-ink [overflow-wrap:anywhere]">
            {step.words}
          </blockquote>
        ) : null}
      </div>
    </li>
  );
}
