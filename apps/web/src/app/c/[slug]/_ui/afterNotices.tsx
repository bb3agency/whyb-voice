"use client";

import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { Skeleton } from "@/components/ui";

/**
 * A page's panels, under a notice that only some accounts have. Until it is known whether there
 * is one they load out of sight behind one waiting box, because a notice arriving over drawn
 * panels pushes the whole page down under the reader's finger. They stay mounted, so their own
 * reads do not wait for the notice's.
 */
export function AfterNotices({ ready, label, children }: { ready: boolean; label: string; children: ReactNode }) {
  return (
    <>
      {ready ? null : (
        <Panel>
          <Skeleton rows={12} label={label} />
        </Panel>
      )}
      <div className={ready ? "contents" : "hidden"}>{children}</div>
    </>
  );
}

/** Whether a read has said anything yet, a first failure included: a page never waits on retries. */
export const answered = (read: { isLoading: boolean; failureCount: number }) => !read.isLoading || read.failureCount > 0;
