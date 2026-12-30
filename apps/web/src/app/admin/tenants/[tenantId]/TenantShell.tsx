"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { DoorClosed, Eye, IndianRupee, Link2, MoreHorizontal, Pause, Play } from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { Menu, type MenuItem } from "@/components/arc/menu";
import { useToast } from "@/components/arc/toast";
import { AheadLink } from "@/components/console/aheadLink";
import { Panel } from "@/components/console/panel";
import { PageTopFrame } from "@/components/console/pageTop";
import { PLACE_TAB, PLACE_TAB_ON } from "@/components/interior/tabs";
import { ProblemNotice, SECONDARY_BUTTON, ScrollRegion, Skeleton, formatCount } from "@/components/ui";
import { planLabel, useTenant, type TenantSummary } from "@/lib/api/admin";
import { ApiProblem } from "@/lib/api/client";
import { useClosure } from "@/lib/api/closure";
import { useAdminBusinessProfile } from "@/lib/api/businessProfile";
import { useOwnerStatus } from "@/lib/api/onboarding";
import { viewAsHref } from "@/lib/api/session";
import { useBusinessTypeLabel } from "@/lib/businessTypes";
import { useLook } from "@/lib/look";
import { lookup } from "@/lib/lookup";
import { formatPayableINR } from "@/lib/numberDisplay";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { useTabTitle } from "@/lib/tabTitle";
import { useOpenInView } from "@/lib/useOpenInView";
import { useNameInBar } from "@/app/admin/clientInBar";

import { HeaderSlot } from "./clientRows";
import { recordPaymentHref } from "./credits/acts";
import {
  TENANT_TABS,
  currentTenantSection,
  currentTenantTab,
  tenantBase,
  tenantSectionHref,
} from "./tenantSections";
import { TENANT_STATUS_TONE, tenantStateLabel } from "./statePill";
import { onboardingRemaining } from "./accountFacts";

/**
 * EVERY PAGE OF ONE CLIENT (D-661): the client's name, its state and the one action, then six
 * tabs (`tenantSections.ts`), each a page of rows.
 *
 * The layout owns the tenant read and its three non-answers. While the client is loading,
 * unreadable or missing, no sub-page mounts — so a sub-page never renders a body over a
 * client nobody has confirmed exists, and none of them repeats the guard. The read shares
 * `useTenant`'s query key, so a sub-page that also needs the record gets it from cache.
 *
 * Headings: the client's name is the document's `h1`. A tab's rows are `h2`.
 */
