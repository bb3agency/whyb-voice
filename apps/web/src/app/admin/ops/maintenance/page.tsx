"use client";

import { useState, type Ref } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { Refused } from "@/components/admin/readFailure";
import { EmptyState } from "@/components/console/emptyState";
import { FoldPanel } from "@/components/console/foldPanel";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { NoticeBox, PRIMARY_BUTTON, ProblemNotice, Skeleton } from "@/components/ui";
import { useMaintenanceBoard, type MaintenanceBoard } from "@/lib/api/maintenance";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { CurrentWindow } from "./CurrentWindow";
import { ScheduleWindowDrawer } from "./windowForms";
import { WindowHistory } from "./WindowHistory";
import { CurrentWindowHeading, stateCopy } from "./windowState";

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
      <PageTop
        summaryPending={!access.refused && loading}
        summary={
          read?.current ? (
            <span className="text-ink">{stateCopy(read.current.state).what}</span>
          ) : (
            "Close the client portals for planned work, then open them again."
          )
        }
      />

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
          <ProblemNotice
            error={board.error}
            what="The maintenance board could not be read"
            note="This is not an empty schedule. Do not book a window until it reads."
            onRetry={() => void board.refetch()}
          />
        </Panel>
      ) : held === undefined ? (
        // TanStack pauses a query while the browser is offline: no data, no error, not
        // loading. That is no more "no window" than a failure is.
        <Panel>
          <NoticeBox tone="warn" title="The maintenance board could not be read">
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

      {read !== undefined && <WindowHistory history={read.history} />}

      <FoldPanel
        title="A window never hangs up a call or deletes anything"
        hint="Nor does it cancel a queued job or lock operators out."
        defaultOpen={false}
      >
        <p className="text-body text-ink-muted">
          The longest wait limits how long we wait before closing the portals. Work still
          running then carries on. This console, the health checks and the reports of finished
          calls stay open throughout.
        </p>
      </FoldPanel>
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
    <Panel as="section" className="space-y-2">
      <CurrentWindowHeading headingRef={headingRef} />
      <EmptyState
        align="start"
        message="No window is planned or open."
        hint="Only one window can be planned at a time."
        action={
          <button type="button" className={PRIMARY_BUTTON} disabled={!mayAct} onClick={() => setScheduling(true)}>
            Schedule a window
          </button>
        }
      />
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
