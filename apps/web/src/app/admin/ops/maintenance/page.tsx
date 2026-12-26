"use client";

import { useState, type Ref } from "react";
import { CalendarClock, Info } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowValue } from "@/components/console/rowValue";
import { NoticeBox, PRIMARY_BUTTON, Skeleton } from "@/components/ui";
import { useMaintenanceBoard, type MaintenanceBoard } from "@/lib/api/maintenance";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { CurrentWindow } from "./CurrentWindow";
import { ScheduleWindowDrawer } from "./windowForms";
import { WindowHistory } from "./WindowHistory";
import { CurrentWindowHeading } from "./windowState";

/**
 * Planned maintenance: schedule one window, watch it drain, and end it.
 *
 * The page carries no `<h1>`: the shell prints the nav label.
 */
export default function MaintenancePage() {
  const access = useAdminAccess("ops:manage", "plan or change maintenance");
  const ready = useMayRead(access);
  const board = useMaintenanceBoard(ready);
  // Planning, calling off and ending a window each put another card in this one's place.
  const heading = useArrivalFocus();
  const loading = !ready || board.isLoading;
  // A refetch that fails keeps the last `data`; the board is out of sight then too, because a
  // stale "no window" invites a second booking over one the operator cannot see. It is not taken
  // down: a window may be half planned in its drawer, and the server refuses a second one.
  const held: MaintenanceBoard | undefined = access.refused ? undefined : board.data;
  const read = board.error === null ? held : undefined;

  return (
    <PageStack>
      <CampaignTop list />
      {access.reason !== null && (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      )}

      {access.refused ? null : loading ? (
        <Panel>
          <Skeleton rows={4} label="Loading the maintenance board" />
        </Panel>
      ) : board.error !== null ? (
        <Panel>
          <ReadFailure
            error={board.error}
            what="The maintenance board did not load."
            note="This is not an empty schedule. Do not book a window until it reads."
            onRetry={() => void board.refetch()}
          />
        </Panel>
      ) : held === undefined ? (
        // TanStack pauses a query while the browser is offline: no data, no error, not
        // loading. That is no more "no window" than a failure is.
        <Panel>
          <NoticeBox tone="warn" title="The maintenance board did not load.">
            <p>This is not an empty schedule. Do not book a window until it reads.</p>
          </NoticeBox>
        </Panel>
      ) : null}

      {held !== undefined && !loading && (
        <div hidden={read === undefined} className="min-w-0">
          {held.current !== null ? (
            <CurrentWindow
              window={held.current}
              leadHours={held.notice_lead_hours}
              mayAct={access.allowed}
              headingRef={heading.ref}
              onStopped={heading.arrive}
            />
          ) : (
            <NoWindow
              leadHours={held.notice_lead_hours}
              mayAct={access.allowed}
              headingRef={heading.ref}
              onScheduled={heading.arrive}
            />
          )}
        </div>
      )}

      {/* These follow a card with no tabs over them, so Open all goes under the rows. */}
      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className={EVEN_ROWS}>
          {read !== undefined && <WindowHistory history={read.history} />}
          <FoldSection
            id="maintenance-what"
            title="What a window does"
            tone="compliance"
            icon={Info}
            value={<RowValue>Never hangs up a call or deletes anything</RowValue>}
          >
            <div className="max-w-prose space-y-2 text-body text-ink-muted">
              <p>
                It closes the client portals for planned work, and answers callers with a message. It never hangs up
                a call or deletes anything. Nor does it cancel a queued job or lock operators out.
              </p>
              <p>
                The longest wait limits how long we wait before closing the portals. Work still
                running then carries on. This console, the health checks and the reports of finished
                calls stay open throughout.
              </p>
            </div>
          </FoldSection>
        </FoldGroup>
      </div>
    </PageStack>
  );
}

function NoWindow({
  leadHours,
  mayAct,
  headingRef,
  onScheduled,
}: {
  leadHours: number;
  mayAct: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onScheduled: () => void;
}) {
  const [scheduling, setScheduling] = useState(false);
  return (
    <Panel as="section">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <span
          aria-hidden
          data-place="green"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)"
        >
          <CalendarClock className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <CurrentWindowHeading headingRef={headingRef} />
          <p className="text-body text-ink-muted">
            No window is planned or open. Only one window can be planned at a time.
          </p>
        </div>
        <button type="button" className={PRIMARY_BUTTON} disabled={!mayAct} onClick={() => setScheduling(true)}>
          Schedule a window
        </button>
      </div>
      {scheduling && (
        <ScheduleWindowDrawer
          leadHours={leadHours}
          onScheduled={onScheduled}
          onClose={() => setScheduling(false)}
        />
      )}
    </Panel>
  );
}
