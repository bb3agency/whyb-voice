"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CircleHelp, Rocket, UserRound } from "lucide-react";

import { AgentRoster } from "@/components/console/agentMark";
import { PageTop, PageTopFrame, type PageTopProps } from "@/components/console/pageTop";
import type { PlaceBadge } from "@/components/console/placeMark";
import { PageColumns, Panel } from "@/components/console/panel";
import { RouteLoading } from "@/components/console/routeLoading";
import { useAgents } from "@/lib/api/agents";
import { useCallbacks } from "@/lib/api/callbacks";
import { useClientRealm } from "@/lib/api/session";
import { useTeachQuestions } from "@/lib/api/teachQuestions";
import { useOwnWords } from "@/lib/api/ownWords";
import { ownWordsOf, type OwnWords } from "@/lib/ownWords";
import { clientNavigation, inAccountWords, type NavItem } from "@/lib/clientNav";
import { clientPageHeading, clientPageTitle } from "@/lib/clientPageTitle";
import { isFirstAgentGuide } from "@/lib/firstAgentGuide";
import { lookup } from "@/lib/lookup";
import { useLook } from "@/lib/look";
import { placeOf } from "@/lib/places";
import { placeOnScreen, type PlaceOnScreen } from "@/lib/placeTabs";
import { useTabTitle } from "@/lib/tabTitle";
import { say } from "@/lib/words/say";

import { currentItem } from "./ClientSidebar";
import { PlaceTabs } from "./PlaceTabs";

/** The page top over every screen of the console, and the account's agents for their marks. */
export function ClientPageTop({ slug, children }: { slug: string; children: ReactNode }) {
  const pathname = usePathname();
  const own = useOwnWords();
  const title = clientPageTitle(slug, pathname, own);
  useTabTitle(recordTabTitle(addressWords(pathname).slice(3), own) ?? title);
  const look = useLook() !== undefined;
  const { href } = useClientRealm();
  const place = placeOnScreen(inAccountWords(clientNavigation(slug), slug, own), pathname);
  // A page under a screen (one call) leads back to its own list, which it says itself.
  const atScreen = place?.current === pathname.replace(/\/$/, "");
  return (
    // The first agent's guide says its own name (`OnboardingStage`).
    <PageTopFrame
      on={look && !isFirstAgentGuide(pathname)}
      title={clientPageHeading(slug, pathname, own)}
      badge={clientPlace(slug, pathname)}
      back={place && !place.tabs && place.current !== place.home && atScreen ? { href: href(place.home), label: place.heading } : undefined}
      tabs={place?.tabs && !place.ownRow ? <PlaceRow place={place} slug={slug} /> : null}
    >
      {children}
    </PageTopFrame>
  );
}

/** Screens the menu does not list (`UNLISTED` in `clientPageTitle`), by the word after the slug. */
const UNLISTED_ICONS: Readonly<Record<string, NavItem["icon"]>> = { "go-live": Rocket, help: CircleHelp, account: UserRound };

/**
 * The part of the console an address is, with the menu's icon for it: the entry's own over each of its
 * tabs, so the tile does not change under the one heading. Undefined where no screen is.
 */
export function clientPlace(slug: string, pathname: string): PlaceBadge | undefined {
  const groups = clientNavigation(slug);
  const place = placeOnScreen(groups, pathname);
  const at = place?.tabs ? place.home : pathname;
  const icon = lookup(UNLISTED_ICONS, addressWords(at)[3] ?? "") ?? currentItem(groups, at)?.icon;
  return icon && { place: placeOf(at), icon };
}

/** The pages of one entry. Two entries say how many wait under a tab, a read that tab's own page makes too. */
function PlaceRow({ place, slug }: { place: PlaceOnScreen; slug: string }) {
  if (place.home === `/c/${slug}/calls`) return <CallsRow place={place} slug={slug} />;
  if (place.home === `/c/${slug}/performance`) return <PerformanceRow place={place} slug={slug} />;
  return <PlaceTabs place={place} />;
}

function PerformanceRow({ place, slug }: { place: PlaceOnScreen; slug: string }) {
  const questions = useTeachQuestions(useClientRealm().session).data?.items;
  const open = questions?.filter((question) => question.why === "callers").length;
  return <PlaceTabs place={place} count={(tab) => (tab === `/c/${slug}/improve` ? open : undefined)} />;
}

function CallsRow({ place, slug }: { place: PlaceOnScreen; slug: string }) {
  const waiting = useCallbacks(useClientRealm().session, true).data?.length;
  return <PlaceTabs place={place} count={(tab) => (tab === `/c/${slug}/callbacks` ? waiting : undefined)} />;
}

/**
 * The tab's name on one record's page, or null anywhere else. It is what a screen reader says when a
 * page opens: with the list's own name, opening a call from the list sounded as if nothing happened.
 * Never the person's name, which the browser would keep in its history (`useTabTitle`).
 */
