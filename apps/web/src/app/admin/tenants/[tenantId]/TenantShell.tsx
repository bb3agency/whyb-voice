"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Eye } from "lucide-react";

import { CreditLeft } from "@/components/admin/credit";
import { StatusPill } from "@/components/admin/kit";
import { Panel } from "@/components/console/panel";
import { PageTopFrame } from "@/components/console/pageTop";
import {
  ProblemNotice,
  SECONDARY_BUTTON,
  ScrollRegion,
  Skeleton,
} from "@/components/ui";
import { planLabel, useTenant, type TenantSummary } from "@/lib/api/admin";
import { ApiProblem } from "@/lib/api/client";
import { useClosure } from "@/lib/api/closure";
import { useAdminBusinessProfile } from "@/lib/api/businessProfile";
import { useOwnerStatus } from "@/lib/api/onboarding";
import { viewAsHref } from "@/lib/api/session";
import { useBusinessTypeLabel } from "@/lib/businessTypes";
import { useLook } from "@/lib/look";
import { lookup } from "@/lib/lookup";
import { useTabTitle } from "@/lib/tabTitle";

import {
  TENANT_SECTION_GROUPS,
  currentTenantSection,
  tenantSectionHref,
} from "./tenantSections";
import { TENANT_STATUS_TONE, tenantStateLabel } from "./statePill";
import { onboardingRemaining } from "./accountFacts";

/**
 * EVERY PAGE OF ONE CLIENT (D-661): the client's name, its state and the one action, then a
 * grouped section menu beside the page.
 *
 * The layout owns the tenant read and its three non-answers. While the client is loading,
 * unreadable or missing, no sub-page mounts — so a sub-page never renders a body over a
 * client nobody has confirmed exists, and none of them repeats the guard. The read shares
 * `useTenant`'s query key, so a sub-page that also needs the record gets it from cache.
 *
 * Headings: the client's name is the document's `h1`. A sub-page starts at `h2`.
 */
