"use client";

import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";

import { TipAlign } from "@/components/console/infoTip";
import { PlaceTile, type PlaceBadge } from "@/components/console/placeMark";

/** The places in the shell's page top that a screen fills. */
type Slots = { back: HTMLElement | null; name: HTMLElement | null; mark: HTMLElement | null; status: HTMLElement | null; summary: HTMLElement | null; actions: HTMLElement | null };
type Frame = { on: boolean; slots: Slots; setTitle: (title: string | null, control?: boolean, back?: boolean) => void };

const FrameContext = createContext<Frame | null>(null);

// `useLayoutEffect` warns while the server renders; nothing has to run there.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const GRID = "mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3";
/** A long name wraps beside its mark, never under it, and a state that does not fit goes under the
 *  name. Stretched, so one line stands level with the mark and five begin at its top. */
const NAMED = "flex min-w-0 items-stretch gap-3";
const NAME_LINE = "flex min-w-0 flex-wrap content-center items-center gap-x-3 gap-y-1.5";
const STATUS = "flex flex-wrap items-center gap-2";
/** The size of a page's name, for a name that is edited in place too. */
// `!` because the bare `h1` rule in `globals.css` sets the headings' weight outside every layer.
export const PAGE_NAME = "text-page font-medium! max-sm:text-[1.5rem]";
// One size for every page's name, on a phone too: beside a neighbour tab a smaller one looked like a mistake.
const TITLE = "min-w-0 text-page font-medium! text-ink [overflow-wrap:anywhere]";
const SUMMARY = "mt-1 max-w-[80ch] text-body text-ink-muted [text-wrap:pretty] [&_b]:whitespace-nowrap [&_b]:font-semibold [&_b]:text-ink [&_strong]:font-semibold [&_strong]:text-ink";
// On a phone the actions go under the sentence at full width, where the thumb is. `flex-auto`, so a
// button that does not fit beside its neighbour takes the next line rather than breaking its words.
const ACTIONS = "flex w-full flex-wrap items-center gap-2 sm:w-auto sm:pt-0.5 [&>*]:max-sm:flex-auto";
const BACK =
  "press inline-flex max-w-full items-center gap-1.5 rounded-sm text-left text-meta text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";
/** A line of its own above the title, so the actions stand level with the title and not with it. */
const BACK_LINE = "-mb-1.5 min-w-0 max-w-full basis-full empty:hidden touch:-mb-3 touch:-mt-3";

/**
 * THE TOP OF A CONVERTED PAGE, drawn by the shell: the one `h1`, with empty places for the
 * screen's sentence and its main action.
 *
 * The shell owns it rather than the screen because a screen has many ways to end early (still
 * loading, refused, not found) and each would otherwise lose the page's name.
 *
 * Always mounted, with `on` false where a page says its own name (the first agent's guide): then it
 * draws nothing and `PageTop` inside it draws nothing. Keeping one tree also means crossing into such
 * a page does not remount it.
 */
export function PageTopFrame({
  title,
  on,
  badge,
  level = 1,
  back: home,
  tabs,
  children,
}: {
  title: string;
  on: boolean;
  /** The part of the console this is. It stands beside the menu's own word for the page and not beside
   *  a record's name, which is not a part of anything. */
  badge?: PlaceBadge;
  /** 2 under a record whose own name is the document's `h1` (one client in the admin console). */
  level?: 1 | 2;
  /** The way back to the page this one is a row or a button of, where the screen gives none itself. */
  back?: { href: string; label: string };
  /** The pages beside this one, under its name (`PlaceTabs`). */
  tabs?: ReactNode;
  children: ReactNode;
}) {
  const Heading = level === 2 ? "h2" : "h1";
  const [own, setOwn] = useState<{ title: string | null; control: boolean; back: boolean }>({ title: null, control: false, back: false });
  const [name, setName] = useState<HTMLElement | null>(null);
  const [back, setBack] = useState<HTMLElement | null>(null);
  const [mark, setMark] = useState<HTMLElement | null>(null);
  const [status, setStatus] = useState<HTMLElement | null>(null);
  const [summary, setSummary] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const frame = useMemo<Frame>(
    () => ({
      on,
      slots: { back, name, mark, status, summary, actions },
      setTitle: (next, control = false, way = false) => setOwn({ title: next, control, back: way }),
    }),
    [on, back, name, mark, status, summary, actions],
  );
  return (
    <FrameContext.Provider value={frame}>
      {on ? (
        <header data-slot="page-top" className={GRID}>
          {/* Before the screen's own, so the browser counts neither as inside the other. */}
          {home && !own.back ? <div className={BACK_LINE}><Back {...home} /></div> : null}
          <div ref={setBack} className={BACK_LINE} />
          {/* The name stands level with its tile, and at its top once a sentence follows it. */}
          <div className="flex min-w-0 flex-1 basis-72 items-center gap-3.5 has-[[data-slot=page-sentence]>*]:items-start">
            {badge && own.title === null && !own.control ? <PlaceTile {...badge} /> : null}
            <div className="min-w-0 flex-1">
            <div className={NAMED}>
              <div ref={setMark} className="flex items-start empty:hidden" />
              <div className={NAME_LINE}>
                <Heading className={TITLE}>
                  <span ref={setName} className="contents" />
                  {own.control ? null : (own.title ?? title)}
                </Heading>
                <div ref={setStatus} className={`${STATUS} empty:hidden`} />
              </div>
            </div>
            <div ref={setSummary} data-slot="page-sentence" className="empty:hidden" />
            </div>
          </div>
          <div ref={setActions} className={`${ACTIONS} empty:hidden`} />
        </header>
      ) : null}
      {/* In a fragment of its own: beside the header the page arrives as a lazy server chunk in a
          list, and React checked the keys of what it resolved to ("Each child in a list"). */}
      {on ? tabs : null}
      <>{children}</>
    </FrameContext.Provider>
  );
}

