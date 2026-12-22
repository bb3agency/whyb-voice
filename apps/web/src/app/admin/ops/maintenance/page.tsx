"use client";

import { useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Disclosure, NoticeBox, PRIMARY_BUTTON, ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useMaintenanceBoard, type MaintenanceBoard } from "@/lib/api/maintenance";

import { CurrentWindow } from "./CurrentWindow";
import { ScheduleWindowDrawer } from "./windowForms";
import { WindowHistory } from "./WindowHistory";
import { CurrentWindowHeading, STATE_COPY } from "./windowState";

/**
 * Planned maintenance: schedule one window, watch it drain, and end it.
 *
 * The page carries no `<h1>`: the shell prints the nav label.
 */
export default function MaintenancePage() {
  const access = useAdminAccess("ops:manage", "plan or change maintenance");
  const ready = useMayRead(access);
  const board = useMaintenanceBoard(ready);
  const loading = !ready || board.isLoading;
  // A refetch that fails keeps the last `data`; the board is withheld then too, because a
  // stale "no window" invites a second booking over one the operator cannot see.
  const read: MaintenanceBoard | undefined =
    board.error === null && !access.refused ? board.data : undefined;

  return (
    <PageStack>
      <PageTop
        summaryPending={!access.refused && loading}
        summary={
          read?.current ? (
            <b>{STATE_COPY[read.current.state].what}</b>
          ) : (
            "Close the client portals for planned work, then open them again."
          )
        }
      />

      {access.reason !== null && (
        <Panel>
          <RestrictionNote reason={access.reason} />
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
      ) : read === undefined ? (
        // TanStack pauses a query while the browser is offline: no data, no error, not
        // loading. That is no more "no window" than a failure is.
        <Panel>
          <NoticeBox tone="warn" title="The maintenance board could not be read">
            <p>This is not an empty schedule. Do not book a window until it reads.</p>
          </NoticeBox>
        </Panel>
      ) : read.current !== null ? (
        <CurrentWindow window={read.current} mayAct={access.allowed} />
      ) : (
        <NoWindow leadHours={read.notice_lead_hours} mayAct={access.allowed} />
      )}

      {read !== undefined && <WindowHistory history={read.history} />}

      <Panel>
        <Disclosure
          variant="inline"
          title="A window never hangs up a call or deletes anything"
          subtitle="Nor does it cancel a queued job or lock operators out."
        >
          <p className="pb-3 text-body text-ink-muted">
            The longest wait limits how long we wait before closing the portals. Work still
            running then carries on. This console, the health checks and the reports of finished
            calls stay open throughout.
          </p>
        </Disclosure>
      </Panel>
    </PageStack>
  );
}

function NoWindow({ leadHours, mayAct }: { leadHours: number; mayAct: boolean }) {
  const [scheduling, setScheduling] = useState(false);
  return (
    <Panel as="section" className="space-y-2">
      <CurrentWindowHeading />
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
        <ScheduleWindowDrawer leadHours={leadHours} onClose={() => setScheduling(false)} />
      )}
    </Panel>
  );
}
