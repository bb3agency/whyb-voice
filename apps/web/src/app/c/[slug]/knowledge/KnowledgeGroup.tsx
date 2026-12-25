"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { formatCount, type NoticeTone } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, type FoldTone } from "../campaigns/FoldSection";

/** What a row says while it holds nothing. */
export const NONE_YET = "None yet";

/** A list's first and last row bring room of their own and a line round them; the row's head and end
 *  already have both. */
export const ROWS_IN_PANEL = "[&>:is(ul,dl)]:-mt-3 [&>:is(ul,dl)]:-mb-2.5 [&>:is(ul,dl)]:border-y-0";

/**
 * One kind of thing the agents were given, as a row that says how much of it there is and opens on its
 * list. A search opens every row it finds something in, for as long as it lasts.
 */
export function Group({
  id,
  title,
  tone,
  icon,
  value,
  chip,
  done,
  hidden,
  searching,
  info,
  children,
}: {
  id: string;
  title: string;
  tone: FoldTone;
  icon: LucideIcon;
  /** How many, or their names. */
  value: ReactNode;
  /** What of it is not reaching the agents. */
  chip?: { tone: NoticeTone; words: string } | null;
  /** It holds something and all of it is in use. */
  done?: boolean;
  /** A search left nothing in this group; the page says so once, not per group. */
  hidden: boolean;
  searching: boolean;
  info?: ReactNode;
  children: ReactNode;
}) {
  if (hidden) return null;
  return (
    <FoldSection
      id={id}
      found={searching}
      title={title}
      tone={tone}
      icon={icon}
      info={info}
      done={done && !chip}
      value={
        <RowValue chip={chip?.words} tone={chip?.tone}>
          {value}
        </RowValue>
      }
    >
      <div className={ROWS_IN_PANEL}>{children}</div>
    </FoldSection>
  );
}

/** One of two lists that share a row. */
export function Part({ title, count, status, children }: { title: string; count: number; status?: ReactNode; children: ReactNode }) {
  return (
    <section className="[&+section]:mt-6">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-body font-semibold text-ink">
          {title}
          {count > 0 ? <span className="ml-2 text-meta font-normal tabular-nums text-ink-muted">{formatCount(count)}</span> : null}
        </h3>
        {status}
      </div>
      <div className={ROWS_IN_PANEL}>{children}</div>
    </section>
  );
}

/** The way to where a list from the business details is written. */
export function EditInDetails() {
  const { session, href } = useClientRealm();
  return (
    <p className="mt-4">
      <Link href={href(`/c/${session.orgSlug}/settings/business`)} className={`${TEXT_ACTION_SM} -mx-2 -my-1.5 touch:-my-3`}>
        Edit in Business details
      </Link>
    </p>
  );
}

/**
 * A row that turns into a form and back: the form opens with the cursor in its first box, and
 * closing it gives focus back to the row's own menu.
 */
export function useRowFocus(editing: boolean) {
  const row = useRef<HTMLLIElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    row.current
      ?.querySelector<HTMLElement>(editing ? "input, textarea" : "[aria-haspopup=menu]")
      ?.focus({ preventScroll: !editing });
  }, [editing]);
  return row;
}

/** A list the search emptied: says so, and offers the way back. */
export function NoMatch({ message, onClear }: { message: string; onClear: () => void }) {
  return (
    <Panel>
      <EmptyState
        variant="filtered"
        align="start"
        className="py-0"
        message={message}
        onClear={onClear}
        clearLabel="Clear the search"
      />
    </Panel>
  );
}
