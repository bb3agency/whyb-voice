"use client";

/**
 * WHAT PIP FIXED: each mistake once, with the calls that showed it before and since, and after them
 * what it changed with no mistake behind it (`campaigns/improve_fixes.py`). A fix carries the tick
 * only once enough calls went by without the mistake; until then, and when it was heard again, the
 * card says which it is.
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Check, ChevronRight, Clock, Hourglass, ListChecks, Megaphone, MessageSquareQuote, Wrench, type LucideIcon } from "lucide-react";

import { TintCard, turnOf } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { formatCount, formatISTDate } from "@/components/ui";
import { holderImproveHref, holderVersionsHref, type Change, type Fix } from "@/lib/api/accountImprove";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { FixDrawer } from "./FixDrawer";
import { SectionHead, hoursWords } from "./shared";

export const FIXED_TITLE = `${ASSISTANT_NAME} fixed these for you`;
/** One row of cards. */
const FIRST_SHOWN = 3;

const STATE_ICON: Record<Fix["state"], LucideIcon> = { fixed: Check, watching: Hourglass, waiting: Hourglass, back: Wrench };

/** What a card says of a mistake heard again since its fix: whose it is now. */
const BACK_WORDS: Record<NonNullable<Fix["turn"]>, string> = {
  pip: `Heard again. ${ASSISTANT_NAME} is working on it.`,
  team: "Heard again. Our team is looking at it.",
  calls: "Heard again. Watching the next calls.",
  owner: "Heard again. It needs you.",
  owner_chose: "Heard again. You kept your own line.",
};

export function PipFixed({ slug, fixes, changes }: { slug: string; fixes: readonly Fix[]; changes: readonly Change[] }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const count = fixes.length + changes.length;
  if (count === 0) return null;
  const cards = [
    ...fixes.map((fix, at) => <FixCard key={fix.kind} fix={fix} at={at} onOpen={() => setOpen(fix.kind)} />),
    ...changes.map((change, at) => (
      <ChangeCard key={`${change.kind}-${change.holder_id}`} change={change} at={fixes.length + at} slug={slug} />
    )),
  ];
  return (
    <section aria-label={FIXED_TITLE} className="space-y-3">
      <SectionHead
        end={
          count > FIRST_SHOWN ? (
            <button type="button" className={`${TEXT_ACTION} -mr-2 shrink-0`} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `See all ${formatCount(count)}`}
            </button>
          ) : null
        }
      >
        {FIXED_TITLE}
      </SectionHead>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">{all ? cards : cards.slice(0, FIRST_SHOWN)}</ul>
      {open !== null ? <FixDrawer slug={slug} kind={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

/** The whole card opens: its one button lies over it, and its name stays a heading. */
const OVER_THE_CARD = "after:absolute after:inset-0 after:rounded-[1.125rem] after:content-['']";

function FixCard({ fix, at, onOpen }: { fix: Fix; at: number; onOpen: () => void }) {
  return (
    <li className="press relative grid">
      <TintCard
        icon={STATE_ICON[fix.state] ?? Hourglass}
        place={turnOf(at)}
        title={fix.title}
        end={
          <button type="button" aria-haspopup="dialog" aria-label={`Open: ${fix.title}`} className={`shrink-0 text-(--place) ${OVER_THE_CARD}`} onClick={onOpen}>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        }
      >
        <div className="mt-3.5">
          <BeforeSince fix={fix} />
        </div>
      </TintCard>
    </li>
  );
}

/** Calls with the mistake before the fix and since: two bars, each with what it is out of. */
export function BeforeSince({ fix }: { fix: Fix }) {
  return (
    <div className="w-full space-y-1.5 text-meta">
      {fix.before.shown > 0 ? (
        <Bar name="Before" count={fix.before} colour="var(--result-lost)" />
      ) : (
        <p className="text-ink-muted">Found before any call showed it</p>
      )}
      {fix.since.of > 0 ? (
        <Bar name="Since" count={fix.since} colour={fix.state === "back" ? "var(--result-lost)" : "var(--result-won)"} />
      ) : (
        <p className="text-ink-muted">No calls yet to check it on</p>
      )}
      {fix.state === "back" ? <p className="font-semibold text-ink">{BACK_WORDS[fix.turn ?? "calls"]}</p> : null}
    </div>
  );
}

function Bar({ name, count, colour }: { name: string; count: Fix["before"]; colour: string }) {
  const share = count.of > 0 ? (count.shown / count.of) * 100 : 0;
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-11 shrink-0 text-ink-muted">{name}</span>
      <span aria-hidden className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface">
        {/* One call in hundreds is still one: never narrower than it is tall. */}
        {count.shown > 0 ? <span className="block h-full min-w-2.5 rounded-full" style={{ width: `${share}%`, background: colour }} /> : null}
      </span>
      <span className="min-w-15 shrink-0 text-right tabular-nums text-ink">
        <span className="sr-only">calls: </span>
        <b className="font-semibold">{formatCount(count.shown)}</b> of {formatCount(count.of)}
      </span>
    </div>
  );
}

const CHANGES: Record<Change["kind"], { icon: LucideIcon; title: string }> = {
  pip_repair: { icon: ListChecks, title: "Tidied script lines" },
  pip_outcomes: { icon: ListChecks, title: "Said what each step must reach" },
  pip_notices: { icon: Megaphone, title: "Added the call notices" },
  best_hours: { icon: Clock, title: "Set the best calling hours" },
  opening_winner: { icon: MessageSquareQuote, title: "Kept the better opening line" },
};

function ChangeCard({ change, at, slug }: { change: Change; at: number; slug: string }) {
  const { href } = useClientRealm();
  const { icon, title } = CHANGES[change.kind] ?? { icon: Wrench, title: "Changed a script" };
  const holder = { kind: change.holder_kind, id: change.holder_id };
  // Hours and an opening test are put back where they are set; a script change among its versions.
  const to = change.kind === "best_hours" || change.kind === "opening_winner" ? holderImproveHref(slug, holder) : holderVersionsHref(slug, holder);
  return (
    <li className="press relative grid">
      <TintCard
        icon={icon}
        place={turnOf(at)}
        title={title}
        end={
          <Link href={href(to)} aria-label={`Open: ${title}, ${change.holder_name}`} className={`shrink-0 text-(--place) ${OVER_THE_CARD}`}>
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        }
      >
        <Lines>
          {change.holder_name}, {formatISTDate(change.at)}
          {change.detail ? <span className="block text-ink">{change.kind === "best_hours" ? hoursWords(change.detail) : `“${change.detail}”`}</span> : null}
        </Lines>
      </TintCard>
    </li>
  );
}

const Lines = ({ children }: { children: ReactNode }) => <p className="mt-3.5 text-meta text-ink-muted [overflow-wrap:anywhere]">{children}</p>;
