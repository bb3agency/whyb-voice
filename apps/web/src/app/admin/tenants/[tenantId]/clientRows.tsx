"use client";

/**
 * How one client's tabs are drawn: rows that load when they are first opened, the addresses that
 * open them, and the place in the client's header where a tab puts its own buttons.
 */

import type { LucideIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { PanelBoundary } from "@/app/admin/PanelBoundary";
import { RowOpen } from "@/app/c/[slug]/agents/rowSurface";
import { FoldGroup, FoldSection, NOT_LOADED, openFold, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { PanelSections } from "@/components/console/panel";
import { OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { formatISTDate, istDateStamp, type NoticeTone } from "@/components/ui";
import { useCachedTenant } from "@/lib/api/admin";

import { rowsAt, TENANT_TABS, type TenantTab } from "./tenantSections";

/** How long a row may take to load before a link to it gives up on bringing it into view. */
const LAND_WITHIN_MS = 6000;
const LOOK_EVERY_MS = 100;
/** A row higher than this is behind the console's own bar. */
const UNDER_THE_BAR = 72;
/** Somebody has taken the page over: a late scroll would take it out of their hands. */
const TAKEN_OVER = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

/**
 * Brings `id` into view, and again while what stands over it loads and pushes it down. A row that
 * already starts in the upper half of the window is left where it is, with the tab's figures over it.
 */
function landOn(id: string): () => void {
  const until = Date.now() + LAND_WITHIN_MS;
  let timer = 0;
  const stop = () => {
    window.clearTimeout(timer);
    for (const kind of TAKEN_OVER) window.removeEventListener(kind, stop);
  };
  const look = () => {
    const row = document.getElementById(id);
    if (row) {
      const { top } = row.getBoundingClientRect();
      if (top < UNDER_THE_BAR || top > window.innerHeight / 2) row.scrollIntoView?.({ block: "start" });
    }
    if (Date.now() < until) timer = window.setTimeout(look, LOOK_EVERY_MS);
    else stop();
  };
  for (const kind of TAKEN_OVER) window.addEventListener(kind, stop, { passive: true });
  timer = window.setTimeout(look, 0);
  return stop;
}

/**
 * This client's name, for a dialog that changes something of theirs: on a phone it covers the header
 * that says whose page this is. The layout has read it; without it the words still stand.
 */
export function useClientName(tenantId: string): string {
  return useCachedTenant(tenantId).data?.name ?? "this client";
}

/** The rows the page's address asked for, drawn open from the start. */
const AskedRows = createContext<readonly string[]>([]);

/**
 * One tab. `at` is the address it was opened on (`/spend`), whose rows stand open and in view.
 *
 * A link to another row of the same tab is taken here, before the router sees it: following it would
 * draw the tab again and drop what is typed in its other rows. On `window`, because the console's
 * `LeaveGuard` listens on the document and would ask about words that are not going anywhere.
 */
export function ClientTab({
  tenantId,
  tab: label,
  at,
  opens,
  children,
}: {
  tenantId: string;
  tab: string;
  at: string;
  /** In place of the address's own rows, where the client's state decides which it is about. */
  opens?: readonly string[];
  children: ReactNode;
}) {
  const tab = TENANT_TABS.find((each) => each.label === label) as TenantTab;
  // `?focus=` names a row by itself: the bell and the emails send it.
  const focus = useSearchParams()?.get("focus") ?? null;
  const [asked] = useState(() => (focus ? [focus] : (opens ?? tab.items.find((item) => item.path === at)?.opens ?? [])));
  const landing = useRef<(() => void) | null>(null);

  useEffect(() => {
    const show = (rows: readonly string[]) => {
      landing.current?.();
      rows.forEach(openFold);
      landing.current = rows[0] ? landOn(rows[0]) : null;
    };
    const named = window.location.hash.slice(1);
    show(named ? [named] : asked);

    const take = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      // The tabs themselves lead to a tab with every row folded.
      if (!(link instanceof HTMLAnchorElement) || link.target || link.closest("[data-client-tabs]")) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin) return;
      const own = rowsAt(tab, tenantId, to.pathname);
      if (own === null) return;
      const one = to.hash.slice(1) || to.searchParams.get("focus");
      const rows = one ? [one] : own;
      event.preventDefault();
      window.history.pushState(null, "", `${window.location.pathname}${to.search}#${rows[0]}`);
      show(rows);
    };
    window.addEventListener("click", take, true);
    return () => {
      window.removeEventListener("click", take, true);
      landing.current?.();
    };
  }, [asked, tab, tenantId]);

  return (
    <AskedRows.Provider value={asked}>
      <div className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem) pb-12">{children}</div>
    </AskedRows.Provider>
  );
}

