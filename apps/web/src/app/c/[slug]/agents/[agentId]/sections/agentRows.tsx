"use client";

/**
 * HOW THE AGENT PAGE'S ROWS OPEN: from an address, from a link on the page itself, and what a row
 * holds while it is shut.
 */

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { SentenceList } from "@/components/callSentence";
import { Panel, PanelSections } from "@/components/console/panel";

import { openFold } from "../../../campaigns/FoldSection";
import { RowOpen } from "../../rowSurface";
import { ROW_ID, rowFor, type AgentRow } from "./agentSections";

const SECTION_PARAM = "section";

/** How long a place in a row may take to be drawn before a link to it gives up on scrolling there. */
const LAND_WITHIN_MS = 8000;
const LOOK_EVERY_MS = 80;
/** It has landed once nothing over it has moved it for this long. */
const STILL_FOR_MS = 800;

/** Somebody has taken the page over: a late scroll would take it out of their hands. */
const TAKEN_OVER = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

/**
 * Scrolls to `id` once it is on the page, and again while the parts above it load and push it down:
 * the row's code and its reads arrive after the row is opened.
 */
function landOn(id: string, row: string): () => void {
  const until = Date.now() + LAND_WITHIN_MS;
  let at: number | null = null;
  let stillSince = 0;
  let timer = 0;
  const stop = () => {
    window.clearTimeout(timer);
    for (const kind of TAKEN_OVER) window.removeEventListener(kind, stop);
  };
  const look = () => {
    const place = document.getElementById(id);
    const loading = document.getElementById(row)?.querySelector("[data-waiting]") != null;
    if (place && !place.closest("[hidden]")) {
      // A panel that folds opens on the address's anchor, and hears of it only as `hashchange`.
      if (at === null && window.location.hash === `#${id}`) window.dispatchEvent(new Event("hashchange"));
      const top = place.getBoundingClientRect().top;
      if (at === null || Math.abs(top - at) > 1) {
        place.scrollIntoView?.({ block: "start" });
        at = place.getBoundingClientRect().top;
        stillSince = Date.now();
      } else if (!loading && Date.now() - stillSince > STILL_FOR_MS) return stop();
    }
    if (Date.now() < until) timer = window.setTimeout(look, LOOK_EVERY_MS);
    else stop();
  };
  for (const kind of TAKEN_OVER) window.addEventListener(kind, stop, { passive: true });
  timer = window.setTimeout(look, 0);
  return stop;
}

/**
 * Opens the row an address names and brings it into view: on arrival, on Back, and from every link
 * that names one while this page is open. Those presses are taken here, on the document because Pip's
 * panel and a menu have such links too: the router would answer them with a scroll to the top, and
 * says nothing at all when the address already names the row, which may have been folded since.
 */
export function useRowAddress(): void {
  const section = useSearchParams().get(SECTION_PARAM);
  const landing = useRef<(() => void) | null>(null);
  const shown = useRef<string | null>(null);

  const show = useCallback((asked: string | null, anchor: string) => {
    const row = rowFor(asked, anchor);
    if (row === null) return;
    landing.current?.();
    openFold(ROW_ID[row]);
    landing.current = landOn(anchor || ROW_ID[row], ROW_ID[row]);
  }, []);
  useEffect(
    () => () => {
      landing.current?.();
      shown.current = null;
    },
    [],
  );

  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    const address = `${section ?? ""}#${anchor}`;
    // The tour takes its own word out of the address; the row it was opened on is still the same.
    if (shown.current !== null && (shown.current === address || (!anchor && shown.current.startsWith(address)))) return;
    shown.current = address;
    show(section, anchor);
  }, [section, show]);

  useEffect(() => {
    const take = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target) return;
      const to = new URL(link.href, window.location.href);
      const asked = to.searchParams.get(SECTION_PARAM);
      const anchor = to.hash.slice(1);
      if (to.origin !== window.location.origin || to.pathname !== window.location.pathname || rowFor(asked, anchor) === null) return;
      event.preventDefault();
      shown.current = `${asked ?? ""}#${anchor}`;
      window.history.pushState(null, "", `${to.pathname}${to.search}${to.hash}`);
      show(asked, anchor);
    };
    // Capture: before `next/link` sees the press.
    document.addEventListener("click", take, true);
    return () => document.removeEventListener("click", take, true);
  }, [show]);
}

/**
 * What stands inside a row. Nothing until the row is first opened, because each part makes its own
 * reads and loads its own code; then it stays, folded or not, so nothing typed in it is lost.
 *
 * `FoldSection` hides its body and tells nobody, so the attribute is watched.
 */
export function RowBody({
  row,
  onOpen,
  children,
}: {
  row: AgentRow;
  onOpen: (row: AgentRow, open: boolean) => void;
  children: () => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const fold = box.current?.parentElement;
    if (!fold) return;
    const read = () => {
      setOpen(!fold.hidden);
      if (!fold.hidden) setDrawn(true);
      onOpen(row, !fold.hidden);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(fold, { attributes: true, attributeFilter: ["hidden"] });
    return () => watch.disconnect();
  }, [row, onOpen]);
  return (
    <div ref={box}>{drawn ? <RowOpen.Provider value={open}>{children()}</RowOpen.Provider> : null}</div>
  );
}

/** A part that folds is one more line of the row: the room round it is the row's, its name as large as its neighbours'. */
const FOLDING_PARTS =
  "[&_[data-slot=disclosure-row]>summary]:px-0 [&_[data-slot=disclosure-row]>summary]:py-0 [&_[data-slot=disclosure-row]>div]:px-0 [&_[data-slot=disclosure-row]>div]:pt-3 [&_[data-slot=disclosure-row]>div]:pb-0 [&_h3_[role=button]]:text-body [&_h3_[role=button]]:font-semibold";

/** The parts of one row, a hairline between them. The row is their one box, so none draws its own. */
export function RowParts({ children }: { children: ReactNode }) {
  return (
    <Panel className={`rounded-none! border-0! bg-transparent! p-0! ${FOLDING_PARTS}`}>
      <PanelSections className="*:empty:hidden">{children}</PanelSections>
    </Panel>
  );
}

/** The parts of one row as cards of their own: the row's room is the page's colour, so they stand apart. */
export function RowCards({ children }: { children: ReactNode }) {
  return <div className="-mx-(--panel-x) -my-(--panel-y) space-y-3 rounded-b-[inherit] bg-app p-3 sm:p-4">{children}</div>;
}

/** A card of sentences, with the name a screen reader finds it by: its rows say what it holds. */
export function SentenceCard({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h3 className="sr-only">{title}</h3>
      <SentenceList>{children}</SentenceList>
    </section>
  );
}
