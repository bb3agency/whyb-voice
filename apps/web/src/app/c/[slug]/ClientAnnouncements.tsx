"use client";

import { useEffect, useState } from "react";

import { AnnouncementBar, platformAnnouncementProps } from "@/components/arc/announcement-bar";
import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { useAnnouncements, useDismissAnnouncement, type AnnouncementList } from "@/lib/api/announcements";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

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

const LAST_KEY = "whyb.announcements.";

/**
 * What this account was shown last time, until this visit's own answer comes. The strip stands
 * above everything, so one that arrives after the page pushes the whole console down.
 */
function useLastAnswer(slug: string, now: AnnouncementList | undefined): AnnouncementList | undefined {
  const [last] = useState<AnnouncementList | undefined>(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(LAST_KEY + slug) ?? "null") as AnnouncementList | null;
      return Array.isArray(kept?.items) ? kept : undefined;
    } catch {
      return undefined;
    }
  });
  useEffect(() => {
    if (!now) return;
    try {
      window.localStorage.setItem(LAST_KEY + slug, JSON.stringify(now));
    } catch {
      // Storage full or refused: the strip only arrives a moment later.
    }
  }, [slug, now]);
  return last;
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
  const remembered = useLastAnswer(slug, announcements.data);
  // One being dismissed goes at once, and comes back if the server refuses.
  const away = dismiss.isPending || dismiss.isSuccess ? dismiss.variables : null;
  const current = (announcements.isPending ? remembered : announcements.data)?.items.find(
    (item) => item.id !== away,
  );
  if (!current) return null;
  const viewingAs = Boolean(session.impersonateOrg);
  const bar = platformAnnouncementProps(current);
  return (
    <AnnouncementBar
      {...bar}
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
