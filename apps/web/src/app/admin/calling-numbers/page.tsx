"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ClipboardCheck, PhoneCall } from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { todayIST } from "@/components/arc/ist-dates";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD_INLINE,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCountOf,
  formatISTDate,
  formatPhone,
} from "@/components/ui";
import { FormEnd } from "@/components/admin/writeEnd";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useAdminAccess, type AdminAccess } from "@/app/admin/access";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { useFilingBoard, useMarkFiled, type ClientFiling } from "@/lib/api/callingNumberFilings";

/**
 * The numbers clients authorised us to register with the telephone company (D-941, amended
 * 30 Oct 2026), and whether we have. Clients with numbers still to file come first. The
 * client's calls never wait for this; the health board raises `calling_numbers_unfiled`
 * from a week before the enforcement date. No `<h1>`: the shell takes the title from the
 * nav list.
 */
export default function CallingNumbersPage() {
  const board = useFilingBoard();
  const write = useAdminAccess("admin:tenants", "mark calling numbers filed");
  const top = (
    <PageTop
      status={
        <InfoTip label="numbers to file" align="start">
          Numbers clients asked us to register with the telephone company. Their calls do not wait for it.
        </InfoTip>
      }
    />
  );
  if (board.isLoading) {
    return (
      <PageStack>
        {top}
        <Panel>
          <Skeleton rows={6} />
        </Panel>
      </PageStack>
    );
  }
  if (!board.data) {
    return (
      <PageStack>
        {top}
        <Panel>
          <ProblemNotice
            error={board.error ?? new Error("The calling numbers did not load.")}
            what="The calling numbers did not load."
            onRetry={() => void board.refetch()}
          />
        </Panel>
      </PageStack>
    );
  }
  const { clients, alarm, enforced_from } = board.data;
  const open = clients.filter((client) => client.unfiled > 0);
  const filed = clients.filter((client) => client.unfiled === 0);
  return (
    <PageStack>
      {top}
      <RestrictionNote reason={write.reason} />
      {alarm && open.length > 0 && (
        <Panel>
          <NoticeBox tone="warn" title={`Register these before ${formatISTDate(enforced_from)}`}>
            Calls keep going, but unfiled numbers break the rule.
          </NoticeBox>
        </Panel>
      )}
      {clients.length === 0 ? (
        <Panel>
          <EmptyState message="No client has authorised numbers yet." />
        </Panel>
      ) : (
        <div className={OPEN_ALL_UNDER}>
          <FoldGroup rows className={EVEN_ROWS}>
            {open.map((client, at) => (
              <FoldSection
                key={client.tenant_id}
                id={`filing-${client.tenant_id}`}
                title={client.name}
                tone="test"
                icon={PhoneCall}
                value={`Authorised ${formatISTDate(client.authorised_on)}`}
                aside={`${client.unfiled} to file`}
                defaultOpen={at === 0}
              >
                <RowBody className="@container space-y-4">
                  {/* Without the permission the list stands alone: the reason is said once, at the top. */}
                  {write.reason === null ? <MarkFiled client={client} write={write} /> : <NumberList client={client} />}
                  <NumbersLink client={client} />
                </RowBody>
              </FoldSection>
            ))}
            {/* Nothing left to do for these, so they are one row until somebody looks one up. */}
            {filed.length > 0 ? (
              <FoldSection id="all-filed" title="Every number filed" tone="settings" icon={ClipboardCheck} value={formatCountOf(filed.length, "client")} done>
                <RowBody>
                  <ul aria-label="Clients with every number filed" className="divide-y divide-line">
                    {filed.map((client) => (
                      <li key={client.tenant_id} className="@container space-y-3 py-(--panel-y,1.125rem) first:pt-0 last:pb-0">
                        <h3 className="flex flex-wrap items-baseline gap-x-3 text-body font-semibold text-ink [overflow-wrap:anywhere]">
                          {client.name}
                          <span className="text-meta font-normal text-ink-muted">Authorised {formatISTDate(client.authorised_on)}</span>
                        </h3>
                        <NumberList client={client} />
                        <NumbersLink client={client} />
                      </li>
                    ))}
                  </ul>
                </RowBody>
              </FoldSection>
            ) : null}
          </FoldGroup>
        </div>
      )}
    </PageStack>
  );
}

function NumbersLink({ client }: { client: ClientFiling }) {
  return (
    <p>
      <Link href={`/admin/tenants/${client.tenant_id}/numbers`} className={TEXT_ACTION} aria-label={`Open ${client.name}'s numbers`}>
        Open their numbers
      </Link>
    </p>
  );
}