export function TenantShell({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const tenantQuery = useTenant(tenantId);
  const tenant = tenantQuery.data;
  const pathname = usePathname() ?? "";
  const look = useLook();
  const tab = currentTenantTab(tenantId, pathname);
  const section = currentTenantSection(tenantId, pathname);
  // A page under a tab (one agent) has a name of its own; a row's address does not.
  const record = section !== undefined && pathname.replace(/\/$/, "") !== tenantSectionHref(tenantId, section);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useTabTitle(tenant ? `${tenant.name}: ${tab?.label ?? "Overview"}` : "Clients");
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
    // A grey chip's own ground is the canvas's, so beside the client's name it takes the hairline's grey.
    <div
      className={
        look
          ? "space-y-4 [&_:is([data-tenant-header],[data-slot=page-top])]:[--chip-neutral:var(--line)]"
          : "space-y-4 pb-12"
      }
    >
      <TenantHeader tenant={tenant} onSlot={setSlot} />
      {tenantQuery.error ? (
        <ProblemNotice what="This client did not refresh." error={tenantQuery.error} onRetry={() => void tenantQuery.refetch()} />
      ) : null}
      <TenantSectionNav tenantId={tenantId} />
      <HeaderSlot.Provider value={slot}>
        <div className="min-w-0">
          {record ? (
            <PageTopFrame on={look !== undefined} level={2} title={section.label}>
              {children}
            </PageTopFrame>
          ) : (
            children
          )}
        </div>
      </HeaderSlot.Provider>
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
/** What an operator is asked first: the kind of business, the credit and the minutes it buys. */
function ClientFacts({ tenant }: { tenant: TenantSummary }) {
  const labelOf = useBusinessTypeLabel();
  const { credit_inr: credit, minutes_left: tiers, credit_unpacked_inr: loose } = tenant;
  const overdrawn = credit?.trim().startsWith("-") === true;
  // Nothing left on any voice: the client cannot place a call.
  const empty = tiers != null && tiers.length > 0 && tiers.every((tier) => tier.minutes <= 0);
  const facts: { text: string; alarm?: string }[] = [
    { text: tenant.vertical_template ? labelOf(tenant.vertical_template) : "" },
    // Every client pays from credit (D-707), so only another arrangement is said. "Credits" alone read
    // as a heading for nothing.
    { text: tenant.plan_tier === "prepaid" ? "" : planLabel(tenant.plan_tier).replace(/^Credits/, "On credits") },
    ...(tenant.plan_tier === "managed" || credit == null
      ? []
      : [{ text: overdrawn ? `Overdrawn: ${formatPayableINR(credit)}` : `${formatPayableINR(credit)} credit`, alarm: overdrawn ? "text-danger" : undefined }]),
    ...(tenant.plan_tier === "managed" || credit === undefined
      ? []
      : tiers && tiers.length > 0
        ? // The balance buys one or the other, so they are one fact.
          [{ text: tiers.map((tier, index) => `${formatCount(tier.minutes)}${index === 0 ? " min" : ""} on ${tier.label}`).join(", or "), alarm: empty ? "text-warn" : undefined }]
        : [{ text: credit === null ? "" : "On trial" }]),
    // Minutes are priced pack by pack: without this, no minutes beside a balance reads as a mistake.
    { text: loose && /[1-9]/.test(loose) ? `${formatPayableINR(loose)} not in a pack yet` : "" },
  ];
  return (
    <ul aria-label="About this client" className="mt-0.5 flex flex-wrap gap-x-3.5 text-body text-ink-muted">
      {facts.map(({ text, alarm }, index) =>
        text && facts.findIndex((fact) => fact.text === text) === index ? (
          <li key={text} className={`tabular-nums ${alarm ? `font-semibold ${alarm}` : ""}`}>
            {text}
          </li>
        ) : null,
      )}
    </ul>
  );
}

function TenantHeader({ tenant, onSlot }: { tenant: TenantSummary; onSlot: (slot: HTMLElement | null) => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useNameInBar(heading, tenant.name);
  return (
    // A div, not a <header>: the console's own header is the page banner, and a second one is a duplicate landmark (axe).
    <div data-tenant-header className="flex flex-wrap items-start gap-x-2 gap-y-3 sm:items-center">
      <div className="min-w-0 flex-1 pr-2 sm:pr-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 ref={heading} className="min-w-0 text-page font-medium! text-ink [overflow-wrap:anywhere]">{tenant.name}</h1>
          <StatusPill tone={lookup(TENANT_STATUS_TONE, tenant.status) ?? "neutral"}>
            {tenantStateLabel(tenant.status)}
          </StatusPill>
          {/* Outbound is refused pre-dispatch at the ceiling (TRD §9). */}
          {tenant.capped && <StatusPill tone="stop">Limit reached</StatusPill>}
        </div>
        <ClientFacts tenant={tenant} />
        {tenant.status === "onboarding" && <OnboardingNote tenantId={tenant.id} />}
      </div>
      {/* The open tab's own buttons, on a line under the name on a phone. */}
      <div
        ref={onSlot}
        className="flex flex-wrap items-center gap-2 empty:hidden max-sm:order-last max-sm:w-full max-sm:[&>*]:flex-auto max-sm:[&>*]:justify-center"
      />
      <div className="flex shrink-0 items-center gap-2">
        {/* `?view=admin` selects the impersonating credential (admin token +
            X-Impersonate-Org) in the client shell and grants nothing; the API verifies the
            admin identity regardless (lib/api/session.tsx). The label never says
            "read-only": since D-587 a view-as session can change the account. */}
        <Link
          href={viewAsHref(tenant.slug)}
          // Bordered, not filled: the open tab owns the one primary action. On a phone the eye alone.
          className={`${SECONDARY_BUTTON} max-sm:size-11 max-sm:justify-center max-sm:px-0`}
        >
          <Eye aria-hidden className="h-4 w-4" />
          <span className="max-sm:sr-only">View as client</span>
        </Link>
        <ClientMenu tenant={tenant} />
      </div>
    </div>
  );
}

/** What is done to the account as a whole, from any tab. Each opens the row that asks for it. */
function ClientMenu({ tenant }: { tenant: TenantSummary }) {
  const { toast } = useToast();
  const base = tenantBase(tenant.id);
  const closed = tenant.status === "churned";
  const address = `/c/${tenant.slug}`;
  const items: MenuItem[] = [
    // A closed account takes no payment and cannot be suspended.
    ...(closed || tenant.plan_tier === "managed"
      ? []
      : [{ id: "pay", label: "Record a payment", icon: <IndianRupee aria-hidden className="h-4 w-4" />, href: recordPaymentHref(tenant.id) }]),
    {
      id: "address",
      label: "Copy their web address",
      detail: address,
      icon: <Link2 aria-hidden className="h-4 w-4" />,
      onSelect: () => {
        // Whole, on the clients' own hostname: the path alone opens nothing when pasted in a chat.
        const link = new URL(clientConsoleUrl(address), window.location.origin).href;
        void navigator.clipboard?.writeText(link).then(
          () => toast({ kind: "success", title: "Copied", description: link }),
          () => toast({ kind: "info", title: "Not copied", description: link }),
        );
      },
    },
    ...(closed
      ? []
      : [
          {
            id: "state",
            label: tenant.status === "suspended" ? "Reactivate the account" : "Suspend the account",
            icon: tenant.status === "suspended" ? <Play aria-hidden className="h-4 w-4" /> : <Pause aria-hidden className="h-4 w-4" />,
            href: `${base}/lifecycle`,
            separated: true,
          },
        ]),
    {
      id: "close",
      label: closed ? "The closing record" : "Close the account",
      icon: <DoorClosed aria-hidden className="h-4 w-4" />,
      href: `${base}/closure`,
      separated: closed,
      tone: closed ? undefined : "danger",
    },
  ];
  return (
    <Menu
      label={`Actions for ${tenant.name}`}
      items={items}
      trigger={
        <button
          type="button"
          aria-label={`More actions for ${tenant.name}`}
          className={`${SECONDARY_BUTTON} size-9 justify-center px-0! touch:size-11`}
        >
          <MoreHorizontal aria-hidden className="h-4 w-4" />
        </button>
      }
    />
  );
}

/**
 * The six tabs. `aria-current="true"` marks the open one rather than `"page"`: the sidebar's
 * Clients entry already carries `"page"` for every client route, and a document with two
 * "current page" claims answers "where am I" twice.
 */
export function TenantSectionNav({ tenantId }: { tenantId: string }) {
  const pathname = usePathname() ?? "";
  const open = currentTenantTab(tenantId, pathname);
  const row = useRef<HTMLUListElement>(null);
  useOpenInView(row, open?.label ?? "");
  return (
    <nav aria-label="Client sections" data-place="green" data-client-tabs>
      <ScrollRegion label="Client sections" edgeCue="fade" className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul ref={row} className="flex w-max gap-2">
          {TENANT_TABS.map((tab) => (
            <li key={tab.label}>
              <AheadLink
                href={tenantSectionHref(tenantId, tab)}
                aria-current={tab === open ? "true" : undefined}
                className={`${PLACE_TAB} ${tab === open ? PLACE_TAB_ON : ""}`}
              >
                {tab.label}
              </AheadLink>
            </li>
          ))}
        </ul>
      </ScrollRegion>
    </nav>
  );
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
        ? "Setup is finished. Turns Active on the next profile save, or set it on Account, Account state."
        : `Onboarding until: ${left.join("; ")}.`}
    </p>
  );
}
