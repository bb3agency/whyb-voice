"use client";

import { Lightbulb } from "lucide-react";

import { TintCard } from "@/components/console/lightCards";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { formatIST } from "@/components/ui";
import { useBusinessCopy, type BusinessCopy } from "@/lib/api/businessCopy";
import type { Session } from "@/lib/api/client";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

/** What the owner asks Pip, in their own words, on "Refresh now". */
export const REFRESH_REQUEST = "Refresh my examples from my current business details.";

/**
 * Examples were written, but nothing the owner said shows what the business does with its
 * callers (each judgement must quote the owner's words): asking again would read the same
 * details, so the owner is pointed at the details instead. A save rewrites them by itself.
 */
export const NEEDS_DETAILS = "Add what your business offers to get examples.";

/**
 * YOUR EXAMPLES (D-827). The examples shown in empty fields across the dashboard, the
 * suggested script steps and the questions are written for this business from its details
 * and calls. This card says when they were last written and lets the owner ask Pip to write
 * them again; anything they typed is never changed, which the hint says because it is the
 * first thing an owner worries about.
 */
export function BusinessCopySection({ session, canWrite }: { session: Session; canWrite: boolean }) {
  const copy = useBusinessCopy(session);
  const refreshed = lastRefreshed(copy.data, copy.isPending, copy.isError);
  const unjudged = copy.data !== undefined && notJudged(copy.data);
  const again = copy.data?.generated_at ? "Refresh now" : "Retry";
  return (
    <div id="answers-examples" className="grid min-w-0 scroll-mt-24">
      <TintCard icon={Lightbulb} place="garden" title="Your examples">
        <div className="mt-3 space-y-2 text-body text-ink">
          {unjudged ? (
            copy.data?.generated_at ? (
              <p>{NEEDS_DETAILS}</p>
            ) : (
              <p>Still learning what your business does.</p>
            )
          ) : null}
          <p className={unjudged ? "text-meta text-ink-muted" : ""}>Sample text for empty boxes. Yours never changes.</p>
          {copy.data?.stop_message ? <p className="text-meta text-ink-muted">{copy.data.stop_message}</p> : null}
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-4">
          <AskAssistant
            label={unjudged ? again : "Refresh now"}
            prompt={REFRESH_REQUEST}
            disabled={!canWrite || copy.data?.refreshing === true}
          />
          <span aria-live="polite" className="text-meta text-ink-muted">
            {copy.data?.generated_at && !copy.data.refreshing ? <span className="sr-only">Last refreshed </span> : null}
            {refreshed}
          </span>
        </div>
      </TintCard>
    </div>
  );
}

/**
 * Nothing about what the business does has been judged yet (every capability's `applies`
 * is null) and no run is writing it now: until then screens use neutral wording, so the
 * owner is told it is still being learned and can ask for it again. Exported for the test.
 */
export function notJudged(data: BusinessCopy): boolean {
  return !data.refreshing && Object.values(data.capabilities).every((c) => c.applies === null);
}

/** When they were last written, in plain words. */
function lastRefreshed(data: BusinessCopy | undefined, pending: boolean, failed: boolean): string {
  if (pending) return "Checking…";
  if (failed || !data) return "Could not check just now";
  if (data.refreshing) return `${ASSISTANT_NAME} is writing them now`;
  if (!data.generated_at) return "Not written yet";
  return formatIST(data.generated_at);
}