/** Each number once: its filing, or that there is none yet, with its tick box where one is offered. */
function NumberList({
  client,
  tick,
}: {
  client: ClientFiling;
  tick?: { ticked: string[]; disabled: boolean; onToggle: (number: string, on: boolean) => void };
}) {
  return (
    <ul aria-label={`${client.name}: numbers`} className="grid grid-cols-1 gap-x-10 gap-y-1 text-body text-ink @2xl:grid-cols-2">
      {client.numbers.map((n) => {
        const row = "flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-0.5 py-0.5 touch:min-h-11";
        const number = <span className="tabular-nums">{formatPhone(n.number)}</span>;
        // A filed one has no box, and starts where the words of the others do.
        const inset = tick && client.numbers.some((each) => !each.filed_on) ? "pl-7" : "";
        if (n.filed_on) {
          return (
            <li key={n.number} className={`${row} ${inset}`}>
              {number}
              <span className="min-w-0 text-meta text-ink-muted [overflow-wrap:anywhere]">
                {[`Filed ${formatISTDate(n.filed_on)}`, n.filing_reference].filter(Boolean).join(", ")}
              </span>
            </li>
          );
        }
        return tick ? (
          <li key={n.number}>
            <label className={`${row} cursor-pointer`}>
              <input
                type="checkbox"
                checked={tick.ticked.includes(n.number)}
                disabled={tick.disabled}
                onChange={(event) => tick.onToggle(n.number, event.target.checked)}
              />
              {number}
            </label>
          </li>
        ) : (
          <li key={n.number} className={row}>
            {number}
            <StatusPill tone="warn">Not filed</StatusPill>
          </li>
        );
      })}
    </ul>
  );
}

function MarkFiled({ client, write }: { client: ClientFiling; write: AdminAccess }) {
  const mark = useMarkFiled(client.tenant_id);
  const feedback = useActionFeedback(mark, {
    errorDisplay: "inline",
    successToast: (_data, sent) => `${formatCountOf(sent.numbers.length, "number")} marked filed for ${client.name}`,
  });
  const unfiled = client.numbers.filter((n) => !n.filed_on).map((n) => n.number);
  // Ticked to begin with: what was still to file when the form was drawn, less what has been filed
  // since. A number the client adds meanwhile starts unticked, or it would be recorded as filed under
  // a receipt that does not name it.
  const [offered, setOffered] = useState<string[]>(unfiled);
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const ticked = unfiled.filter((number) => changed[number] ?? offered.includes(number));
  const [filedOn, setFiledOn] = useState<string>(todayIST());
  const [reference, setReference] = useState("");
  const referenceId = `filing-reference-${client.tenant_id}`;

  useUnsavedGuard(reference.trim() !== "" || Object.keys(changed).length > 0);
  const waitingFor = !write.allowed
    ? null
    : ticked.length === 0
      ? "Tick a number first."
      : !filedOn
        ? "Choose the date first."
        : !reference.trim()
          ? "Type the reference first."
          : null;

  const toggle = (number: string, on: boolean) => setChanged((was) => ({ ...was, [number]: on }));

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        // The reference belongs to the filing just recorded; the numbers still unfiled were
        // not in it, so the next filing starts with all of them ticked and no reference.
        mark.mutate(
          { numbers: ticked, filed_on: filedOn, filing_reference: reference.trim() },
          {
            onSuccess: () => {
              setReference("");
              setOffered(unfiled);
              setChanged({});
            },
          },
        );
      }}
    >
      <fieldset className="min-w-0">
        <legend className="sr-only">Tick the numbers you filed</legend>
        <NumberList client={client} tick={{ ticked, disabled: !write.allowed, onToggle: toggle }} />
      </fieldset>
      <FormEnd error={mark.error}>
        <div className="flex flex-wrap items-center gap-2.5">
          <DatePicker
            className="w-41 max-sm:w-full [&>div]:max-w-none"
            label="Filed on (IST)"
            hideLabel
            value={filedOn || null}
            max={todayIST()}
            disabled={!write.allowed}
            onChange={(day) => setFiledOn(day ?? "")}
          />
          <label htmlFor={referenceId} className="sr-only">
            Reference
          </label>
          <input
            id={referenceId}
            value={reference}
            maxLength={200}
            disabled={!write.allowed}
            placeholder="Reference from the filing receipt"
            onChange={(event) => setReference(event.target.value)}
            className={`${FIELD_INLINE} w-72 max-sm:w-full`}
          />
          <ActionButton
            type="submit"
            variant="primary-sm"
            className="max-sm:w-full"
            status={feedback.status}
            pendingLabel="Saving…"
            successLabel="Marked filed"
            disabled={!write.allowed || waitingFor !== null}
            waitingFor={waitingFor}
          >
            <Check aria-hidden className="size-3.5" />
            {ticked.length > 0 ? `Mark ${ticked.length} filed` : "Mark filed"}
          </ActionButton>
        </div>
      </FormEnd>
    </form>
  );
}
