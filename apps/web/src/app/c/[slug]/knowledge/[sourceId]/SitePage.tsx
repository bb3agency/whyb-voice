"use client";

import { ExternalLink, FileText, Globe, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { RowMenu } from "@/components/arc/menu";
import { IconTile } from "@/components/console/iconTile";
import { CardName, LightBand, LightTile } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { ShowAll } from "@/components/showAll";
import { ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount, formatIST } from "@/components/ui";
import type { WriteAccess } from "@/lib/api/hooks";
import { useKbUpload, type KbUpload } from "@/lib/api/kb";
import type { SiteOut } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";

import { CARD_END, Figure, GoOn, PartHead } from "../cards";
import { StillInScripts } from "../KnowledgeNotices";
import { PagesRead, sitePagesWords, siteState, useSiteActions } from "../SourceCards";
import { DigestAbout, DigestCards, shownDigest } from "../SourceDigest";
import { useSourceActions, useSourceHref } from "../sourceActions";
import { needsLook, sourceBadge } from "../uploadCopy";

/** Pages shown before "Show all". */
const FIRST_PAGES = 4;
const SAYS_ID = "what-it-says";
const PAGES_ELSEWHERE = "Open a page to read all of it.";

/** ONE WEBSITE (D-1348): what it says in short, and every page we read of it, each an upload with a page of its own. */
export function SitePage({
  site,
  uploads,
  pagesRead,
  back,
  write,
  stale,
  onRemoved,
}: {
  site: SiteOut;
  /** Every upload; the website's own are found among them. Undefined until they are read. */
  uploads: readonly KbUpload[] | undefined;
  pagesRead: { error: Error | null; refetch: () => unknown };
  back: { href: string; label: string };
  write: WriteAccess;
  stale?: ReactNode;
  onRemoved: () => void;
}) {
  const pages = uploads?.filter((upload) => upload.site_id === site.id) ?? [];
  const actions = useSiteActions(site, write.allowed, { onGone: onRemoved });
  const state = siteState(site, pages);
  const digest = shownDigest(site);
  const reading = site.state === "reading";
  const points = digest !== null && digest.points.length > 0;
  return (
    <>
      <PageTop
        back={back}
        title={site.host}
        mark={<IconTile icon={Globe} place="garden" className="size-12! rounded-xl!" />}
        status={<StatusPill tone={state.tone}>{state.label}</StatusPill>}
        actions={
          <button type="button" className={SECONDARY_BUTTON} onClick={actions.open}>
            <ExternalLink aria-hidden className="h-4 w-4" />
            Open the website
          </button>
        }
      />
      <PageStack>
        {stale}
        <StillInScripts />
        <RestrictionNote reason={write.reason} />
        <LightBand light="garden" className="md:grid-cols-2">
          <LightTile>
            <CardName icon={Globe} place="garden" heading="h2">
              {digest ? "In short" : "Website"}
            </CardName>
            <div className="mt-3 space-y-1.5">
              <DigestAbout of={site} full={PAGES_ELSEWHERE} className={digest ? "text-heading" : undefined} />
              {digest && state.tone === "ok" && !site.detail ? null : <p className="text-body text-ink-muted [overflow-wrap:anywhere]">{state.meaning}</p>}
            </div>
            {reading ? <PagesRead read={site.pages_read} /> : null}
            <div data-place="garden" className="mt-3.5 flex flex-wrap gap-2">
              <Figure tinted count={reading ? undefined : formatCount(site.pages_read)}>
                {reading ? sitePagesWords(site) : site.pages_read === 1 ? "page read" : "pages read"}
              </Figure>
              {site.pages_found > site.pages_read && !reading ? <Figure count={formatCount(site.pages_found)}>found</Figure> : null}
              {site.read_at && !reading ? <Figure>{`Read ${formatIST(site.read_at)}`}</Figure> : null}
            </div>
            <div className={`${CARD_END} gap-2!`}>
              {actions.readMore}
              {actions.readAgain}
              {points ? (
                <span className="ml-2">
                  <GoOn href={`#${SAYS_ID}`}>What it says</GoOn>
                </span>
              ) : null}
            </div>
          </LightTile>
          <LightTile>
            <h2 className="text-body font-semibold text-ink">Its pages</h2>
            <Pages site={site} pages={pages} unread={uploads === undefined ? pagesRead : null} canWrite={write.allowed} />
          </LightTile>
        </LightBand>
        {digest && points ? (
          <section aria-label="What it says">
            <PartHead id={SAYS_ID} title="What it says" />
            <DigestCards digest={digest} />
          </section>
        ) : null}
        {write.allowed ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" className={`${SECONDARY_BUTTON} text-danger!`} onClick={actions.askRemove}>
              <Trash2 aria-hidden className="h-4 w-4" />
              Remove
            </button>
            <p className="text-body text-ink-muted">If removed, its pages go too and agents stop using them.</p>
          </div>
        ) : null}
        {actions.question}
      </PageStack>
    </>
  );
}

