"use client";


import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { WaitingFigures, WaitingTable } from "@/components/arc/waiting";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  DEFAULT_WINDOW_DAYS,
  ANSWER_NOTE,
  RECOGNISER_NOTE,
  WINDOW_CHOICES,
  formatMs,
  formatSeconds,
  useReplyTimes,
  windowLabel,
} from "@/lib/api/replyTimes";
import { useKeptState } from "@/lib/keptState";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";

import { ReadFailure, Refused } from "@/components/admin/readFailure";

import { OverTargetSummary, ReplyTimesReport } from "./ReplyTimesReport";

/**
 * The console half of `GET /v1/ops/reply-times` (D-770): how long callers waited for the
 * first word of an answer, as the voice platform measured it on each call, across every
 * client, with each turn's split by turn detection (D-902). `ops:manage` gates the read; the gate is `!refused` so an operator is not locked
 * out while `/v1/admin/me` is still in flight (`access.ts`: the API is the enforcement).
 */
export function ReplyTimesScreen() {
  // Found again on the way back from a client or a call the report opened.
  const [days, setDays] = useKeptState("ops.reply-times:days", DEFAULT_WINDOW_DAYS);
  const access = useAdminAccess("ops:manage", "read the voice response-time report");
  const report = useReplyTimes(days, useMayRead(access));
  const data = report.data;

  useCopilotSurface({
    route: "/admin/ops/reply-times",
    title: "Voice response time",
    realm: "admin",
    saves: "view",
    fields: [
      {
        id: "reply-window-days",
        label: "Window (days)",
        type: "select",
        value: String(days),
        options: WINDOW_CHOICES.map((choice) => ({
          value: String(choice),
          label: `Last ${windowLabel(choice)}`,
        })),
      },
    ],
    facts: access.refused
      ? [{ key: "report", label: "The report", value: "withheld — this admin account may not read it" }]
      : data
        ? [
            { key: "window_days", label: "Window shown (days)", value: String(data.window_days) },
            {
              key: "measures",
              label: "What the waits measure",
              value: ANSWER_NOTE,
            },
            {
              key: "targets",
              label: "Targets for the wait for an answer (usual / slow)",
              value: `${formatMs(data.typical_target_ms)} / ${formatMs(data.slow_target_ms)}`,
            },
            {
              key: "calls",
              label: "Calls with an answer time / with any reply time / finished",
              value: `${data.overall.calls_answer_measured} / ${data.overall.calls_measured} / ${data.overall.calls}`,
            },
            {
              key: "typical",
              label: "Usual wait for an answer (median of each call's median)",
              value: formatMs(data.overall.answer_typical_ms),
            },
            {
              key: "slow",
              label: "Slow wait for an answer (90th percentile of each call's p90)",
              value: formatMs(data.overall.answer_slow_ms),
            },
            {
              key: "first_sound",
              label: "Usual wait for the first sound, a filler line included",
              value: formatMs(data.overall.first_sound_typical_ms),
            },
            {
              key: "split",
              label:
                "Median answer by turn detection, with wait before decision / Ear check / model's first sentence / voice",
              value:
                data.split_by_turn_detection
                  .map(
                    (row) =>
                      `${row.turn_detection}: ${formatMs(row.answer_ms)} (${formatMs(row.wait_before_decision_ms)} / ${formatMs(row.ear_check_ms)} / ${formatMs(row.model_first_sentence_ms)} / ${formatMs(row.voice_ms)}) over ${row.turns_timed} turns`,
                  )
                  .join("; ") || "no turns timed",
            },
            {
              key: "recogniser",
              label: "What the waits leave out",
              value: RECOGNISER_NOTE,
            },
            {
              key: "first_word",
              label:
                "First word, our own call loop: typical / slow; time to connect; cold starts and the longest",
              value: data.first_word
                ? `${formatMs(data.first_word.typical_ms)} / ${formatMs(data.first_word.slow_ms)}; ${formatSeconds(data.first_word.connect_typical_s)}; ${data.first_word.cold_starts}, ${formatSeconds(data.first_word.cold_start_worst_s)}`
                : "no call timed it",
            },
            {
              key: "over",
              label: "Calls over target",
              value: String(data.overall.calls_over_target),
            },
            {
              key: "slow_reply_problems",
              label: "Calls with a reply over 5 seconds",
              value: String(data.overall.slow_reply_problems),
            },
            {
              key: "worst_clients",
              label: "Clients with the most calls over target",
              value:
                data.by_client
                  .filter((row) => row.calls_over_target > 0)
                  .slice(0, 5)
                  .map((row) => `${row.client_name}: ${row.calls_over_target}`)
                  .join("; ") || "none",
            },
            {
              key: "empty",
              label: "Why there are no figures",
              value: data.empty_reason ?? "there are figures",
            },
          ]
        : [
            {
              key: "report",
              label: "The report",
              value: report.error ? "could not be read" : "still loading",
            },
          ],
    apply: (items) => {
      const window = items.find((item) => item.field_id === "reply-window-days");
      if (window === undefined) return;
      const chosen = Number(asText(window.value));
      if (WINDOW_CHOICES.includes(chosen)) setDays(chosen);
    },
  });

  const pending = !access.refused && !data && report.error == null;
  return (
    <PageStack>
      <PageTop
        summaryPending={pending && "Callers usually wait 1.3 s. 3 of 10 calls are over target."}
        summary={
          <>
            {data && !data.empty_reason ? (
              <OverTargetSummary report={data} />
            ) : pending ? null : (
              "How long callers waited for an answer, and where the wait went."
            )}{" "}
            <InfoTip label="What a wait is">
              <p>A wait runs from the caller stopping to the first word of the real answer.</p>
              <p>A filler line such as &ldquo;one moment&rdquo; does not end it.</p>
            </InfoTip>
          </>
        }
        actions={
          access.refused ? undefined : (
            <SegmentedControl
              fill
              label="Window"
              value={String(days)}
              onValueChange={(value) => setDays(Number(value))}
              options={WINDOW_CHOICES.map((choice) => ({
                value: String(choice),
                label: windowLabel(choice),
              }))}
            />
          )
        }
      />

      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : report.error != null ? (
        <Panel>
          <ReadFailure error={report.error} what="The response-time report could not be read" onRetry={() => void report.refetch()} />
        </Panel>
      ) : !data ? (
        <>
          <Panel>
            <WaitingFigures label="Loading the response-time report" />
          </Panel>
          <Panel>
            <WaitingTable rows={6} columns={6} />
          </Panel>
        </>
      ) : (
        <ReplyTimesReport report={data} />
      )}
    </PageStack>
  );
}
