import { Panel, PageColumns, PageStack } from "@/components/console/panel";
import { PageTop } from "@/components/console/pageTop";
import { Skeleton } from "@/components/ui";

const QUEUE = "/admin/qa-sampling";

/**
 * One sampled call on its way: the way back, a grey name and the review's two columns, the same
 * while the code arrives (`loading.tsx`) and while the call is read, so the title stands still.
 */
export function ReviewWaiting({ queueHref = QUEUE }: { queueHref?: string }) {
  return (
    <PageStack>
      <PageTop
        back={{ href: queueHref, label: "Call quality checks" }}
        titleControl={
          <>
            <span className="sr-only">Opening the call…</span>
            <span aria-hidden className="inline-block h-6 w-48 rounded bg-ink/[0.06] motion-safe:animate-pulse" />
          </>
        }
        summaryPending
      />
      <PageColumns
        side={
          <Panel>
            <Skeleton rows={5} label="Loading the sampled call" />
          </Panel>
        }
      >
        <div aria-hidden>
          <Panel>
            <Skeleton rows={10} />
          </Panel>
        </div>
      </PageColumns>
    </PageStack>
  );
}
