"use client";

import { Check, ChevronRight, FileText, FileX, Globe, ImageIcon, Link2, Plus, RefreshCw, StickyNote, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { IconTile } from "@/components/console/iconTile";
import { StatusPill } from "@/components/console/statusPill";
import { ShowAll } from "@/components/showAll";
import { PRIMARY_BUTTON, formatCount, formatCountOf, formatIST, type NoticeTone } from "@/components/ui";
import { useKbUpload, type KbNote, type KbUpload } from "@/lib/api/kb";
import { useReadSite, useRemoveSite, type SiteOut } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import type { Place } from "@/lib/places";

import { CARD_END, GoOn } from "./cards";
import { noteTone } from "./NotesList";
import { CallsAnswer, DigestAbout, FULL_TEXT_INSIDE, UseOnCalls, shownDigest, writtenForLine } from "./SourceDigest";
import { ReadAgain, ReplaceFile, useSourceActions, useSourceHref } from "./sourceActions";
import { ANCHORS } from "./tally";
import { asksAboutCalls, awaitsConfirmation, needsLook, sourceBadge, uploadState, uploadTone } from "./uploadCopy";

/** The notes' own page, beside the pages of files and websites. */
export const NOTES_PAGE = "notes";

/** Cards before "Show all": a few rows of three. */
const FIRST_SHOWN = 9;

/** What a source is drawn with: its kind, or that it could not be read. */
export function sourceLook(upload: KbUpload): { icon: LucideIcon; place: Place } {
  if (uploadState(upload).tone === "stop") return { icon: FileX, place: "sunrise" };
  if (upload.source_kind === "image") return { icon: ImageIcon, place: "festival" };
  if (upload.source_kind === "url") return { icon: Link2, place: "garden" };
  return { icon: FileText, place: asksAboutCalls(upload) ? "evening" : "sea" };
}

export const kindWord = (upload: Pick<KbUpload, "source_kind">) =>
  upload.source_kind === "url" ? "Web page" : upload.source_kind === "image" ? "Photo" : "File";

/** Where a website stands, from the site and the pages of it we hold. */
export function siteState(site: SiteOut, pages: readonly KbUpload[]): { label: string; meaning: string; tone: NoticeTone } {
  if (site.state === "reading") {
    return { label: "Being read", meaning: "Agents get each page once it is read.", tone: "neutral" };
  }
  if (site.state === "failed") {
    return {
      label: "Could not be read",
      meaning: site.detail ?? (pages.length > 0 ? "The pages we read before are kept." : "Try again, or add one page of it."),
      tone: "stop",
    };
  }
  if (pages.length === 0) return { label: "Read", meaning: site.detail ?? "Its pages show here soon.", tone: "neutral" };
  const used = pages.filter((page) => uploadState(page).tone === "ok").length;
  if (used === pages.length) {
    return { label: "In use", meaning: site.detail ?? "Your agents use its pages on calls.", tone: "ok" };
  }
  if (used > 0) {
    return { label: `${formatCount(used)} of ${formatCount(pages.length)} in use`, meaning: site.detail ?? "Open it to see the others.", tone: "neutral" };
  }
  const first = uploadState(pages[0]!);
  return { label: first.label, meaning: site.detail ?? "Open it to see each page.", tone: first.tone };
}

/** What a website counts as: a page of it waiting for the owner is the site waiting. */
export function siteTone(site: SiteOut, pages: readonly KbUpload[]): NoticeTone {
  return site.state === "ready" && pages.some((page) => uploadTone(page) === "warn") ? "warn" : siteState(site, pages).tone;
}

/** One thing waiting for the owner, and where pressing it goes. */
export interface Waiting {
  id: string;
  name: string;
  why: string;
  icon: LucideIcon;
  place: Place;
}

/**
 * Everything whose next step is the owner's, each once. A website's pages are counted under the
 * website, which opens on them; one page alone is opened itself.
 */
export function waitingForOwner({
  alone,
  sites,
  links,
  notes,
}: {
  /** Files, and web pages given on their own. */
  alone: readonly KbUpload[];
  sites: readonly SiteOut[];
  links: readonly KbUpload[];
  notes: readonly KbNote[];
}): Waiting[] {
  const own = (upload: KbUpload): Waiting => ({ id: upload.id, name: upload.name, why: sourceBadge(upload).label, ...sourceLook(upload) });
  const refused = notes.filter((note) => noteTone(note.state) === "stop");
  return [
    ...alone.filter(needsLook).map(own),
    ...sites.flatMap((site): Waiting[] => {
      if (site.state === "failed") return [{ id: site.id, name: site.host, why: "Could not be read", icon: Globe, place: "garden" }];
      const pages = links.filter((link) => link.site_id === site.id && needsLook(link));
      if (pages.length < 2) return pages.map(own);
      return [{ id: site.id, name: site.host, why: `${formatCount(pages.length)} pages to look at`, icon: Globe, place: "garden" }];
    }),
    ...(refused.length > 0
      ? [{ id: NOTES_PAGE, name: refused.length === 1 ? refused[0]!.name : "Notes", why: refused.length === 1 ? "Not accepted" : `${formatCount(refused.length)} not accepted`, icon: StickyNote, place: "rose" as const }]
      : []),
  ];
}

/**
 * ONE SOURCE. On a computer a card: what it is, how it stands, what it says in short, and the one or
 * two things to do about it. On a phone a row of one list, which opens its page, where all of that is.
 */
function SourceCard({
  id,
  icon,
  place,
  name,
  href,
  kind,
  badge,
  count,
  menu,
  children,
  end,
}: {
  id?: string;
  icon: LucideIcon;
  place: Place;
  name: string;
  href: string;
  kind: string;
  badge: { label: string; tone: NoticeTone };
  /** After its state on a phone, where the line under its name is left out: "31 things". */
  count?: string | null;
  menu?: MenuItem[];
  children: ReactNode;
  end?: ReactNode;
}) {
  return (
    <li
      id={id}
      className="relative grid min-w-0 scroll-mt-24 grid-cols-[auto_minmax(0,1fr)_auto] content-start items-center gap-x-3 max-sm:px-4 max-sm:py-3 sm:grid-rows-[auto_auto_1fr] sm:items-start sm:rounded-[1.125rem] sm:border sm:border-line sm:bg-surface sm:p-4.5"
    >
      <IconTile icon={icon} place={place} className="max-sm:row-span-2" />
      <div className="min-w-0">
        <h3 className="text-body font-semibold text-ink">
          <Link
            href={href}
            className="rounded-sm underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand max-sm:after:absolute max-sm:after:inset-0 max-sm:after:content-[''] touch:sm:inline-flex touch:sm:min-h-11 touch:sm:items-center"
          >
            {name}
          </Link>
        </h3>
        <p className="text-meta text-ink-muted max-sm:hidden">{kind}</p>
      </div>
      {menu ? <RowMenu label={name} items={menu} className="-my-1 max-sm:hidden" /> : <span className="max-sm:hidden" />}
      <p className="max-sm:col-start-2 max-sm:mt-1 sm:col-span-3 sm:mt-3">
        <StatusPill tone={badge.tone}>
          <span>
            {badge.label}
            {count ? <span className="sm:hidden">{`, ${count}`}</span> : null}
          </span>
        </StatusPill>
      </p>
      <ChevronRight aria-hidden className="size-4.5 text-ink-muted max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1 max-sm:self-center sm:hidden" />
      <div className="col-span-3 mt-2.5 flex min-w-0 flex-col self-stretch max-sm:hidden">
        {children}
        {end ? <div className={CARD_END}>{end}</div> : null}
      </div>
    </li>
  );
}

const BODY = "text-body text-ink [overflow-wrap:anywhere]";

function UploadCard({ id, upload, canWrite }: { id?: string; upload: KbUpload; canWrite: boolean }) {
  // Its own watch while it is moving, and silence once it is not; until the watch answers, what the
  // list says of it is true.
  const shown = useKbUpload(useClientSession(), upload).data ?? upload;
  const actions = useSourceActions(shown, canWrite);
  const href = useSourceHref()(shown.id);
  const state = uploadState(shown);
  const asks = asksAboutCalls(shown) && uploadTone(shown) === "warn";
  const isLink = shown.source_kind === "url";
  const learned = state.tone === "ok" && shown.facts_count > 0 && !isLink ? shown.facts_count : 0;
  const changed = shown.change_detected_at ? `Page changed ${formatIST(shown.change_detected_at)}` : null;
  const check = awaitsConfirmation(shown);
  return (
    <SourceCard
      id={id}
      {...sourceLook(shown)}
      name={shown.name}
      href={href}
      kind={[kindWord(shown), learned > 0 ? formatCountOf(learned, "thing learned", "things learned") : null, changed].filter(Boolean).join(", ")}
      badge={sourceBadge(shown)}
      count={learned > 0 ? formatCountOf(learned, "thing") : null}
      menu={actions.menu}
      end={
        check ? (
          <Link href={href} aria-label={`Read it and confirm: ${shown.name}`} className={PRIMARY_BUTTON}>
            Read it and confirm
          </Link>
        ) : asks && canWrite ? (
          <CallsAnswer upload={shown} />
        ) : state.tone === "stop" && canWrite ? (
          isLink ? <ReadAgain upload={shown} /> : <ReplaceFile upload={shown} />
        ) : shown.calls_use === "no" && canWrite ? (
          <UseOnCalls upload={shown} />
        ) : state.working ? undefined : (
          <GoOn href={href} label={`See what it says: ${shown.name}`}>
            See what it says
          </GoOn>
        )
      }
    >
      {asks ? (
        <p className={BODY}>{writtenForLine(shown.digest)}</p>
      ) : (
        <>
          <DigestAbout of={shown} full={FULL_TEXT_INSIDE} />
          {shownDigest(shown) && state.tone === "ok" && !shown.read_detail ? null : <p className={`${BODY} [&:not(:first-child)]:mt-1 [&:not(:first-child)]:text-ink-muted`}>{state.meaning}</p>}
        </>
      )}
      {/* The server's own sentence, written for a client; for a refusal it is already the one above. */}
      {shown.ingest_detail && shown.ingest_detail !== state.meaning ? <p className="mt-1 text-body text-ink-muted [overflow-wrap:anywhere]">{shown.ingest_detail}</p> : null}
      {actions.question}
    </SourceCard>
  );
}

/** The pages read so far, one small square each, and the next one on its way. */
const SQUARES = 12;
export function PagesRead({ read }: { read: number }) {
  return (
    <div aria-hidden data-place="sea" className="mt-3 flex flex-wrap gap-1.5">
      {Array.from({ length: Math.min(read, SQUARES) }, (_, at) => (
        <span key={at} className="grid h-8 w-6.5 place-items-center rounded-[0.3125rem] bg-(--place) text-surface">
          <Check className="size-3.5" />
        </span>
      ))}
      <span className="h-8 w-6.5 rounded-[0.3125rem] bg-(--place-tint) motion-safe:animate-pulse" />
    </div>
  );
}

/** What can be done to a whole website from its card or its page. */
export function useSiteActions(site: SiteOut, canWrite: boolean, { onCard = false, onGone }: { onCard?: boolean; onGone?: () => void } = {}) {
  const session = useClientSession();
  const read = useReadSite(session);
  const readFeedback = useActionFeedback(read, {
    errorTitle: "It was not read again",
    successToast: (_site, { more }) => (more ? `Reading more of ${site.host}` : `Reading ${site.host} again`),
  });
  const remove = useRemoveSite(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: `Removed ${site.host}` });
  const [asking, setAsking] = useState(false);
  const may = canWrite && site.state !== "reading";
  const held = site.pages.length;
  const open = () => window.open(site.home_url, "_blank", "noopener,noreferrer");
  const askRemove = () => {
    remove.reset();
    setAsking(true);
  };
  const button = (more: boolean) =>
    may && (!more || site.can_read_more) ? (
      <ActionButton
        // On its card it stands beside "See what it says", and is no more than that.
        variant={onCard && more ? "text" : "secondary"}
        status={read.variables?.more === more && readFeedback.status !== "success" ? readFeedback.status : "idle"}
        pendingLabel="Starting…"
        disabled={read.isPending && read.variables.more !== more}
        onClick={() => readFeedback.run({ id: site.id, more })}
      >
        {more ? null : <RefreshCw aria-hidden className="h-4 w-4" />}
        {more && !onCard ? <Plus aria-hidden className="h-4 w-4" /> : null}
        {more ? "Read more pages" : "Read again"}
        {more && onCard ? <Plus aria-hidden className="h-4 w-4" /> : null}
      </ActionButton>
    ) : null;
  return {
    open,
    askRemove,
    readAgain: button(false),
    readMore: button(true),
    menu: [
      { id: "open", label: "Open the website", onSelect: open },
      ...(may ? [{ id: "again", label: "Read again", disabled: read.isPending, onSelect: () => readFeedback.run({ id: site.id, more: false }) }] : []),
      ...(canWrite ? [{ id: "remove", label: "Remove", tone: "danger" as const, separated: true, onSelect: askRemove }] : []),
    ] satisfies MenuItem[],
    question: asking ? (
      <ConfirmDialog
        title={`Remove ${site.host}?`}
        confirmLabel="Remove it"
        pendingLabel="Removing…"
        status={removeFeedback.status}
        successLabel="Removed"
        error={remove.error}
        onCancel={() => setAsking(false)}
        onConfirm={() =>
          remove.mutate(site.id, {
            onSuccess: () => {
              setAsking(false);
              onGone?.();
            },
          })
        }
      >
        <p>{held === 1 ? "Its page goes too." : held > 1 ? `Its ${formatCount(held)} pages go too.` : "Nothing was read from it yet."}</p>
        <p>Your agents stop using it now. You can add it again.</p>
      </ConfirmDialog>
    ) : null,
  };
}

