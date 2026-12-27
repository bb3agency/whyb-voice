"use client";

import { ScrollText } from "lucide-react";
import { useState } from "react";

import { ToolFold } from "@/app/admin/ops/ToolFold";
import type { OpsAccess } from "@/app/admin/ops/opsAccess";
import { OffsetPager, PagedRows } from "@/components/admin/kit";
import { EmptyState } from "@/components/console/emptyState";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import {
  PLATFORM_ACTIVITY_PAGE_SIZE,
  usePlatformActivity,
  type PlatformActivityEntry,
} from "@/lib/api/platformActivity";
import { plainWords } from "@/lib/plainWords";

/** A failed sign-in has no known author, and an admin who was removed has no name left. */
function somebody(entry: PlatformActivityEntry): string {
  return entry.actor_label ?? (entry.action.startsWith("auth.") ? "Not known who" : "An admin no longer here");
}

/** "platform.config_set" reads "Config set": the row says where it happened by being here. */
export function actWords(action: string): string {
  const [subject = "", ...rest] = action.split(".");
  return plainWords(["platform", "ops", "admin", "auth"].includes(subject) && rest.length > 0 ? rest.join("_") : [subject, ...rest].join("_"));
}

/** What it was done to: its own name, or the kind of thing it is. An id says nothing here. */
function onWhat(entry: PlatformActivityEntry): string | null {
  if (entry.object_label) return entry.object_label;
  return entry.object_type ? plainWords(entry.object_type) : null;
}

export function PlatformActivityPanel({ access }: { access: OpsAccess }) {
  const [offset, setOffset] = useState(0);
  const activity = usePlatformActivity(offset, access.allowed);
  const newest = usePlatformActivity(0, access.allowed).data?.entries[0];
  if (!access.allowed) return null;
  const page = activity.data;
  return (
    <ToolFold
      id="admin-activity"
      title="What admins did"
      description="Settings, keys, prices, switches and sign-ins, with who did each. What was done to one client is on that client's Activity page."
      tone="compliance"
      icon={ScrollText}
      read={activity.error && !page ? "failed" : page ? "read" : "reading"}
      value={newest ? `Last: ${somebody(newest)}, ${formatIST(newest.at)}` : "Nothing yet"}
    >
      {!page ? (
        activity.error ? (
          <ProblemNotice error={activity.error} what="The list did not load." onRetry={() => void activity.refetch()} />
        ) : (
          <Skeleton rows={5} />
        )
      ) : page.entries.length === 0 ? (
        <EmptyState align="start" message="Nothing has been recorded yet." />
      ) : (
        <div className="space-y-3">
          <ReadAgainFailed what="The list did not refresh." read={activity} />
          <PagedRows busy={activity.isPlaceholderData}>
            <ul aria-label="What admins did" className="divide-y divide-line">
              {page.entries.map((entry) => (
                <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
                  <p className="text-body text-ink [overflow-wrap:anywhere]">
                    {actWords(entry.action)}
                    {onWhat(entry) && <span className="text-ink-muted">: {onWhat(entry)}</span>}
                  </p>
                  {entry.reason && <p className="text-body text-ink-muted [overflow-wrap:anywhere]">“{entry.reason}”</p>}
                  <p className="text-meta text-ink-muted">
                    {somebody(entry)} · {formatIST(entry.at, { year: true })}
                  </p>
                </li>
              ))}
            </ul>
          </PagedRows>
          {page.total > page.entries.length && (
            <OffsetPager
              offset={page.offset}
              shown={page.entries.length}
              total={page.total}
              pageSize={PLATFORM_ACTIVITY_PAGE_SIZE}
              busy={activity.isPlaceholderData}
              onOffset={setOffset}
              previousLabel="Newer"
              nextLabel="Older"
            />
          )}
        </div>
      )}
    </ToolFold>
  );
}
