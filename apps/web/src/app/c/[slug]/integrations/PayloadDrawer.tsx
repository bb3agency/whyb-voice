"use client";

import { useState } from "react";

import { Drawer } from "@/components/console/drawer";
import { formatFileSize } from "@/components/fileDrop";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { useDeliveryPayload } from "@/lib/api/integrations";

/** The body indented, field by field, or null where it is not whole JSON. */
function laidOut(body: string): string | null {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return null;
  }
}

/**
 * What we sent, for the one delivery someone opened. It opens over the log, so pressing View
 * always shows something, however long the log is.
 *
 * The exact copy comes first and is byte for byte: it is the record of what the destination
 * received. The laid-out view is for reading, and re-renders escapes and spacing.
 */
export function PayloadDrawer({
  payload,
  onClose,
}: {
  payload: ReturnType<typeof useDeliveryPayload>;
  onClose: () => void;
}) {
  const [view, setView] = useState("exact");
  const { data } = payload;
  const readable = data && !data.truncated ? laidOut(data.body) : null;
  return (
    <Drawer
      open
      onClose={onClose}
      title="What we sent"
      description="Exactly what it received, customer details included."
      width="lg"
      initialFocus="container"
    >
      {payload.isPending ? (
        <Skeleton rows={6} label="Opening…" />
      ) : payload.error ? (
        <ProblemNotice error={payload.error} />
      ) : data ? (
        <div className="space-y-3">
          {data.truncated ? (
            <p className="text-meta text-warn">
              Only the first part of this body is kept. The full body was {formatFileSize(data.original_bytes)}.
            </p>
          ) : null}
          {readable ? (
            <SegmentedControl
              label="Show it"
              value={view}
              onValueChange={setView}
              options={[
                { value: "exact", label: "Exactly as sent" },
                { value: "readable", label: "Easy to read" },
              ]}
            />
          ) : null}
          <pre
            role="region"
            aria-label="Delivered payload"
            className="rounded-md bg-surface-muted p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {view === "readable" && readable ? readable : data.body}
          </pre>
        </div>
      ) : null}
    </Drawer>
  );
}
