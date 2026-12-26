"use client";

import Link from "next/link";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { StatusPill } from "@/components/console/statusPill";
import {
  CALLER_ID_COPY,
  CARRIER_LABEL,
  CONCURRENCY_COPY,
  FINDING_WHY,
  LINE_KIND_LABEL,
  STATUS_COPY,
  modeSummary,
} from "@/components/forwarding/copy";
import { ForwardingCodes, SwitchOffForwarding } from "@/components/forwarding/ForwardingCodes";
import { ForwardsToField } from "@/components/forwarding/ForwardsToField";
import { ModeChoice } from "@/components/forwarding/ModeChoice";
import { Finding, TestPanel } from "@/components/forwarding/TestPanel";
import {
  Disclosure,
  Fact,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatPhone,
} from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  DEFAULT_RING_SECONDS,
  useChangeLine,
  useForwarding,
  useRemoveLine,
  type ForwardedLine,
  type Forwarding,
  type ForwardingMode,
} from "@/lib/api/forwarding";
import { AskForMoreLines } from "@/components/callLines/AskForMoreLines";
import { AddCallLine } from "./AddCallLine";
import { useMyCallLines } from "@/lib/api/callLines";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ADD_ANOTHER } from "@/lib/phoneNumbersSection";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * "YOUR EXISTING NUMBER" on Phone numbers (D-746): the number callers already know, how its
 * calls reach the agent, the codes for the client's own phone and the test. Primary job: see
 * that forwarding works, and fix it when it does not. Each number is its own panel, titled by the number.
 */
export function ExistingNumberSection({ fromWhybHref }: { fromWhybHref: string }) {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const forwarding = useForwarding(session);
  const write = useWriteAccess(session, "org:manage", "change how your number forwards");
  const guide = href(`/c/${slug}/phone-number/existing-number`);
  const data = forwarding.data;

  return (
    <>
      <Panel className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </Panel>
      {data && data.lines.length > 0 ? (
        <>
          {forwarding.error && (
            <Panel>
              <ReadAgainFailed what="Your numbers did not load again." read={forwarding} />
            </Panel>
          )}
          {data.lines.map((line) => (
            <LineSettings
              key={line.id}
              session={session}
              line={line}
              whybNumbers={data.whyb_numbers}
              fromWhybHref={fromWhybHref}
              allowed={write.allowed}
              testingAvailable={data.testing_available}
            />
          ))}
          {write.allowed && data.whyb_numbers.length > 0 && data.lines.length < data.max_lines && (
            <Link
              href={href(`/c/${slug}/phone-number/existing-number?${ADD_ANOTHER}`)}
              className={`${SECONDARY_BUTTON} self-start max-sm:w-full`}
            >
              Add another number
            </Link>
          )}
        </>
      ) : (
        <Section panel title="Your existing number" description="Keep the number callers know. Its calls reach your agent.">
          {forwarding.isLoading ? (
            <Skeleton rows={4} label="Loading your numbers" />
          ) : !data ? (
            <ProblemNotice what="Your numbers did not load." error={forwarding.error ?? new Error("Your numbers did not load.")} onRetry={() => void forwarding.refetch()} />
          ) : (
            <EmptyState
              align="start"
              message="No existing number set up."
              action={
                data.whyb_numbers.length > 0 ? (
                  <Link href={guide} className={`${PRIMARY_BUTTON} w-full justify-center sm:w-auto`}>
                    Set it up
                  </Link>
                ) : (
                  <Link href={fromWhybHref} scroll={false} className={`${PRIMARY_BUTTON} w-full justify-center sm:w-auto`}>
                    Get your WHYB Voice number first
                  </Link>
                )
              }
            />
          )}
        </Section>
      )}
    </>
  );
}

/** How many calls the account can have at once. Only WHYB Voice changes it, so the row
 *  offers a request for more rather than a control. */