export function recordTabTitle(words: readonly string[], own: OwnWords): string | null {
  const [list = "", id] = words;
  if (id === undefined || NOT_A_RECORD.has(id)) return null;
  if (list === "leads" || isPersonsPlan(words)) return say("One {person}", { person: own.person });
  return lookup(RECORD_TITLES, list) ?? null;
}

const RECORD_TITLES: Readonly<Record<string, string>> = {
  get agents() { return say("One agent"); },
  get calls() { return say("One call"); },
  get campaigns() { return say("One campaign"); },
  get "follow-ups"() { return say("One Follow-up"); },
  get inbound() { return say("One Inbound line"); },
  get knowledge() { return say("One file or website"); },
};

/**
 * The shape of the page on its way, by the first word of its address (a settings page by its
 * second), so what stands here while the code arrives stays where it is when the page comes. An
 * address not named here gets one panel of rows.
 */
const TWO_COLUMNS: ReadonlySet<string> = new Set([
  "", "account", "agreements", "ai-assist", "assistant", "billing", "caller-notice", "data-rights", "do-not-call", "go-live",
  "improve", "knowledge", "make-a-call", "messaging-consent", "phone-number", "quality", "verify-business",
  "alerts", "business", "call-notices", "lead-details", "line-protection", "team",
]);
const LISTS: ReadonlySet<string> = new Set([
  "agents", "appointments", "attention", "callbacks", "calls", "campaigns", "follow-ups", "inbound", "integrations", "lead-sources", "leads",
]);

type Shape = "list" | "columns" | "page";

function shapeOf(words: readonly string[]): Shape {
  const name = (words[0] === "settings" ? words[1] : words[0]) ?? "";
  if (TWO_COLUMNS.has(name)) return "columns";
  // Under a list, a form or one record's own page.
  return LISTS.has(name) && words.length === 1 ? "list" : "page";
}

/** The record a list opens: the words of its page's own way back, and its page's shape. */
const RECORDS = {
  agents: { get back() { return say("All agents"); }, get opening() { return say("Opening the agent…"); }, shape: "columns" },
  campaigns: { get back() { return say("All campaigns"); }, get opening() { return say("Opening the campaign…"); }, shape: "page" },
  calls: { get back() { return say("All calls"); }, get opening() { return say("Opening the call…"); }, shape: "columns" },
  "follow-ups": { get back() { return say("All Follow-ups"); }, get opening() { return say("Opening the Follow-up…"); }, shape: "page" },
  inbound: { get back() { return say("All Inbound lines"); }, get opening() { return say("Opening the line…"); }, shape: "page" },
  knowledge: { get back() { return say("What they know"); }, get opening() { return say("Opening it…"); }, shape: "columns" },
} as const;
type RecordList = keyof typeof RECORDS | "leads";

/** Under `/agents` these are screens of their own, not one agent. */
const NOT_A_RECORD: ReadonlySet<string> = new Set(["new", "first", "actions"]);

/** `/follow-ups/people/{id}`: one person's plan, a record of Follow-ups one step further down. */
const isPersonsPlan = (words: readonly string[]) => words.length === 3 && words[0] === "follow-ups" && words[1] === "people";

function recordList(words: readonly string[]): RecordList | null {
  if (isPersonsPlan(words)) return "follow-ups";
  const [list = "", id, ...deeper] = words;
  if (id === undefined || deeper.length > 0 || NOT_A_RECORD.has(id)) return null;
  return list === "leads" || Object.hasOwn(RECORDS, list) ? (list as RecordList) : null;
}

/*
 * In this file because the shell has already loaded it: a module of its own would be one more
 * download before the shape could show.
 */

/** "", "c", the business, then the page. */
function addressWords(pathname: string): string[] {
  return pathname.replace(/\/$/, "").split("/");
}

/**
 * True of one record's own address. Its loading shape brings its whole page top, so the frame the
 * server sends draws it without `PageTopFrame`, whose places fill only in the browser: until then
 * it would say the list's name, and drop 26px when the way back came.
 */
export function opensRecord(pathname: string): boolean {
  return recordList(addressWords(pathname).slice(3)) !== null;
}

/** Any page of the console while its code arrives, in its own shape. Reads no session. */
export function PageLoading({ label = say("Opening…"), at }: { label?: string; at?: string }) {
  const here = usePathname();
  const [, , slug = "", ...words] = addressWords(at ?? here);
  const list = recordList(words);
  if (list) return <RecordOpening list={list} slug={slug} own={ownWordsOf(undefined, false)} href={(path) => path} />;
  return <Opening label={label} shape={shapeOf(words)} />;
}

/**
 * One record's page while its code arrives, and then while the record is read, so one wait has one
 * shape: the way back it is about to show, and a grey bar where
 * its own name goes, or the top says the list's name and then the record's.
 */