/** "12 pages", "Finding its pages", "7 pages so far". */
export function sitePagesWords(site: SiteOut): string {
  if (site.state !== "reading") return formatCountOf(site.pages_read, "page");
  return site.pages_read === 0 ? "Finding its pages" : `${formatCountOf(site.pages_read, "page")} so far`;
}

/** ONE WEBSITE (D-1348): one card for all of it. Each page of it is an ordinary upload, on the website's own page. */
function SiteCard({ id, site, pages, canWrite }: { id?: string; site: SiteOut; pages: readonly KbUpload[]; canWrite: boolean }) {
  const actions = useSiteActions(site, canWrite, { onCard: true });
  const href = useSourceHref()(site.id);
  const reading = site.state === "reading";
  const state = siteState(site, pages);
  const waiting = pages.some(needsLook) && site.state === "ready";
  return (
    <SourceCard
      id={id}
      icon={Globe}
      place={reading ? "sea" : "garden"}
      name={site.host}
      href={href}
      kind={`Website, ${sitePagesWords(site)}`}
      badge={state}
      count={site.pages_read > 0 ? sitePagesWords(site) : null}
      menu={actions.menu}
      end={
        reading ? undefined : (
          <>
            {state.tone === "stop" ? actions.readAgain : (
              <GoOn href={href} label={`See what it says: ${site.host}`}>
                {waiting ? "Look at its pages" : "See what it says"}
              </GoOn>
            )}
            {state.tone === "stop" ? null : actions.readMore}
          </>
        )
      }
    >
      <DigestAbout of={site} full={FULL_TEXT_INSIDE} />
      {shownDigest(site) && state.tone === "ok" && !site.detail ? null : <p className={`${BODY} [&:not(:first-child)]:mt-1 [&:not(:first-child)]:text-ink-muted`}>{state.meaning}</p>}
      {reading ? <PagesRead read={site.pages_read} /> : null}
      {actions.question}
    </SourceCard>
  );
}