/** True where a shell already prints the page's `h1`, so a screen drawn in the page's place says its own as an `h2`. */
export function useUnderPageTop(): boolean {
  return useContext(FrameContext)?.on === true;
}

export type PageTopProps = {
  /** A record's own name ("Asha", "+91 98765 43210"). Omit it and the menu's word for the screen stands. */
  title?: string;
  /** The record's name where it can be edited in place (`InlineEdit`), drawn instead of `title`. */
  titleControl?: ReactNode;
  /** An agent's own mark before its name (`AgentMark size="lg"`). Nothing else. */
  mark?: ReactNode;
  /** ONE sentence saying what matters now, with the figures in `<b>`. Only what the screen has read. */
  summary?: ReactNode;
  /**
   * The sentence is on its way: hold its place, so the page does not jump when it lands. `true` holds
   * one line. A sentence that can take two is held by words of its usual length ("3 clients wait for
   * a number. The oldest has waited 2 days."), never read out: they wrap where it will. With a
   * `summary` they stand for what is still to follow it.
   */
  summaryPending?: boolean | string;
  /** A state or two beside the title: `StatusPill`. */
  status?: ReactNode;
  /** The screen's one main action, and at most a quiet second. */
  actions?: ReactNode;
  back?: { href: string; label: string } | { onClick: () => void; label: string };
};

/**
 * What a screen says in its page top. Render it once, anywhere in the screen (first is best).
 *
 * Inside a shell it fills the shell's places and draws nothing where it stands. Outside one (an
 * account page, a public page) it draws the whole top itself, and then `title` is required.
 */
export function PageTop(props: PageTopProps) {
  const frame = useContext(FrameContext);
  const setTitle = frame?.setTitle;
  const title = props.title ?? null;
  const control = props.titleControl != null;
  const goesBack = props.back != null;
  useBrowserLayoutEffect(() => {
    if (!setTitle) return;
    setTitle(title, control, goesBack);
    return () => setTitle(null);
  }, [setTitle, title, control, goesBack]);

  const back = props.back ? <Back {...props.back} /> : null;
  const held =
    typeof props.summaryPending === "string" ? (
      <>
        <span className="sr-only">Loading</span>
        <span
          aria-hidden
          // Forced colours paint transparent words, and these are no real figures.
          className="animate-pulse select-none rounded bg-ink/[0.06] box-decoration-clone text-transparent motion-reduce:animate-none forced-colors:invisible print:invisible"
        >
          {props.summaryPending}
        </span>
      </>
    ) : null;
  const line = held ? (
    <p className={SUMMARY}>
      {props.summary} {held}
    </p>
  ) : props.summary ? (
    <p className={SUMMARY}>{props.summary}</p>
  ) : props.summaryPending ? (
    <p className={SUMMARY}>
      <span className="sr-only">Loading</span>
      <span
        aria-hidden
        className="inline-block h-3.5 w-72 max-w-full animate-pulse rounded bg-ink/[0.06] align-middle motion-reduce:animate-none"
      />
    </p>
  ) : null;
  const summary = line ? <TipAlign.Provider value="start">{line}</TipAlign.Provider> : null;

  if (frame) {
    if (!frame.on) return null;
    const { slots } = frame;
    return (
      <>
        {back && slots.back ? createPortal(back, slots.back) : null}
        {props.titleControl && slots.name ? createPortal(props.titleControl, slots.name) : null}
        {props.mark && slots.mark ? createPortal(props.mark, slots.mark) : null}
        {props.status && slots.status ? createPortal(props.status, slots.status) : null}
        {summary && slots.summary ? createPortal(summary, slots.summary) : null}
        {props.actions && slots.actions ? createPortal(props.actions, slots.actions) : null}
      </>
    );
  }
  // A div, not a header: outside a shell nothing says it is inside `main`, and a second banner is
  // a landmark error.
  return (
    <div data-slot="page-top" className={GRID}>
      {back ? <div className={BACK_LINE}>{back}</div> : null}
      <div className="min-w-0 flex-1 basis-72">
        <div className={NAMED}>
          {props.title && props.mark ? <div className="flex items-start">{props.mark}</div> : null}
          <div className={NAME_LINE}>
            {props.title ? <h1 className={TITLE}>{props.titleControl ?? props.title}</h1> : null}
            {props.status ? <div className={STATUS}>{props.status}</div> : null}
          </div>
        </div>
        {summary}
      </div>
      {props.actions ? <div className={ACTIONS}>{props.actions}</div> : null}
    </div>
  );
}

function Back(back: NonNullable<PageTopProps["back"]>) {
  const inside = (
    <>
      <ArrowLeft aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 max-sm:truncate sm:[overflow-wrap:anywhere]">{back.label}</span>
    </>
  );
  return "href" in back ? (
    <Link href={back.href} data-way-back="" className={BACK}>
      {inside}
    </Link>
  ) : (
    <button type="button" onClick={back.onClick} className={BACK}>
      {inside}
    </button>
  );
}
