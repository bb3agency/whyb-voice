"use client";

import Link from "next/link";
import { PhoneCall } from "lucide-react";

import { useClientNames } from "./useClientNames";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { NoticeBox, ProblemNotice, Skeleton, formatCount, formatIST } from "@/components/ui";
import { useCallCapacity, type CallCapacity } from "@/lib/api/callCapacity";

import { Facts } from "./Facts";
import type { OpsAccess } from "./opsAccess";
import { ToolFold, Wrong } from "./ToolFold";

/**
 * THE PHONE LINES EVERY CLIENT SHARES (D-1210). Primary job: *are there enough lines, and who waits
 * for one.* Read only: the numbers are set in Platform configuration, and one client's most on its
 * own Numbers page.
 */
export function CallCapacityPanel({ access }: { access: OpsAccess }) {
  const capacity = useCallCapacity(access.allowed);
  if (!access.allowed) return null;
  const data = capacity.data;
  const lowered = data?.carrier != null && data.carrier.working < data.carrier.setting;
  const short = data != null && data.clients_short > 0;
  return (
    <ToolFold
      id="phone-lines"
      title="Phone lines"
      description="How many calls every client can have together, and who waits for a line."
      read={capacity.error && !data ? "failed" : data ? "read" : "reading"}
      tone="test"
      icon={PhoneCall}
      value={
        data &&
        (short ? (
          <Wrong>{`Too few lines for ${clients(data.clients_short)}`}</Wrong>
        ) : lowered ? (
          <Wrong>The phone company gives us fewer</Wrong>
        ) : (
          `${formatCount(data.phone_lines_on)} of ${formatCount(data.lines)} in use`
        ))
      }
      chip={short || lowered ? "Look" : null}
      done={data != null && !short && !lowered}
    >
      {!data ? (
        capacity.error ? (
          <ProblemNotice error={capacity.error} what="The phone lines did not load." onRetry={() => void capacity.refetch()} />
        ) : (
          <Skeleton rows={4} />
        )
      ) : (
        <div className="space-y-5">
          <ReadAgainFailed what="The phone lines did not refresh." read={capacity} />
          {short && (
            <NoticeBox tone="stop" title={`${clients(data.clients_short)} cannot have the calls they are promised`}>
              More lines are needed for everybody calling now.
            </NoticeBox>
          )}
          <Now data={data} />
          {data.waiting.length > 0 ? (
            <Waiting data={data} />
          ) : (
            <p className="text-body text-ink-muted">Nobody waits for a line.</p>
          )}
        </div>
      )}
    </ToolFold>
  );
}

const clients = (n: number) => (n === 1 ? "1 client" : `${formatCount(n)} clients`);

function Now({ data }: { data: CallCapacity }) {
  const { carrier, finish_times: finish } = data;
  const calls = data.calls_on === 1 ? "1 call" : `${formatCount(data.calls_on)} calls`;
  return (
    <Facts
      rows={[
        ["In use", `${formatCount(data.phone_lines_on)} of ${formatCount(data.lines)} lines, ${calls}`],
        [
          "Kept for callers",
          `${formatCount(data.kept_for_callers)}${data.callers_need === null ? "" : `. Our busiest hour needs ${formatCount(data.callers_need)}`}`,
        ],
        ["Free for calls out", data.paused ? "None for a few seconds: the phone company refused one" : formatCount(data.free_for_calls_out)],
        ["Each client", `${formatCount(data.guaranteed_per_client)} always, up to ${formatCount(data.most_per_client)}`],
        ["Calling now", clients(data.clients_calling)],
        carrier && [
          "Phone company's limit",
          carrier.working < carrier.setting
            ? `Set to ${formatCount(carrier.setting)}, working to ${formatCount(carrier.working)}${carrier.working_until ? ` until ${formatIST(carrier.working_until)}` : ""}`
            : formatCount(carrier.setting),
        ],
        carrier?.last_refused_at && ["Last refused", formatIST(carrier.last_refused_at)],
        carrier?.compared_at && [
          "Its count and ours",
          `${formatCount(carrier.listed ?? 0)} and ${formatCount(carrier.counted ?? 0)}, ${formatIST(carrier.compared_at)}${carrier.accounts_unread > 0 ? `. ${formatCount(carrier.accounts_unread)} accounts did not answer` : ""}`,
        ],
        [
          "Finish times",
          finish.campaigns > 0
            ? `${formatCount(finish.inside_range)} of ${formatCount(finish.campaigns)} campaigns ended when we said`
            : "No campaign to check yet",
        ],
      ].filter((row): row is [string, string] => Array.isArray(row))}
    />
  );
}

function Waiting({ data }: { data: CallCapacity }) {
  const nameOf = useClientNames();
  return (
    <div>
      <h3 className="text-body font-semibold text-ink">Waiting for a line</h3>
      <ul className="mt-1 divide-y divide-line">
        {data.waiting.map((client) => (
          <li key={client.tenant_id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-body">
            <Link
              href={`/admin/tenants/${client.tenant_id}/numbers`}
              className="min-w-0 font-emphasis text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline"
            >
              {nameOf(client.tenant_id) ?? "Open the client"}
            </Link>
            <span className="tabular-nums text-ink-muted">
              {`${formatCount(client.calls_on)} of ${formatCount(client.most)} on, ${formatCount(client.calls_waiting)} waiting`}
            </span>
          </li>
        ))}
      </ul>
      {data.clients_waiting > data.waiting.length ? (
        <p className="text-meta text-ink-muted">{`and ${formatCount(data.clients_waiting - data.waiting.length)} more`}</p>
      ) : null}
    </div>
  );
}