/** "In use" for all of them, or what is not. */
function notesBadge(live: readonly KbNote[]): { label: string; tone: NoticeTone } {
  const used = live.filter((note) => note.state === "in_use").length;
  if (live.length === 0) return { label: "None in use", tone: "neutral" };
  if (used === live.length) return { label: "In use", tone: "ok" };
  const refused = live.filter((note) => noteTone(note.state) === "stop").length;
  if (refused > 0) return { label: `${formatCount(refused)} not accepted`, tone: "stop" };
  return { label: used === 0 ? "Not in use yet" : `${formatCount(used)} of ${formatCount(live.length)} in use`, tone: "warn" };
}

function NotesCard({ notes }: { notes: readonly KbNote[] }) {
  const href = useSourceHref()(NOTES_PAGE);
  const live = notes.filter((note) => note.state !== "removed");
  const removed = notes.length - live.length;
  const words = [live.length > 0 ? formatCountOf(live.length, "note") : null, removed > 0 ? `${formatCount(removed)} removed` : null];
  return (
    <SourceCard
      id={ANCHORS.notes}
      icon={StickyNote}
      place="rose"
      name="Notes"
      href={href}
      kind={words.filter(Boolean).join(", ")}
      badge={notesBadge(live)}
      count={live.length > 0 ? formatCountOf(live.length, "note") : null}
      end={
        <GoOn href={href} label="See your notes">
          See them
        </GoOn>
      }
    >
      <p className={`${BODY} line-clamp-3`}>{(live.length > 0 ? live : notes).map((note) => note.name).join(", ")}</p>
    </SourceCard>
  );
}