/** One card of rows. A row that meets a value it does not know must not take the others with it. */
export function ClientRows({ children }: { children: ReactNode }) {
  return (
    <div className={OPEN_ALL_UNDER}>
      <FoldGroup rows className="sm:[&>[data-fold-row]>div>h2]:min-w-52">
        {Children.map(children, (row) => (
          <PanelBoundary title="This part">{row}</PanelBoundary>
        ))}
      </FoldGroup>
    </div>
  );
}

/**
 * What a row holds. Nothing until it is first opened, because each part makes its own reads; then it
 * stays, folded or not, so nothing typed in it is lost.
 *
 * `FoldSection` hides its body and tells nobody, so the attribute is watched.
 */
function WhenOpened({ from, children }: { from: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(from);
  const [drawn, setDrawn] = useState(from);
  useEffect(() => {
    const fold = box.current?.parentElement;
    if (!fold) return;
    const read = () => {
      setOpen(!fold.hidden);
      if (!fold.hidden) setDrawn(true);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(fold, { attributes: true, attributeFilter: ["hidden"] });
    return () => watch.disconnect();
  }, []);
  // `RowOpen` is what keeps a folded row's fields from the assistant (`useRowSurface`).
  return <div ref={box}>{drawn ? <RowOpen.Provider value={open}>{children}</RowOpen.Provider> : null}</div>;
}

/** A part that folds inside a row is one more line of it: the room round it is the row's. */
const FOLDING_PARTS =
  "[&_[data-slot=disclosure-row]>summary]:px-0 [&_[data-slot=disclosure-row]>summary]:py-0 [&_[data-slot=disclosure-row]>div]:px-0 [&_[data-slot=disclosure-row]>div]:pt-3 [&_[data-slot=disclosure-row]>div]:pb-0 [&_h3_[role=button]]:text-body [&_h3_[role=button]]:font-semibold";

/** The parts of one row, a hairline between them. The row is their one box, so none draws its own. */
export function RowParts({ children }: { children: ReactNode }) {
  return (
    <RowBody className={FOLDING_PARTS}>
      <PanelSections className="*:empty:hidden">{children}</PanelSections>
    </RowBody>
  );
}

/** One line at the head of a row's body: a sentence the row's own line has no room for, and its buttons. */
export function RowTop({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 max-w-[80ch] flex-1 basis-64 text-body text-ink-muted [&_b]:font-semibold [&_b]:text-ink">{children}</div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * One subject of the tab: its name, what it holds now, and what waits on us or stops something, which
 * is said on the folded line in the colour of how bad it is and never only inside.
 */
export function ClientRow({
  id,
  title,
  tone,
  icon,
  value,
  chip,
  chipTone,
  failed = false,
  done = false,
  owed = false,
  action,
  hint,
  info,
  children,
}: {
  id: string;
  title: string;
  tone: FoldTone;
  icon: LucideIcon;
  /** From a read already made. Nothing while it loads. */
  value?: ReactNode;
  chip?: string | null;
  chipTone?: NoticeTone;
  /** The read behind the line failed: the reason and Try again are inside. */
  failed?: boolean;
  done?: boolean;
  /** Our own next act is in it, so it stands open once that is known. */
  owed?: boolean;
  /** The one button in reach while it is folded. It is in the body too, where a phone has room for it. */
  action?: ReactNode;
  hint?: ReactNode;
  info?: ReactNode;
  children: ReactNode;
}) {
  const asked = useContext(AskedRows).includes(id);
  return (
    <FoldSection
      id={id}
      title={title}
      tone={tone}
      icon={icon}
      value={
        <RowValue chip={failed ? NOT_LOADED() : chip} tone={failed ? "warn" : chipTone}>
          {failed ? null : value}
        </RowValue>
      }
      done={done && !failed}
      action={action ? <span className="max-sm:hidden">{action}</span> : undefined}
      hint={hint}
      info={info}
      defaultOpen={asked || undefined}
      reveal={owed ? 1 : 0}
    >
      <WhenOpened from={asked}>
        <PanelBoundary title={title}>{children}</PanelBoundary>
      </WhenOpened>
    </FoldSection>
  );
}

/** "15 Dec" on a folded row, and "15 Dec 2025" for another year's. */
export function shortDay(instant: string): string {
  const year = istDateStamp(new Date()).slice(0, 4);
  return (formatISTDate(instant) ?? "").replace(` ${year}`, "");
}

/** Where the client's header leaves room for the open tab's own buttons; null until it is drawn. */
export const HeaderSlot = createContext<HTMLElement | null | undefined>(undefined);

/** A tab's buttons, in the client's header. Outside one (a test, a tab alone) they stand where they are. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlot);
  if (slot === undefined) return <div className="flex flex-wrap gap-2">{children}</div>;
  return slot && createPortal(children, slot);
}
