"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import { adminAccess, useAdminMe } from "@/app/admin/access";
import { ADMIN_NAV } from "@/app/admin/adminNav";
import {
  TENANT_SECTIONS,
  tenantSectionHref,
} from "@/app/admin/tenants/[tenantId]/tenantSections";
import { CommandPalette, type CommandItem } from "@/components/interior/command-palette";
import { useTenant, useTenants } from "@/lib/api/admin";
import { viewAsHref } from "@/lib/api/session";

/** What a palette row does: every one of them only navigates. */
type Destination = CommandItem & { href: string };

const CLIENTS = "Clients";
const PAGES = "Pages";
const ACTIONS = "Actions";

/** How many directory rows the palette lists before the operator has typed anything. */
const RECENT_CLIENTS = 5;
/** The directory's first page is 25; a palette is for jumping, not browsing. */
const MATCHED_CLIENTS = 8;

function tenantIdOf(pathname: string): string | null {
  return /^\/admin\/tenants\/([^/]+)/.exec(pathname)?.[1] ?? null;
}

/**
 * Ctrl/Cmd+K: jump to any client, any admin page, or a client's section (D-661).
 *
 * Read-only by construction. Every row is a link: an action row OPENS the screen where
 * the action lives with its own confirm step, never performs it from here. Clients come
 * from the directory endpoint the Clients screen already uses (`GET /v1/admin/tenants`,
 * searched server-side by name and slug) — no new read.
 */
export function AdminCommandPalette() {
  const [open, setOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((was) => !was);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const shortcut = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        aria-label="Find a client or page"
        // A field from 1280px and an icon under it, as the client console's is.
        className="press flex size-9 shrink-0 items-center justify-center gap-2.5 rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 xl:h-9.5 xl:w-full xl:shrink xl:justify-start xl:bg-ink/[0.04] xl:pl-3 xl:pr-2 xl:hover:bg-ink/[0.07]"
      >
        <Search aria-hidden className="size-4.75 shrink-0 xl:size-4" />
        <span className="hidden min-w-0 flex-1 truncate text-left text-body xl:block">Find a client or page</span>
        <kbd aria-hidden className="hidden shrink-0 rounded-md border border-line bg-surface px-1.5 font-mono text-meta text-ink-muted xl:inline">
          {shortcut}
        </kbd>
      </button>
      {open && <PaletteBody onClose={() => setOpen(false)} />}
    </>
  );
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useAdminMe();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  // With nothing typed it is the Clients page's own read, which is usually here already.
  const directory = useTenants({ q: term, limit: term ? MATCHED_CLIENTS : undefined });
  const tenantId = tenantIdOf(pathname);
  const here = useTenant(tenantId ?? "");
  const client = tenantId ? here.data : undefined;

  const items = useMemo<Destination[]>(() => {
    const out: Destination[] = [];
    // No clients group at all until the directory has ANSWERED; the footer says why.
    const rows = directory.data ? directory.data.rows : [];
    for (const row of rows.slice(0, term ? MATCHED_CLIENTS : RECENT_CLIENTS)) {
      out.push({
        id: `client-${row.id}`,
        group: CLIENTS,
        label: row.name,
        hint: `/c/${row.slug}`,
        // The server already matched the term on name or slug; repeating the term as a
        // keyword keeps a server match from being dropped by the local ranker. Not for the rows
        // of the search before, kept until the new answer: Enter would open one of them.
        keywords: directory.isPlaceholderData ? row.slug : `${row.slug} ${term}`,
        href: `/admin/tenants/${row.id}`,
      });
    }
    if (tenantId && client) {
      for (const section of TENANT_SECTIONS) {
        out.push({
          id: `section-${section.path || "overview"}`,
          group: client.name,
          label: section.label,
          href: tenantSectionHref(tenantId, section),
        });
      }
    }
    for (const group of ADMIN_NAV) {
      for (const item of group.items) {
        if (item.hideUnlessAllowed && !adminAccess(me, item.permission, item.action).allowed) continue;
        out.push({
          id: `page-${item.href}`,
          group: PAGES,
          label: item.label,
          // The menu entry it sits under, where that is not the screen's own name.
          hint: group.heading === item.label ? undefined : (group.heading ?? undefined),
          // One entry for adding a client, found by the other words for it too.
          keywords: item.href === "/admin/new" ? "create add onboard" : [group.heading, item.tab].filter(Boolean).join(" "),
          href: item.href,
        });
      }
    }
    out.push({
      id: "action-halt",
      group: ACTIONS,
      label: "Halt all outgoing calls",
      hint: "Opens Operations",
      keywords: "big red switch stop outbound kill",
      href: "/admin/ops",
    });
    if (tenantId && client) {
      out.push({
        id: "action-view-as",
        group: ACTIONS,
        label: `View ${client.name} as client`,
        keywords: "impersonate view as",
        href: viewAsHref(client.slug),
      });
      out.push({
        id: "action-credits",
        group: ACTIONS,
        label: `Add credits for ${client.name}`,
        keywords: "wallet grant money top up",
        href: `/admin/tenants/${tenantId}/credits`,
      });
    }
    return out;
  }, [directory.data, directory.isPlaceholderData, term, tenantId, client, me]);

  // On a client's page its own sections come first: that is the likeliest jump.
  const groups = [...(client ? [client.name] : []), CLIENTS, PAGES, ACTIONS];

  // A failed read and one parked offline are both "could not", never "no clients".
  const footer = directory.error || (!directory.data && !directory.isLoading)
    ? "Client search is down. Pages still work."
    : term && directory.isFetching
      ? "Searching clients…"
      : null;

  return (
    <CommandPalette
      label="Find a client or page"
      placeholder="Client, page or action"
      emptyLabel="Nothing matches. Try a client name, web address or email."
      items={items}
      groups={groups}
      query={query}
      onQueryChange={setQuery}
      footer={footer}
      onClose={onClose}
      onSelect={(item) => {
        const href = (item as Destination).href;
        onClose();
        if (href.startsWith("/")) router.push(href);
        else window.location.assign(href);
      }}
    />
  );
}