export function CallsAtOnce({ session }: { session: Session }) {
  const lines = useMyCallLines(session);
  return (
    <Section panel title="Calls at once">
      {lines.isLoading ? (
        <Skeleton rows={1} label="Loading calls at once" />
      ) : !lines.data ? (
        <ProblemNotice
          what="Your call lines did not load."
          error={lines.error ?? new Error("This did not load.")}
          onRetry={() => void lines.refetch()}
        />
      ) : (
        <SettingRows className="-mt-1.5 -mb-3">
          <SettingRow
            label="Most at one time"
            hint={
              <>
                {lines.data.guaranteed > 0 && lines.data.guaranteed < lines.data.call_lines ? (
                  <span className="block">
                    {`${lines.data.guaranteed} are always yours, the rest when lines are free.`}
                  </span>
                ) : null}
                <AskForMoreLines session={session} />
              </>
            }
            value={
              <span className="inline-flex items-center gap-2">
                <b className="font-semibold tabular-nums">{lines.data.call_lines}</b>
                <StatusPill tone={lines.data.in_progress > 0 ? "ok" : "neutral"}>
                  {lines.data.in_progress} on a call now
                </StatusPill>
              </span>
            }
          />
          <AddCallLine session={session} />
        </SettingRows>
      )}
    </Section>
  );
}