/** Every file, website, web page and the notes, what waits for the owner first. */
export function SourceCards({
  files,
  sites,
  alone,
  links,
  notes,
  canWrite,
  all,
  onAll,
  searching,
}: {
  files: readonly KbUpload[];
  sites: readonly SiteOut[];
  /** Web pages given on their own. */
  alone: readonly KbUpload[];
  /** Every web page, for the ones of each website. */
  links: readonly KbUpload[];
  notes: readonly KbNote[];
  canWrite: boolean;
  /** The cards past the first rows are on the screen. */
  all: boolean;
  onAll: (all: boolean) => void;
  searching: boolean;
}) {
  const listId = useId();
  const pagesOf = (site: SiteOut) => links.filter((link) => link.site_id === site.id);
  // The first of each kind of web page holds the address other pages link to.
  const firstLink = sites[0]?.id ?? alone[0]?.id;
  const entries: { key: string; first: boolean; card: ReactNode }[] = [
    ...[...files, ...alone].map((upload) => ({
      key: upload.id,
      first: needsLook(upload),
      card: <UploadCard key={upload.id} id={upload.id === firstLink ? ANCHORS.links : undefined} upload={upload} canWrite={canWrite} />,
    })),
    ...sites.map((site) => ({
      key: site.id,
      first: site.state === "failed" || (site.state === "ready" && pagesOf(site).some(needsLook)),
      card: <SiteCard key={site.id} id={site.id === firstLink ? ANCHORS.links : undefined} site={site} pages={pagesOf(site)} canWrite={canWrite} />,
    })),
  ];
  const ordered = [...entries.filter((entry) => entry.first), ...entries.filter((entry) => !entry.first)];
  const shown = all || searching ? ordered : ordered.slice(0, FIRST_SHOWN);
  return (
    <div>
      <ul
        id={listId}
        aria-label="Files and website"
        className="grid grid-cols-1 max-sm:divide-y max-sm:divide-line max-sm:rounded-[1.125rem] max-sm:border max-sm:border-line max-sm:bg-surface sm:grid-cols-2 sm:gap-3 @4xl:grid-cols-3"
      >
        {shown.map((entry) => entry.card)}
        {notes.length > 0 ? <NotesCard key={NOTES_PAGE} notes={notes} /> : null}
      </ul>
      {!searching && ordered.length > FIRST_SHOWN ? (
        <div className="mt-2">
          <ShowAll count={ordered.length} shown={FIRST_SHOWN} all={all} onChange={onAll} listId={listId} />
        </div>
      ) : null}
    </div>
  );
}
