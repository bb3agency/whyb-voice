"use client";

import { useEffect, useRef, type RefObject } from "react";

import { AnnouncementBar, platformAnnouncementProps } from "@/components/arc/announcement-bar";
import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { useAnnouncements, useDismissAnnouncement, type AnnouncementList } from "@/lib/api/announcements";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useKeptAnswer, useLastAnswer } from "@/lib/lastAnswer";
import { STRIP_ROOM } from "@/lib/stripRoom";

/**
 * A feed link: an https address as it is, or a console path ("/billing") inside
 * this account, through the realm's `href` so a view-as session keeps its account.
 */
export function consoleHref(
  link: string,
  slug: string,
  href: (path: string) => string,
): string {
  if (link.startsWith("https://")) return link;
  // A fragment ("/verify-business#calling-numbers") goes after the realm's query, or a
  // view-as session's parameter would land inside the fragment and be lost.
  const [path, fragment] = link.split("#", 2);
  return `${href(`/c/${slug}${path}`)}${fragment ? `#${fragment}` : ""}`;
}

/** Keeps the height the strip has at this window width, and forgets it when there is no strip. */
function useKeepStripRoom(strip: RefObject<HTMLElement | null>, slug: string, stands: boolean, known: boolean): void {
  useEffect(() => {
    if (!known) return;
    const keep = () => {
      const h = strip.current?.offsetHeight ?? 0;
      try {
        // No height: there is no strip, or a more urgent one stands in its place.
        if (h === 0) window.localStorage.removeItem(STRIP_ROOM + slug);
        else window.localStorage.setItem(STRIP_ROOM + slug, JSON.stringify({ w: window.innerWidth, h }));
      } catch {
        // Storage full or refused: the page drops once more next time.
      }
    };
    keep();
    if (!stands || strip.current === null || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(keep);
    watch.observe(strip.current);
    return () => watch.disconnect();
  }, [strip, slug, stands, known]);
}

const keptUnder = (slug: string) => `announcements.${slug}`;

/**
 * The strip this account was shown last time, while the session is being checked: the frame then
 * opens with it, and the bar and the page under it do not drop when the real one stands. Inert,
 * because nothing can be dismissed yet.
 */
export function KeptAnnouncement({ slug }: { slug: string }) {
  const kept = useKeptAnswer<AnnouncementList>(keptUnder(slug));
  // As the server drew it: the room the strip had last time, held before the first paint.
  if (kept === undefined) return <div aria-hidden className="h-(--strip-room,0px) shrink-0 bg-surface [@media(max-height:500px)]:hidden" />;
  // What the browser kept can have an older shape.
  const last = Array.isArray(kept?.items) ? kept.items[0] : undefined;
  if (!last) return null;
  return (
    // Where a short window draws the strips in the page (`ShellNotices`), this one stays away.
    <div inert className="shrink-0 [@media(max-height:500px)]:hidden">
      <AnnouncementBar {...platformAnnouncementProps(last)} role="region" onDismiss={() => undefined} />
    </div>
  );
}

/**
 * The announcement strip above the client top bar (D-869), mapped by `platformAnnouncementProps`
 * so it reads exactly as the admin composer's preview: the most urgent one this account
 * has not dismissed (the server sends critical first), one at a time. Dismissing puts it
 * away for the whole account and the next one, if any, takes its place.
 *
 * Dismissing is an account setting (`org:manage`): someone without it sees no close button.
 * An operator viewing the account cannot dismiss for the client (the server refuses it), so
 * pressing close then says so in a note and sends nothing. A failed read shows nothing: the strip is news,
 * and the bell carries the same items with its own failure state.
 */
export function ClientAnnouncements({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const announcements = useAnnouncements(session);
  const dismiss = useDismissAnnouncement(session);
  const feedback = useActionFeedback(dismiss, { errorTitle: "Could not dismiss the announcement" });
  const toasts = useToast();
  const access = useWriteAccess(session, "org:manage", "put announcements away");
  const shown = useLastAnswer(
    keptUnder(slug),
    announcements.isPending ? undefined : (announcements.data ?? null),
  );
  // One being dismissed goes at once, and comes back if the server refuses.
  const away = dismiss.isPending || dismiss.isSuccess ? dismiss.variables : null;
  // What the browser kept can have an older shape.
  const current = Array.isArray(shown?.items) ? shown.items.find((item) => item.id !== away) : undefined;
  const strip = useRef<HTMLDivElement>(null);
  useKeepStripRoom(strip, slug, current !== undefined, !announcements.isPending);
  if (!current) return null;
  const viewingAs = Boolean(session.impersonateOrg);
  const bar = platformAnnouncementProps(current);
  return (
    <AnnouncementBar
      {...bar}
      stripRef={strip}
      action={bar.action && { ...bar.action, href: consoleHref(bar.action.href, slug, href) }}
      onDismiss={
        !access.allowed && !viewingAs
          ? undefined
          : viewingAs
          ? () =>
              toasts.toast({
                kind: "info",
                title: "Only the account can dismiss this",
                description: "It stays for this account's people to read.",
              })
          : () => feedback.run(current.id)
      }
      dismissLabel="Dismiss this announcement"
    />
  );
}
