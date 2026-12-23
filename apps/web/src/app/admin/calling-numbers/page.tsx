"use client";

import Link from "next/link";
import { useState } from "react";

import { StatusPill } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { todayIST } from "@/components/arc/ist-dates";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { FoldPanel } from "@/components/console/foldPanel";
import { PageStack, Panel } from "@/components/console/panel";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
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
  const description = "Numbers clients asked us to register.";
  if (board.isLoading) {
    return (
      <PageStack>
        <PageTop summaryPending />
        <Panel>
          <Skeleton rows={6} />
        </Panel>
      </PageStack>
    );
  }
  if (!board.data) {
    return (
      <PageStack>
        <PageTop summary={description} />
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
  const late = clients.some((client) => client.unfiled > 0);
  const toFile = clients.reduce((sum, client) => sum + client.unfiled, 0);
  const lateClients = clients.filter((client) => client.unfiled > 0).length;
  const open = clients.filter((client) => client.unfiled > 0);
  const filed = clients.filter((client) => client.unfiled === 0);
  return (
    <PageStack>
      <PageTop
        summary={
          <>
            {toFile > 0 ? (
              <>
                <b>{formatCountOf(toFile, "number")} still to file</b>, for {formatCountOf(lateClients, "client")}.
              </>
            ) : (
              description
            )}
          </>
        }
      />
      <RestrictionNote reason={write.reason} />
      {alarm && late && (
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
        <>
          {open.length > 0 ? (
            <ul aria-label="Clients' calling numbers" className="flex flex-col gap-(--panel-gap,1.25rem)">
              {open.map((client) => (
                <li key={client.tenant_id}>
                  <Panel className="@container">
                    <ClientRow client={client} write={write} />
                  </Panel>
                </li>
              ))}
            </ul>
          ) : null}
          {/* Nothing left to do for these, so they are one line until somebody looks one up. */}
          {filed.length > 0 ? (
            <FoldPanel
              id="all-filed"
              title="Every number filed"
              aside={`${filed.length} ${filed.length === 1 ? "client" : "clients"}`}
              defaultOpen={false}
            >
              <ul aria-label="Clients with every number filed" className="divide-y divide-line">
                {filed.map((client) => (
                  <li key={client.tenant_id} className="py-(--panel-y,1.125rem) first:pt-0 last:pb-0">
                    <ClientRow client={client} write={write} headingLevel={3} />
                  </li>
                ))}
              </ul>
            </FoldPanel>
          ) : null}
        </>
      )}
    </PageStack>
  );
}

function ClientRow({
  client,
  write,
  headingLevel = 2,
}: {
  client: ClientFiling;
  write: AdminAccess;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <>
      <Heading className="min-w-0 text-heading text-ink">
        <Link
          href={`/admin/tenants/${client.tenant_id}/numbers`}
          className="rounded-sm underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
        >
          {client.name}
        </Link>
      </Heading>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
        {client.unfiled > 0 ? (
          <StatusPill tone="warn">{client.unfiled} to file</StatusPill>
        ) : (
          <StatusPill tone="ok">All filed</StatusPill>
        )}
        Authorised {formatISTDate(client.authorised_on)}
      </p>
      <div className="mt-4">
        {/* Without the permission the list stands alone: the reason is said once, at the top. */}
        {client.unfiled > 0 && write.reason === null ? (
          <MarkFiled client={client} write={write} />
        ) : (
          <NumberList client={client} />
        )}
      </div>
    </>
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
    <ul aria-label={`${client.name}: numbers`} className="divide-y divide-line text-body text-ink">
      {client.numbers.map((n) => {
        const row = "flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2";
        const number = <span className="tabular-nums">{formatPhone(n.number)}</span>;
        if (n.filed_on) {
          return (
            <li key={n.number} className={row}>
              {number}
              <span className="ml-auto text-right text-meta text-ink-muted [overflow-wrap:anywhere]">
                Filed {formatISTDate(n.filed_on)}
                {n.filing_reference ? <span className="block">{n.filing_reference}</span> : null}
              </span>
            </li>
          );
        }
        const state = (
          <span className="ml-auto">
            <StatusPill tone="warn">Not filed</StatusPill>
          </span>
        );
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
              {state}
            </label>
          </li>
        ) : (
          <li key={n.number} className={row}>
            {number}
            {state}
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
      className="grid grid-cols-1 gap-x-8 gap-y-4 @3xl:grid-cols-2"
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
        <legend className={FIELD_LABEL}>Tick the numbers you filed</legend>
        <NumberList client={client} tick={{ ticked, disabled: !write.allowed, onToggle: toggle }} />
      </fieldset>
      <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DatePicker
          className="w-full"
          label="Filed on (IST)"
          value={filedOn || null}
          max={todayIST()}
          disabled={!write.allowed}
          onChange={(day) => setFiledOn(day ?? "")}
        />
        <div>
          <label htmlFor={referenceId} className={FIELD_LABEL}>
            Reference
          </label>
          <input
            id={referenceId}
            value={reference}
            maxLength={200}
            disabled={!write.allowed}
            onChange={(event) => setReference(event.target.value)}
            className={FIELD}
          />
          <span className={FIELD_HINT}>From the filing receipt.</span>
        </div>
      </div>
        <FormEnd error={mark.error}>
          <ActionButton
            type="submit"
            variant="secondary"
            status={feedback.status}
            pendingLabel="Saving…"
            successLabel="Marked filed"
            disabled={!write.allowed || waitingFor !== null}
            waitingFor={waitingFor}
          >
            Mark filed
          </ActionButton>
        </FormEnd>
      </div>
    </form>
  );
}
