"use client";

import Link from "next/link";

import { lastCallWords } from "@/app/admin/lastCall";
import { QueueList, QueueRow, RowFace, WHOLE_ROW_LINK } from "@/app/admin/QueueRow";
import { StatusPill } from "@/components/admin/kit";
import { EmptyState } from "@/components/console/emptyState";
import { PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { lookup } from "@/lib/lookup";
import { KYC_QUEUE_PAGE, useKycReviewQueue, type KycReviewItem } from "@/lib/api/kycReview";

const ID_TYPE_LABEL: Record<string, string> = { aadhaar: "Aadhaar", pan: "PAN" };

/** What was sent: either path needs the business certificate (`compliance/kyc_routes`), so it is always there. */
function papers(item: KycReviewItem): string {
  const id = item.owner_id_type ? (lookup(ID_TYPE_LABEL, item.owner_id_type) ?? item.owner_id_type) : null;
  const owner = [item.kyc_path === "digilocker" ? "DigiLocker" : null, id].filter(Boolean).join(", ");
  return owner ? `${owner} and certificate` : "Certificate";
}

/**
 * Clients whose identity verification waits for a reviewer (D-692), oldest submission
 * first. Each row opens the client's KYC page, where the files are reviewed and the
 * decision recorded. No `<h1>`: the shell takes the title from the nav list.
 */
export default function KycReviewsPage() {
  const queue = useKycReviewQueue();
  const items = queue.data;
  if (queue.isLoading || !items || items.length === 0) {
    return (
      <PageStack>
        <Panel>
          {queue.isLoading ? (
            <Skeleton rows={6} />
          ) : !items ? (
            <ProblemNotice
              error={queue.error ?? new Error("Identity reviews did not load.")}
              what="Identity reviews did not load."
              note="Someone may still be waiting."
              onRetry={() => void queue.refetch()}
            />
          ) : (
            <EmptyState message="Nothing is waiting for review." />
          )}
        </Panel>
      </PageStack>
    );
  }
  return (
    <PageStack>
      <QueueList
        label="Waiting for review"
        before={
          items.length >= KYC_QUEUE_PAGE ? (
            <p role="status" className="text-meta text-ink-muted">
              {`Showing the oldest ${KYC_QUEUE_PAGE}. More are waiting; decide these to see the rest.`}
            </p>
          ) : undefined
        }
      >
        {items.map((item) => (
          <QueueRow
            key={item.tenant_id}
            name={
              <Link href={`/admin/tenants/${item.tenant_id}/kyc`} className={WHOLE_ROW_LINK}>
                {item.name}
              </Link>
            }
            about={papers(item)}
            state={item.digilocker_required ? <StatusPill tone="warn">DigiLocker needed</StatusPill> : undefined}
            when={
              item.submitted_at ? (
                <span title={`Sent ${formatIST(item.submitted_at)} IST`}>
                  <span className="sr-only">Sent </span>
                  {lastCallWords(item.submitted_at)}
                </span>
              ) : undefined
            }
            action={<RowFace>Review</RowFace>}
          />
        ))}
      </QueueList>
    </PageStack>
  );
}