export function RecordLoading({ list }: { list: RecordList }) {
  const { session, href } = useClientRealm();
  return <RecordOpening list={list} slug={session.orgSlug} own={useOwnWords()} href={href} />;
}

/**
 * A part's own pages, while the code of the next one arrives. The shell's `loading.tsx` shows only when
 * the part itself changes: from a list to one of its records, or back, the old page stayed with no sign
 * that the press was taken.
 */
export function SectionLoading() {
  const list = recordList(addressWords(usePathname()).slice(3));
  return list ? <RecordLoading list={list} /> : <PageLoading />;
}

function RecordOpening({
  list,
  slug,
  own,
  href,
}: {
  list: RecordList;
  slug: string;
  own: OwnWords;
  href: (path: string) => string;
}) {
  const { back, opening, shape } =
    list === "leads"
      ? { back: say("All {people}", { people: own.people }), opening: say("Opening the {person}…", { person: own.person }), shape: "columns" as const }
      : RECORDS[list];
  return (
    <>
      <PageTop
        back={{ href: href(`/c/${slug}/${list}`), label: back }}
        title={opening}
        titleControl={
          <>
            <span className="sr-only">{opening}</span>
            <span aria-hidden className={`inline-block h-6 w-48 ${BAR}`} />
          </>
        }
        {...(list === "agents" ? AGENT_ROOM : list === "inbound" ? { summaryPending: true } : undefined)}
      />
      {list === "agents" ? <TabBars /> : list === "inbound" ? <FoldBars /> : null}
      <Opening label={opening} shape={shape} />
    </>
  );
}

const BAR = "rounded bg-ink/[0.06] motion-safe:animate-pulse";

/** The room an agent's mark, sentence and buttons take: on a phone they are two rows, and the tabs
 *  dropped by them. */
const AGENT_ROOM: Pick<PageTopProps, "mark" | "summaryPending" | "actions"> = {
  mark: <span aria-hidden className={`block size-9 ${BAR}`} />,
  summaryPending: true,
  actions: <span aria-hidden className={`block h-9 w-full touch:h-11 sm:w-48 ${BAR}`} />,
};

/** An agent's tabs, so its panels do not drop by that row when the agent arrives. */
function TabBars() {
  if (useLook() === undefined) return null;
  return (
    <div aria-hidden className="mb-5 flex h-11 items-center gap-6 touch:h-12 overflow-hidden border-b border-line">
      {["w-24", "w-28", "w-16", "w-24", "w-12", "w-16"].map((width, at) => (
        <span key={at} className={`h-4 shrink-0 ${width} ${BAR}`} />
      ))}
    </div>
  );
}

/** "Collapse all" and "Expand all", over a line's folds. */
function FoldBars() {
  if (useLook() === undefined) return null;
  return (
    <div aria-hidden className="mb-3 mt-2 flex h-[31px] justify-end gap-2 touch:h-11">
      <span className={`w-24 ${BAR}`} />
      <span className={`w-24 ${BAR}`} />
    </div>
  );
}

function Opening({ label, shape }: { label: string; shape: Shape }) {
  // A page outside the look (a printed document) keeps the plain shape.
  if (useLook() === undefined) return <RouteLoading label={label} />;
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div aria-hidden data-loading-shape={shape}>
        {shape === "columns" ? (
          <PageColumns side={<Rows count={3} />}>
            <Rows count={5} />
          </PageColumns>
        ) : (
          <Rows count={shape === "list" ? 6 : 5} tools={shape === "list"} />
        )}
      </div>
    </div>
  );
}

/** Grey rows on the white panel they are about to be replaced on; `tools` is a list's search and filters. */
function Rows({ count, tools = false }: { count: number; tools?: boolean }) {
  return (
    <Panel>
      {tools ? (
        <div className="mb-4 flex justify-between gap-3">
          <span className={`block h-9 w-56 max-w-full ${BAR}`} />
          <span className={`block h-9 w-24 shrink-0 ${BAR}`} />
        </div>
      ) : null}
      <div className="space-y-3">
        {Array.from({ length: count }, (_, row) => (
          <span key={row} className={`block h-8 ${BAR}`} />
        ))}
      </div>
    </Panel>
  );
}

/** The menu's own read of the roster (same query), so it costs no request. */
export function ClientAgentRoster({ children }: { children: ReactNode }) {
  const { session } = useClientRealm();
  const agents = useAgents(session);
  // Round the whole frame, where an answer that is not a list would take the menu and the page with
  // it: the marks lose their colours instead.
  const ids = Array.isArray(agents.data) ? agents.data.map((agent) => agent.id) : undefined;
  return (
    <AgentRoster ids={ids ?? (agents.isError || agents.data !== undefined ? null : undefined)}>
      {children}
    </AgentRoster>
  );
}
