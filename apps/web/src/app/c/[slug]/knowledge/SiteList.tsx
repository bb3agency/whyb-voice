"use client";

import { useId, useState } from "react";
import { Globe } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, SECONDARY_BUTTON_SM, formatCount, formatCountOf, formatIST, type NoticeTone } from "@/components/ui";
import type { KbUpload } from "@/lib/api/kb";
import { useReadSite, useRemoveSite, type SiteOut } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";

import { DigestAbout, DigestPoints, PAGES_BELOW, shownDigest } from "./SourceDigest";
import { UploadRow } from "./UploadList";
import { uploadState, uploadTone } from "./uploadCopy";

/** Where a website stands, from the site and the pages of it we hold. */
export function siteState(site: SiteOut, pages: readonly KbUpload[]): { label: string; meaning: string; tone: NoticeTone } {
  if (site.state === "reading") {
    return { label: "Being read", meaning: "Reading its pages now. A few minutes.", tone: "neutral" };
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
    return { label: `${formatCount(used)} of ${formatCount(pages.length)} in use`, meaning: site.detail ?? "Open its pages to see the others.", tone: "neutral" };
  }
  const first = uploadState(pages[0]!);
  return { label: first.label, meaning: site.detail ?? "Open its pages to see each one.", tone: first.tone };
}

/** What a website counts as on the row of its kind: a page of it waiting for the owner is the site waiting. */
export function siteTone(site: SiteOut, pages: readonly KbUpload[]): NoticeTone {
  return site.state === "ready" && pages.some((page) => uploadTone(page) === "warn") ? "warn" : siteState(site, pages).tone;
}

/**
 * ONE WEBSITE (D-1348): one row for all of it, what it says in short, and its pages behind a tap.
 * Each page is an ordinary upload, so its row is the uploads' own.
 */
export function SiteRow({ site, uploads, canWrite }: { site: SiteOut; uploads: readonly KbUpload[]; canWrite: boolean }) {
  const session = useClientSession();
  const pages = uploads.filter((upload) => upload.site_id === site.id);
  const state = siteState(site, pages);
  const read = useReadSite(session);
  const readFeedback = useActionFeedback(read, {
    errorDisplay: "inline",
    successToast: (_site, { more }) => (more ? `Reading more of ${site.host}` : `Reading ${site.host} again`),
  });
  const remove = useRemoveSite(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: `Removed ${site.host}` });
  const [open, setOpen] = useState<"says" | "pages" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const panelId = useId();
  const digest = shownDigest(site);
  const reading = site.state === "reading";
  const more = read.variables?.more === true;
  const held = site.pages.length;
  const again = (further: boolean) => readFeedback.run({ id: site.id, more: further });

  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <Globe aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 text-body font-emphasis text-ink [overflow-wrap:anywhere]">{site.host}</p>
            <StatusPill tone={state.tone}>{state.label}</StatusPill>
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-meta text-ink-faint tabular-nums">
            <span>{reading && site.pages_read === 0 ? "Finding its pages" : `${formatCountOf(site.pages_read, "page")}${reading ? " so far" : ""}`}</span>
            {site.pages_found > site.pages_read && !reading ? <span>{formatCount(site.pages_found)} found</span> : null}
            {site.read_at && !reading ? <span className="whitespace-nowrap">Read {formatIST(site.read_at)}</span> : null}
          </p>
          <DigestAbout of={site} full={PAGES_BELOW} />
          <p className="mt-1 text-meta text-ink-muted [overflow-wrap:anywhere]">{state.meaning}</p>
          {digest || held > 0 || (canWrite && !reading) ? (
            <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
              {digest && digest.points.length > 0 ? (
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  aria-expanded={open === "says"}
                  aria-controls={panelId}
                  onClick={() => setOpen((was) => (was === "says" ? null : "says"))}
                >
                  {open === "says" ? "Hide what it says" : "Show what it says"}
                </button>
              ) : null}
              {held > 0 ? (
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  aria-expanded={open === "pages"}
                  aria-controls={panelId}
                  onClick={() => setOpen((was) => (was === "pages" ? null : "pages"))}
                >
                  {open === "pages" ? "Hide its pages" : `Show ${formatCountOf(held, "page")}`}
                </button>
              ) : null}
              {canWrite && !reading && site.can_read_more ? (
                <ActionButton
                  variant="secondary-sm"
                  status={more && readFeedback.status !== "success" ? readFeedback.status : "idle"}
                  pendingLabel="Starting…"
                  disabled={read.isPending && !more}
                  onClick={() => again(true)}
                >
                  Read more pages
                </ActionButton>
              ) : null}
              {canWrite && !reading ? (
                <ActionButton
                  variant="secondary-sm"
                  status={!more && readFeedback.status !== "success" ? readFeedback.status : "idle"}
                  pendingLabel="Starting…"
                  disabled={read.isPending && more}
                  onClick={() => again(false)}
                >
                  Read again
                </ActionButton>
              ) : null}
            </div>
          ) : null}
        </div>
        <RowMenu
          label={site.host}
          items={[
            { id: "open", label: "Open the website", onSelect: () => window.open(site.home_url, "_blank", "noopener,noreferrer") },
            ...(canWrite
              ? [{ id: "remove", label: "Remove", tone: "danger" as const, onSelect: () => setConfirming(true) }]
              : []),
          ]}
        />
      </div>

      {read.error ? (
        <div className="mt-2 ml-7">
          <ProblemNotice what="It was not read again." error={read.error} />
        </div>
      ) : null}

      <div id={panelId} className="ml-7 empty:hidden">
        {open === "says" && digest ? (
          <div className="mt-3 space-y-3">
            <DigestPoints digest={digest} />
            {held > 0 ? (
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen("pages")}>
                Show everything on it
              </button>
            ) : null}
          </div>
        ) : null}
        {open === "pages" ? (
          <div className="mt-3">
            <p className="mb-2 text-meta text-ink-muted">Tap a page to read all of it.</p>
            <ul aria-label={`Pages of ${site.host}`} className="divide-y divide-line border-y border-line">
              {site.pages.map((page) => {
                const upload = pages.find((one) => one.id === page.upload_id);
                return upload ? (
                  <UploadRow key={page.upload_id} upload={upload} canWrite={canWrite} ofSite />
                ) : (
                  // On its way into the list the rows are drawn from.
                  <li key={page.upload_id} className="py-2 text-body text-ink-muted [overflow-wrap:anywhere]">
                    {page.name}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>

      {confirming ? (
        <ConfirmDialog
          title={`Remove ${site.host}?`}
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          status={removeFeedback.status}
          successLabel="Removed"
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate(site.id, { onSuccess: () => setConfirming(false) })}
        >
          <p>{held === 1 ? "Its page goes too." : held > 1 ? `Its ${formatCount(held)} pages go too.` : "Nothing was read from it yet."}</p>
          <p>Your agents stop using it now. You can add it again.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}
