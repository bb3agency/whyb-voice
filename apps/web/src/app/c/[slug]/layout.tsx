"use client";

import { use, useState } from "react";
import { usePathname } from "next/navigation";

import { Providers } from "@/app/providers";
import { ToastProvider } from "@/components/arc/toast";
import { ClientLiveUpdates } from "@/components/live/LiveUpdates";
import { FrameGuard } from "@/components/frameGuard";
import { MaintenanceBanner, MaintenanceGate } from "@/components/maintenance";
import { OfflineBanner, SlowBanner } from "@/components/offline";
import { PaperworkProvider } from "@/components/paperwork/PaperworkProvider";
import { UpdatedAgreements } from "@/components/paperwork/UpdatedAgreements";
import { OutgoingStoppedNotice, PhoneServiceBanner } from "@/components/phoneService";
import { ShellNotices } from "@/components/shellNotices";
import { MAIN_CONTENT_ID, SHELL_MAIN_CLASS, SHELL_RAIL_CLASS } from "@/components/ui";
import { LeaveGuard } from "@/components/leaveGuard";
import { MainFocus } from "@/lib/mainFocus";
import { ClientRealmProvider } from "@/lib/api/session";
import { GUIDE_MAIN_CLASS, isFirstAgentGuide } from "@/lib/firstAgentGuide";
import { DocumentMark } from "@/lib/pageMark";

import { AccountDoor } from "./AccountDoor";
import { AccountTour } from "./AccountTour";
import { AccountWords, WordedSkipLink } from "./AccountWords";
import { ClientAnnouncements } from "./ClientAnnouncements";
import { ClientAgentRoster, ClientPageTop } from "./ClientPageTop";
import { ClientShellFallback } from "./ClientShellFallback";
import { ClientSidebar } from "./ClientSidebar";
import { ClientTopHeader, CreditStrip } from "./ClientTopHeader";
import { PhoneBar } from "./PhoneBar";
import { DisputeNotice, SuspendedNotice } from "./SuspendedNotice";
import { TrialBanner } from "./TrialBanner";
import { ViewAsBanner } from "./ViewAsBanner";
import { WrongAccountRedirect } from "./WrongAccountRedirect";

/**
 * The client console's app shell.
 *
 * Every route under `/c/<slug>` renders inside it, so the things it gets wrong, it
 * gets wrong twenty times. Two of those are worth naming here because they are easy
 * to reintroduce: the nav is ONE list that both the sidebar and the page title read
 * (a second copy is how a renamed screen keeps its old title in the header), and
 * every destination in it is a route that exists — a nav entry pointing at a 404 is
 * the frontend's version of the half-wired feature `scripts/check_wiring.py` refuses
 * on the backend.
 *
 * The pieces live beside it by subject: the sidebar (`ClientSidebar.tsx`), the top bar
 * with its counters and the assistant (`ClientTopHeader.tsx`) and the operator banner
 * (`ViewAsBanner.tsx`). A layout module may export only Next's conventions, so they
 * cannot live in this file as exports.
 */