function LineSettings({
  session,
  line,
  whybNumbers,
  fromWhybHref,
  allowed,
  testingAvailable,
}: {
  session: Session;
  line: ForwardedLine;
  /** The numbers it can forward to. */
  whybNumbers: Forwarding["whyb_numbers"];
  fromWhybHref: string;
  allowed: boolean;
  testingAvailable: boolean;
}) {
  const change = useChangeLine(session, line.id);
  const changeFeedback = useActionFeedback(change, {
    errorDisplay: "inline",
    successToast: "Saved. Now dial the new codes.",
  });
  const remove = useRemoveLine(session);
  // The dialog shows a refusal inside itself; on success the line leaves the page, so the
  // outcome is said in a toast.
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: `${formatPhone(line.e164)} removed`,
  });
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<ForwardingMode>(line.mode);
  const [seconds, setSeconds] = useState<number>(line.ring_seconds || DEFAULT_RING_SECONDS);
  const [targetId, setTargetId] = useState(line.whyb_number_id);
  const [confirming, setConfirming] = useState(false);
  // A saved change is nothing until its codes are dialled, so they open with that said above them.
  const [toDial, setToDial] = useState(false);
  const changed =
    mode !== line.mode ||
    targetId !== line.whyb_number_id ||
    (mode === "conditional" && seconds !== (line.ring_seconds || DEFAULT_RING_SECONDS));
  useUnsavedGuard(editing && changed);
  const target = line.whyb_number_e164;
  // The last test may have passed before the number it forwarded to went.
  const status = target ? STATUS_COPY[line.status] : ({ tone: "stop", text: "Not working" } as const);

  const edit = () => {
    // Every edit starts from what is saved: an edit abandoned with Cancel, or a line changed
    // since this row mounted, must not be what Save sends.
    setMode(line.mode);
    setSeconds(line.ring_seconds || DEFAULT_RING_SECONDS);
    setTargetId(target ? line.whyb_number_id : (whybNumbers[0]?.id ?? null));
    // A refusal belongs to the attempt it answered, not to the next edit.
    change.reset();
    setEditing(true);
  };

  return (
    <Section
      panel
      title={<span className="tabular-nums">{formatPhone(line.e164)}</span>}
      action={<StatusPill tone={status.tone}>{status.text}</StatusPill>}
    >
      <div className="space-y-5">
        {!target && !editing && (
          <NoticeBox
            tone="stop"
            title="Its calls have nowhere to go"
            role="status"
            action={
              whybNumbers.length > 0 ? (
                <button type="button" className={SECONDARY_BUTTON} disabled={!allowed} onClick={edit}>
                  Pick a number
                </button>
              ) : (
                <Link href={fromWhybHref} scroll={false} className={SECONDARY_BUTTON}>
                  Get a number
                </Link>
              )
            }
          >
            The WHYB Voice number it forwarded to is gone.
          </NoticeBox>
        )}
        {/* With nowhere to send its calls, there is nothing to switch on or test yet. */}
        {target && line.quiet_since && (
          <NoticeBox
            tone="warn"
            title="No calls in three days"
            role="status"
            action={
              <a href={`#test-${line.id}`} className={SECONDARY_BUTTON}>
                Test now
              </a>
            }
          >
            Call forwarding on your phone may be off.
          </NoticeBox>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
          <Fact label="Forwards to">
            {target ? <span className="tabular-nums">{formatPhone(target)}</span> : "No WHYB Voice number"}
          </Fact>
          <Fact label="Line">
            {line.line_kind === "mobile"
              ? `${LINE_KIND_LABEL.mobile} · ${CARRIER_LABEL[line.carrier]}`
              : LINE_KIND_LABEL[line.line_kind]}
          </Fact>
        </dl>
        <SettingRows>
          {editing ? (
            <form
              className="space-y-4 py-3.5"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                change.mutate(
                  {
                    line_kind: line.line_kind,
                    carrier: line.carrier,
                    mode,
                    ring_seconds: mode === "all_calls" ? 0 : seconds,
                    whyb_number_id: targetId,
                  },
                  {
                    onSuccess: () => {
                      setEditing(false);
                      setToDial(true);
                    },
                  },
                );
              }}
            >
              <p className="text-body font-emphasis text-ink">Calls</p>
              {(whybNumbers.length > 1 || !target) && (
                <ForwardsToField
                  id={`line-${line.id}-target`}
                  numbers={whybNumbers}
                  value={targetId}
                  disabled={!allowed || change.isPending}
                  onChange={setTargetId}
                />
              )}
              <ModeChoice
                idPrefix={`line-${line.id}`}
                mode={mode}
                seconds={seconds}
                disabled={!allowed || change.isPending}
                onChange={(nextMode, nextSeconds) => {
                  setMode(nextMode);
                  if (nextSeconds > 0) setSeconds(nextSeconds);
                }}
              />
              <p className="text-meta text-ink-muted">Then dial the new codes and test again.</p>
              {change.error != null && <ProblemNotice error={change.error} />}
              <div className="flex flex-wrap gap-2">
                <ActionButton type="submit" status={changeFeedback.status} pendingLabel="Saving…" successLabel="Saved" disabled={!allowed || !changed}>
                  Save
                </ActionButton>
                <ActionButton variant="secondary" disabled={change.isPending} onClick={() => setEditing(false)}>
                  Cancel
                </ActionButton>
              </div>
            </form>
          ) : (
            <SettingRow
              label="Calls"
              value={modeSummary(line.mode, line.ring_seconds)}
              action={
                <button type="button" className={TEXT_ACTION} disabled={!allowed} onClick={edit}>
                  Change
                </button>
              }
            />
          )}
          {line.caller_id_finding && (
            <SettingRow
              label="Caller's number"
              value={<Finding text={CALLER_ID_COPY[line.caller_id_finding]} why={FINDING_WHY[line.caller_id_finding]} />}
            />
          )}
          {line.concurrency_finding && (
            <SettingRow
              label="Two calls at once"
              value={<Finding text={CONCURRENCY_COPY[line.concurrency_finding]} why={FINDING_WHY[line.concurrency_finding]} />}
            />
          )}
        </SettingRows>

        {target && (
          <Disclosure
            key={toDial ? "to-dial" : "codes"}
            defaultOpen={toDial}
            title="Codes for your phone"
            subtitle="Switch call forwarding on or off"
            variant="inline"
            headingLevel={3}
          >
            {toDial && (
              <div className="mb-3">
                <NoticeBox tone="warn" title="Dial the new codes, then test again" role="status">
                  Your phone still uses the old ones.
                </NoticeBox>
              </div>
            )}
            <ForwardingCodes
              session={session}
              carrier={line.carrier}
              lineKind={line.line_kind}
              mode={line.mode}
              seconds={line.ring_seconds}
              whybNumber={target}
              headingLevel={3}
            />
          </Disclosure>
        )}

        {target && (
          <div id={`test-${line.id}`} className="scroll-mt-24 space-y-2">
            <h3 className="text-body font-semibold text-ink">Test it</h3>
            <TestPanel session={session} line={line} allowed={allowed} available={testingAvailable} factsAbove />
          </div>
        )}

        <button
          type="button"
          className={`${SECONDARY_BUTTON_SM} max-sm:w-full`}
          disabled={!allowed}
          onClick={() => {
            remove.reset();
            setConfirming(true);
          }}
        >
          Stop using this number
        </button>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Stop using ${formatPhone(line.e164)}?`}
          confirmLabel="Stop using it"
          pendingLabel="Removing…"
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate(line.id, { onSuccess: () => setConfirming(false) })}
        >
          <p>First switch call forwarding off on that phone.</p>
          <p>Its calls keep coming until you do.</p>
          <SwitchOffForwarding session={session} carrier={line.carrier} lineKind={line.line_kind} mode={line.mode} />
        </ConfirmDialog>
      )}
    </Section>
  );
}