function Pages({
  site,
  pages,
  unread,
  canWrite,
}: {
  site: SiteOut;
  pages: readonly KbUpload[];
  /** The read of them, while it has not answered. */
  unread: { error: Error | null; refetch: () => unknown } | null;
  canWrite: boolean;
}) {
  const [all, setAll] = useState(false);
  const listId = useId();
  if (unread) {
    return (
      <div className="mt-3">
        {unread.error ? (
          <ProblemNotice what="Its pages did not load." error={unread.error} onRetry={() => void unread.refetch()} />
        ) : (
          <Skeleton rows={4} label="Loading its pages" />
        )}
      </div>
    );
  }
  if (site.pages.length === 0) {
    return <p className="text-body text-ink-muted">{site.state === "reading" ? "They show here as we read them." : "None were read."}</p>;
  }
  const uploadOf = (id: string) => pages.find((one) => one.id === id);
  const waits = (id: string) => {
    const upload = uploadOf(id);
    return upload !== undefined && needsLook(upload);
  };
  // What waits for the owner first, or "Show all" would hide it.
  const ordered = [...site.pages.filter((page) => waits(page.upload_id)), ...site.pages.filter((page) => !waits(page.upload_id))];
  const shown = all ? ordered : ordered.slice(0, FIRST_PAGES);
  return (
    <>
      <p className="text-body text-ink-muted">{canWrite ? "Open one to read it, or take it out." : "Open one to read it."}</p>
      <ul id={listId} aria-label={`Pages of ${site.host}`} className="mt-2 divide-y divide-line">
        {shown.map((page) => {
          const upload = uploadOf(page.upload_id);
          return upload ? (
            <PageRow key={page.upload_id} upload={upload} canWrite={canWrite} />
          ) : (
            // On its way into the list the rows are drawn from.
            <li key={page.upload_id} className="py-2.5 text-body text-ink-muted [overflow-wrap:anywhere]">
              {page.name}
            </li>
          );
        })}
      </ul>
      <div className="mt-auto pt-2">
        <ShowAll count={ordered.length} shown={FIRST_PAGES} all={all} onChange={setAll} listId={listId} />
      </div>
    </>
  );
}

/** One page of a website: its name, and only what is different about it. */
function PageRow({ upload, canWrite }: { upload: KbUpload; canWrite: boolean }) {
  const shown = useKbUpload(useClientSession(), upload).data ?? upload;
  const actions = useSourceActions(shown, canWrite);
  const badge = sourceBadge(shown);
  const href = useSourceHref()(shown.id);
  return (
    <li data-place="garden" className="flex items-center gap-3 py-2">
      <FileText aria-hidden className="size-4.5 shrink-0 text-(--place)" />
      <div className="min-w-0 flex-1">
        <Link
          href={href}
          className="rounded-sm text-body font-semibold text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:inline-flex touch:min-h-11 touch:items-center"
        >
          {shown.name}
        </Link>
        {badge.tone === "ok" ? null : (
          <p className="mt-0.5">
            <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
          </p>
        )}
        {shown.change_detected_at ? <p className="text-meta text-ink-muted">Page changed {formatIST(shown.change_detected_at)}</p> : null}
      </div>
      <RowMenu label={shown.name} items={actions.menu} />
      {actions.question}
    </li>
  );
}
