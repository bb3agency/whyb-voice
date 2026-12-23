"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { knownOffline } from "@/lib/api/client";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";

/** What a press that cannot open its page says while the browser is offline. */
export const OFFLINE_MOVE = {
  id: "offline-link",
  kind: "info",
  title: "You are offline",
  description: "That page opens once you are connected.",
} as const;

/**
 * Where a press on a link would take the reader inside this app, or null when it is not a
 * plain move to another page: a new tab, a download, another site, or the same page (whose
 * own menus, `SettingsLayout` among them, ask for themselves).
 */
function destinationOf(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if (link.hasAttribute("download") || (link.target && link.target !== "_self")) return null;
  const to = new URL(link.href, window.location.href);
  if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return null;
  return to.pathname + to.search + to.hash;
}

/**
 * Asks before a link leaves a page that holds unsaved typing (`useUnsavedGuard`). Mounted once
 * per console frame, so the sidebar, the top bar and a link inside the page are all covered.
 *
 * Offline it stops the link altogether: the router cannot fetch the next page, falls back to loading
 * it whole, and the browser puts its own "No internet" screen in place of the console.
 *
 * It listens on the document in the capture phase: the press has to be stopped before
 * `next/link` sees it, and a link in a portal (a menu, a drawer) is outside the frame's tree.
 */
export function LeaveGuard() {
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    const hold = (event: MouseEvent) => {
      const offline = knownOffline();
      if (!offline && !hasOpenDrafts()) return;
      const destination = destinationOf(event);
      if (destination === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (offline) toast(OFFLINE_MOVE);
      else setTo(destination);
    };
    document.addEventListener("click", hold, true);
    return () => document.removeEventListener("click", hold, true);
  }, [toast]);

  if (to === null) return null;
  return (
    <ConfirmDialog
      title="Leave without saving?"
      confirmLabel="Discard changes"
      pendingLabel="Discarding…"
      cancelLabel="Keep editing"
      error={null}
      onCancel={() => setTo(null)}
      onConfirm={() => {
        setTo(null);
        router.push(to);
      }}
    >
      <p>Your changes on this page have not been saved.</p>
    </ConfirmDialog>
  );
}