export function TenantShell({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const tenantQuery = useTenant(tenantId);
  const tenant = tenantQuery.data;
  const pathname = usePathname() ?? "";
  const look = useLook();
  const section = currentTenantSection(tenantId, pathname)?.label ?? "Overview";
  useTabTitle(tenant ? `${tenant.name}: ${section}` : "Clients");
  // Outside the look (the campaign screens) Panel would still add a bare div around the
  // notice; those screens keep the markup they had, so the frame is only drawn under it.
  const framed = (node: ReactNode) => (look ? <Panel>{node}</Panel> : node);

  // A re-read that failed over a client already on screen keeps the page: swapping it for "did not
  // load" would take whatever form is half filled in. A client that is gone is said either way.
  const gone = tenantQuery.error instanceof ApiProblem && tenantQuery.error.status === 404;
  if (tenantQuery.error && (gone || !tenant)) {
    if (isErasedClosureRead(tenantQuery.error, tenantId, pathname)) {
      return <ErasedClientShell tenantId={tenantId}>{children}</ErasedClientShell>;
    }
    return (
      <div className={look ? "space-y-5" : "space-y-8 pb-12"}>
        <h1 className={look ? "text-heading text-ink" : "text-title text-ink"}>Client not available</h1>
        {/* The other pages of a client that is there can be tried; those of one that is not cannot. */}
        {!gone && <TenantSectionNav tenantId={tenantId} />}
        {framed(
          <div className="space-y-4">
            <ProblemNotice what="This client did not load." error={tenantQuery.error} onRetry={() => void tenantQuery.refetch()} />
            <Link href="/admin" className={SECONDARY_BUTTON}>
              All clients
            </Link>
          </div>,
        )}
      </div>
    );
  }
  // Loading, and also a read the browser has parked while offline (the shell's offline
  // strip says why): neither is "no such client", so neither says it.
  if (!tenant) return framed(<Skeleton rows={6} />);

  return (
    // A grey chip's own ground is the canvas's, so beside the client's name and beside the page's
    // title it takes the hairline's grey.
    <div
      className={
        look
          ? "space-y-3 [&_:is([data-tenant-header],[data-slot=page-top])]:[--chip-neutral:var(--line)]"
          : "space-y-4 pb-12"
      }
    >
      <TenantHeader tenant={tenant} />
      {tenantQuery.error ? (
        <ProblemNotice what="This client did not refresh." error={tenantQuery.error} onRetry={() => void tenantQuery.refetch()} />
      ) : null}
      <div className="space-y-5">
        <TenantSectionNav tenantId={tenantId} />
        <div className="min-w-0">
          <PageTopFrame
            on={look !== undefined}
            level={2}
            title={section}
          >
            {children}
          </PageTopFrame>
        </div>
      </div>
    </div>
  );
}

/**
 * The one exception to "no sub-page without a live tenant": an ERASED client's Closing page.
 *
 * Erasure marks the organisation deleted, and the directory read filters deleted
 * organisations, so it answers 404 — which would leave the erasure certificate (the DPDP
 * record of what was destroyed and when) unreachable. The closure and erasure reads are
 * deliberately answerable after erasure, so this route alone is mounted on a 404. Every
 * other route, and every other error on this one, keeps the refusal above.
 */
function isErasedClosureRead(error: unknown, tenantId: string, pathname: string): boolean {
  const onClosure = pathname.replace(/\/$/, "") === `/admin/tenants/${tenantId}/closure`;
  return onClosure && error instanceof ApiProblem && error.status === 404;
}

/**
 * A minimal header and no section menu: every other section 404s for an erased client.
 * The heading says "Erased client" only once the closure read (shared with the page, so a
 * cache hit) confirms `erased_at`; a 404 for an id that never existed must not be told it
 * was erased, and the page shows that read's own refusal.
 */
function ErasedClientShell({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const closure = useClosure(tenantId);
  const erased = closure.data?.erased_at != null;
  return (
    <div className="space-y-6 pb-12">
      <header>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-title text-ink">
            {erased ? "Erased client" : "Client not available"}
          </h1>
          {erased && <StatusPill tone="stop">Erased</StatusPill>}
        </div>
        {erased && (
          <p className="mt-1 text-body text-ink-muted">
            Records erased. Only the closing record and certificate remain.
          </p>
        )}
      </header>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
/** The pages that show one billing month, which is handed on between them. */
const MONTHLY: ReadonlySet<string> = new Set(["/spend", "/invoice"]);

/** The plan as a phrase that stands without a label: "Credits" alone read as a heading for
 *  nothing. */
function planInHeader(tier: string): string {
  const label = planLabel(tier);
  return label.startsWith("Credits") ? `On credits${label.slice("Credits".length)}` : label;
}

function TenantHeader({ tenant }: { tenant: TenantSummary }) {
  const labelOf = useBusinessTypeLabel();
  const look = useLook();
  const typeLabel = tenant.vertical_template ? labelOf(tenant.vertical_template) : "";
  return (
    // A div, not a <header>: the console's own header is the page banner, and a second one is a duplicate landmark (axe).
    <div data-tenant-header className="flex items-start justify-between gap-x-4 sm:gap-x-6 2xl:gap-x-12">
      <div className="min-w-0 flex-1 2xl:flex-initial">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1
            className={
              look
                ? // Smaller than the page's own title under the menu, which is what is being read.
                  "min-w-0 text-heading text-ink [overflow-wrap:anywhere]"
                : "min-w-0 break-words text-title text-ink"
            }
          >{tenant.name}</h1>
          <StatusPill tone={lookup(TENANT_STATUS_TONE, tenant.status) ?? "neutral"}>
            {tenantStateLabel(tenant.status)}
          </StatusPill>
          {/* Outbound is refused pre-dispatch at the ceiling (TRD §9). */}
          {tenant.capped && <StatusPill tone="stop">Limit reached</StatusPill>}
        </div>
        <p className="mt-1 text-meta text-ink-muted">
          /c/{tenant.slug} · {planInHeader(tenant.plan_tier)}
          {typeLabel ? ` · ${typeLabel}` : ""}
        </p>
        {tenant.status === "onboarding" && <OnboardingNote tenantId={tenant.id} />}
        {/* Credit left on every page of the client, minutes first (founder, 10 Oct 2026):
            "why did their calls stop" is asked from every section, not only from Credits. */}
        {tenant.credit_inr !== undefined && tenant.plan_tier !== "managed" && (
          <p className="mt-0.5 text-meta">
            <span className="text-ink-muted">Credit left </span>
            <CreditLeft credit={tenant} compact />
          </p>
        )}
      </div>
      {/* `?view=admin` selects the impersonating credential (admin token +
          X-Impersonate-Org) in the client shell and grants nothing; the API verifies the
          admin identity regardless (lib/api/session.tsx). The label never says
          "read-only": since D-587 a view-as session can change the account. */}
      <Link
        href={viewAsHref(tenant.slug)}
        // Bordered, not filled: every section below owns its own one primary action, and
        // a green button in the header of every page would be a second one on each.
        // On a phone the eye alone, beside the name: a full-width button pushed the page down.
        className={`${SECONDARY_BUTTON} shrink-0 2xl:mr-auto max-sm:size-11 max-sm:justify-center max-sm:px-0`}
      >
        <Eye aria-hidden className="h-4 w-4" />
        <span className="max-sm:sr-only">View as client</span>
      </Link>
    </div>
  );
}

/**
 * The section menu (founder, 12 Nov 2026: the twenty pages wrapped into four unlabeled rows).
 * Two levels, the way a settings area with many pages is usually navigated: one row of the
 * groups, underlined like the console's tabs, and under it the pages of the open group
 * when it has more than one. A group's tab opens the page already open in it, else its
 * first. Every page is two clicks away at most, and the command palette still lists all.
 *
 * The rows sit above the page at every width, so the page keeps its full width: a side
 * column took 240px beside the open sidebar and tables under it scrolled sideways.
 *
 * `aria-current="true"` marks the open page only, rather than `"page"`: the sidebar's
 * Clients entry already carries `"page"` for every client route, and a document with two
 * "current page" claims answers "where am I" twice.
 */
export function TenantSectionNav({ tenantId }: { tenantId: string }) {
  const pathname = usePathname() ?? "";
  const look = useLook();
  const chosen = `font-semibold ${look ? "text-brand-strong" : "text-ink"}`;
  const month = useSearchParams()?.get("month") ?? null;
  const current = currentTenantSection(tenantId, pathname);
  const openGroup = TENANT_SECTION_GROUPS.find((group) =>
    group.items.some((item) => item === current),
  );
  const groupRef = useRef<HTMLAnchorElement>(null);
  const pageRef = useRef<HTMLAnchorElement>(null);

  // On a phone the open group or page can sit off the end of its row.
  useEffect(() => {
    scrollRowTo(groupRef.current);
    scrollRowTo(pageRef.current);
  }, [current]);

  return (
    <nav aria-label="Client sections" className="space-y-3">
      <ScrollRegion
        label="Client sections"
        edgeCue="fade"
        className="border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <ul className={`flex w-max ${look ? "gap-6 sm:gap-4 xl:gap-6" : "gap-6"}`}>
          {TENANT_SECTION_GROUPS.map((group) => {
            const open = group === openGroup;
            const target = open && current ? current : group.items[0];
            const single = group.items.length === 1;
            return (
              <li key={group.label}>
                <Link
                  ref={open ? groupRef : undefined}
                  href={tenantSectionHref(tenantId, target)}
                  aria-current={open && single ? "true" : undefined}
                  className={`-mb-px flex h-10 items-center whitespace-nowrap border-b-2 text-body outline-none transition-colors duration-(--duration-fast) focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:h-11 ${
                    open
                      ? look
                        ? "border-brand-strong font-semibold text-brand-strong"
                        : "border-brand-strong font-emphasis text-ink"
                      : "border-transparent text-ink-muted hover:text-ink"
                  }`}
                >
                  {group.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollRegion>
      {openGroup && openGroup.items.length > 1 && (
        // One row at every width, scrolled sideways like the groups above it, so the page under
        // it starts at the same height whichever group is open.
        <ScrollRegion
          label={`${openGroup.label} pages`}
          edgeCue="fade"
          className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
        <ul aria-label={openGroup.label} className="flex w-max gap-5">
          {openGroup.items.map((section) => {
            const on = section === current;
            return (
              <li key={section.path}>
                <Link
                  ref={on ? pageRef : undefined}
                  href={`${tenantSectionHref(tenantId, section)}${month && MONTHLY.has(section.path) ? `?month=${encodeURIComponent(month)}` : ""}`}
                  aria-current={on ? "true" : undefined}
                  className={`press flex h-8 items-center whitespace-nowrap rounded-sm text-meta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:min-h-11 ${
                    on ? chosen : "font-emphasis text-ink-muted hover:text-ink"
                  }`}
                >
                  {section.label}
                </Link>
              </li>
            );
          })}
        </ul>
        </ScrollRegion>
      )}
    </nav>
  );
}

/** The room left before the first word shown and after the open one, which the row's faded edges
    (`scroll-fade-x`) fall on. */
const EDGE = 24;

/**
 * Brings a link into view in the row that scrolls it, with the row starting on a whole word.
 * Not `scrollIntoView`: with `block: "nearest"` it also scrolls the page whenever the item is
 * below the fold. No smooth scroll: it runs on every navigation.
 */
function scrollRowTo(link: HTMLAnchorElement | null) {
  const list = link?.closest("ul");
  const row = list?.parentElement;
  if (!link || !list || !row) return;
  list.style.paddingRight = "";
  if (row.scrollWidth <= row.clientWidth) return;
  const origin = row.getBoundingClientRect().left - row.scrollLeft;
  const more = link.closest("li")?.nextElementSibling ? EDGE : 0;
  const needed = link.getBoundingClientRect().right + more - origin - row.clientWidth;
  const starts = [...list.querySelectorAll("a")].map(
    (each) => each.getBoundingClientRect().left - origin + parseFloat(getComputedStyle(each).paddingLeft) - EDGE,
  );
  const start = needed <= 0 ? 0 : (starts.find((at) => at >= needed) ?? needed);
  // The last links cannot reach the row's start by themselves.
  const short = start - (row.scrollWidth - row.clientWidth);
  if (short > 0) list.style.paddingRight = `${short}px`;
  row.scrollLeft = start;
}

/**
 * WHAT "ONBOARDING" IS WAITING FOR. The pill alone read as a verdict on the whole account
 * while it measures one thing: whether an owner has joined and the business profile has what
 * an agent needs to go live (`tenancy/onboarding.onboarding_finished`). KYC, the pledge and
 * payment are separate axes with their own sections, so they are not listed here.
 */
function OnboardingNote({ tenantId }: { tenantId: string }) {
  const owner = useOwnerStatus(tenantId);
  const profile = useAdminBusinessProfile(tenantId);
  const left = onboardingRemaining(owner, profile);
  if (left === null) return null;
  return (
    <p className="mt-0.5 text-meta text-ink-muted">
      {left.length === 0
        ? "Setup is finished. Turns Active on the next profile save, or set it on Account state."
        : `Onboarding until: ${left.join("; ")}.`}
    </p>
  );
}