export default function ClientRealmLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  // "Meet your agent" has the window to itself: a new owner has nothing in the menu yet, and the
  // guide has its own way out. The notices over the bar stay.
  const guide = isFirstAgentGuide(usePathname());

  return (
    <Providers>
      {/* `ToastProvider` app-wide for this realm, so `useToast()` works on any screen the
          shell renders. Its notifications region is `fixed` (bottom middle, top on a phone), renders AFTER the
          shell subtree and is `pointer-events-none` with an empty `aria-live` polite region
          until a toast is fired — so it adds no landmark the a11y sweep flags, no focusable
          element ahead of `SkipLink`, and nothing to the DOM the "you are here" checks read.
          It wraps the shell (rather than sitting inside the scrolling `<main>`) so a toast
          survives navigation between screens and is not clipped by the shell's overflow. */}
      <ToastProvider>
        {/* The document scrolls by default; a shell that clips its own content is the only
            thing that needs the document to stop (`globals.css`). */}
        <DocumentMark name="data-pinned" />
        <div data-app-shell className="fixed inset-0 flex flex-col overflow-hidden bg-app font-sans">
          {/* FIRST focusable thing in the shell, and outside `ClientRealmProvider` on
              purpose: the sidebar is 21 links, and a reader must be able to bypass them
              even while the session is still resolving and the fallback skeleton is what
              is on screen (WCAG 2.4.1, Level A). */}
          <WordedSkipLink />
          <MainFocus />
          <LeaveGuard />
          <ClientRealmProvider
            slug={slug}
            // The frame (sidebar, top bar, page name) while the session is checked, with the
            // skeleton only where the page goes; its `<main>` carries the skip link's id.
            fallback={<ClientShellFallback slug={slug} />}
          >
            {/* The screens in the language the account chose; English passes straight through. */}
            <AccountWords waiting={<ClientShellFallback slug={slug} />}>
            {/* Every feed on every screen refetches when the change stream says it moved
                (D-774). Inside the realm provider, so it uses this tab's session. */}
            <ClientLiveUpdates />
            {/* A refusal for paperwork opens its acceptance in place, on any screen. */}
            <ClientAgentRoster>
            <PaperworkProvider>
            <UpdatedAgreements />
            <WrongAccountRedirect slug={slug} />
            <AccountDoor>
              {/* Whose account an operator is in: over everything, and never folded away. */}
              <ViewAsBanner slug={slug} />
              {guide ? null : <ClientTopHeader slug={slug} onMenuToggle={() => setIsMobileOpen(true)} />}
            <div className="flex min-h-0 flex-1">
            {guide ? null : (
              <ClientSidebar slug={slug} isMobileOpen={isMobileOpen} onClose={() => setIsMobileOpen(false)} />
            )}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {/* `tabIndex={-1}` is what makes `SkipLink` actually skip: following a
                  fragment scrolls to the target but only MOVES FOCUS if the target is
                  focusable, so without it the next Tab resumes inside the navigation the
                  reader just asked to leave. */}
              <main
                id={MAIN_CONTENT_ID}
                tabIndex={-1}
                className={guide ? GUIDE_MAIN_CLASS : SHELL_MAIN_CLASS}
              >
                {/* THE DOOR. Inside the shell, so a locked-out client sees their own
                    console with a message in it rather than a bare error page — and
                    wrapping `children` rather than the layout, so the sidebar, the header
                    and the skip link all survive the window. It renders `children`
                    untouched unless the platform has actually refused us with a
                    maintenance 503. */}
                <div className={guide ? "contents" : SHELL_RAIL_CLASS}>
                  {/* About the whole console rather than this page, so over its title. Each draws
                      nothing on an ordinary day. */}
                  <ShellNotices edge={guide}>
                    <Notices slug={slug} />
                  </ShellNotices>
                  <ClientPageTop slug={slug}>
                    <MaintenanceGate>{children}</MaintenanceGate>
                  </ClientPageTop>
                </div>
              </main>
              {/* Under 768px: Home, Leads, Calls, Pip and the menu (W12.5). */}
              <PhoneBar slug={slug} onMore={() => setIsMobileOpen(true)} />
              <AccountTour />
            </div>
            </div>
            </AccountDoor>
            </PaperworkProvider>
            </ClientAgentRoster>
            </AccountWords>
          </ClientRealmProvider>
        </div>
      </ToastProvider>
    </Providers>
  );
}

/** In a fragment: `ShellNotices` counts what these draw, so nothing may stand round them. */
function Notices({ slug }: { slug: string }) {
  return (
    <>
      <OfflineBanner />
      <SlowBanner />
      <FrameGuard part="phone service notice">
        <PhoneServiceBanner />
      </FrameGuard>
      <FrameGuard part="paused calls notice">
        <OutgoingStoppedNotice />
      </FrameGuard>
      <FrameGuard part="suspension notice">
        <SuspendedNotice />
        <DisputeNotice />
      </FrameGuard>
      {/* Phones only: the bar has no room for the credit chip there. */}
      <FrameGuard part="credit notice">
        <CreditStrip slug={slug} />
      </FrameGuard>
      <FrameGuard part="maintenance notice">
        <MaintenanceBanner />
      </FrameGuard>
      <FrameGuard part="announcements">
        <ClientAnnouncements slug={slug} />
      </FrameGuard>
      {/* Only when the trial needs acting on (its last day, its free minutes nearly gone, or
          ended unpaid); on an ordinary trial day the chip in the bar has it. */}
      <FrameGuard part="trial notice">
        <TrialBanner />
      </FrameGuard>
    </>
  );
}
