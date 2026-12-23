"use client";

/**
 * NEW NUMBERS (D-1117). Primary job: *move each client one step closer to its new number.* One row
 * a client, its place in one line, and the one thing to press. What is ours to do comes first.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { useAdminAccess, type AdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { GiveUpDialog } from "@/components/admin/giveUpDialog";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { WaitingTable } from "@/components/arc/waiting";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  formatCountOf,
  formatISTDate,
  formatPhone,
} from "@/components/ui";
import {
  useChangeNumberEngine,
  useCheckPapers,
  useJourneys,
  useReleaseOldNumber,
  useTellClients,
  type ClientJourney,
  type JourneyStep,
  type NumberEngine,
} from "@/lib/api/newNumbers";
import { useNumberAccounts } from "@/lib/api/numbers";
import { providerLabel } from "@/lib/api/llmModels";
import { engineInSentence } from "@/lib/engineLabel";
import { lookup } from "@/lib/lookup";

import { PapersDrawer } from "./PapersDrawer";

const TURN: Record<ClientJourney["turn"], { label: string; tone: "warn" | "neutral" | "ok" }> = {
  operator: { label: "Our turn", tone: "warn" },
  client: { label: "Client's turn", tone: "neutral" },
  carrier: { label: "Being checked", tone: "neutral" },
  nobody: { label: "Done", tone: "ok" },
};

/** Where a client stands, in one line. */
const PLACE: Record<JourneyStep, string> = {
  business: "Has to verify its business.",
  review: "Its documents wait for your review.",
  certificate: "Has to send one more certificate.",
  send: "Verified. Its documents can be sent.",
  approval: "Its documents are being checked.",
  fix: "Its documents were turned down.",
  number: "Approved. It can have its number.",
  confirm: "Has to confirm its new number.",
  switch: "Has its number. It answers after the switch.",
  line: "Nobody answers its new number yet.",
  callers: "Has to send its callers to the new number.",
  release: "Its callers have the new number.",
  done: "On its new number.",
};

/** Where this one stands: an approved client that buys its own number is waited for, and papers that
 *  went with nobody pressing say so. */
function place(client: ClientJourney): string {
  if (client.step === "number" && client.turn === "client") return "Approved. It can choose its number.";
  if (client.step === "approval" && client.application?.by_itself)
    return "Its documents went by themselves and are being checked.";
  return lookup(PLACE, client.step) ?? "At a step this page does not know. Reload the page.";
}

/** Its calls out are held (`engine/carrier_refusals`), and the daily reading never lifts that. */
const SUSPENDED =
  "Suspended: calls out are held. Once the phone company lifts it, press Check now.";

function isSuspended(client: ClientJourney): boolean {
  return client.application?.status === "suspended";
}

export function NewNumbersScreen() {
  const accounts = useNumberAccounts();
  const [picked, setPicked] = useState<NumberEngine | null>(null);
  const places = (accounts.data ?? []).filter(
    (one): one is typeof one & { engine: NumberEngine } =>
      one.engine === "bolna" || one.engine === "pipecat",
  );
  const engine = picked ?? places[0]?.engine ?? null;
  const board = useJourneys(engine);
  const write = useAdminAccess("admin:tenants", "move a client to its new number");
  // `?client=<id>` opens one client's documents: a client with no number and no task yet is not on
  // the list, and its first number is bought only once these are accepted.
  const asked = useSearchParams().get("client");
  const [open, setOpen] = useState<string | null>(asked);
  const clients = board.data?.clients;
  const waiting = accounts.isLoading || board.isLoading;
  const opened = clients?.find((client) => client.tenant_id === open);

  return (
    <PageStack rows>
      <PageTop
        summaryPending={waiting && "3 of 12 clients are on their new number. 4 wait for us."}
        summary={
          waiting ? undefined : <>
            {clients && clients.length > 0 && places.length > 0 ? (
              <Standing clients={clients} total={board.data?.total ?? clients.length} />
            ) : (
              "Move each client to its own new number. "
            )}
            <InfoTip label="new numbers">A client&apos;s old number keeps working until its new one does.</InfoTip>
          </>
        }
      />
      <RestrictionNote reason={write.reason} />
      {/* One notice for the page: both reads fail together, and the second needs the first. */}
      {(accounts.error ?? board.error) != null && (
        <Panel>
          <ProblemNotice
            error={accounts.error ?? board.error}
            what="New numbers did not load."
            onRetry={() => {
              void accounts.refetch();
              void board.refetch();
            }}
          />
        </Panel>
      )}
      {accounts.data && places.length === 0 && (
        <Panel>
        <EmptyState
          message="No phone-number account is set up yet."
          hint="Set one up before asking clients for papers."
          action={
            <Link href="/admin/ops/engine" className={PRIMARY_BUTTON_SM}>
              Set up an engine
            </Link>
          }
        />
        </Panel>
      )}
      {places.length > 1 && engine && (
        <div>
          <SegmentedControl
            label="Get new numbers on"
            options={places.map((one) => ({
              value: one.engine,
              label: `${one.label.charAt(0).toUpperCase() + one.label.slice(1)} (${one.in_use ? "in use" : "backup"})`,
            }))}
            value={engine}
            onValueChange={(next) => setPicked(next as NumberEngine)}
            labels
          />
        </div>
      )}
      {board.isLoading ? (
        <Panel>
          <WaitingTable head={false} rows={6} columns={3} label="Reading where each client stands" />
        </Panel>
      ) : clients && places.length > 0 ? (
        clients.length === 0 ? (
          <Panel>
            <EmptyState message="No client has a number to replace." />
          </Panel>
        ) : (
          <Panel className="space-y-4">
            <TellAll clients={clients} engine={engine} write={write} />
            <ul aria-label="Clients" className="divide-y divide-line">
              {clients.map((client) => (
                <Row
                  key={client.tenant_id}
                  client={client}
                  engine={engine}
                  write={write}
                  onOpen={() => setOpen(client.tenant_id)}
                />
              ))}
            </ul>
            {board.data && clients.length < board.data.total && (
              <p className="text-meta text-ink-muted">The first {clients.length} are listed.</p>
            )}
          </Panel>
        )
      ) : null}
      {open && engine && (
        <PapersDrawer
          tenantId={open}
          name={opened?.client}
          engine={opened?.engine ?? engine}
          write={write}
          onClose={() => setOpen(null)}
        />
      )}
    </PageStack>
  );
}

/** How many have arrived and how many are held up by us, of the clients on this screen. */
function Standing({ clients, total }: { clients: ClientJourney[]; total: number }) {
  const done = clients.filter((client) => client.turn === "nobody" && !isSuspended(client)).length;
  const ours = clients.filter((client) => client.turn === "operator" || isSuspended(client)).length;
  return (
    <>
      <b>
        {done} of {clients.length < total ? `the first ${clients.length}` : clients.length} clients
      </b>{" "}
      {done === 1 ? "is on its" : "are on their"} new number.{" "}
      {ours > 0 && (
        <>
          <b>{ours}</b> {ours === 1 ? "waits" : "wait"} for us.{" "}
        </>
      )}
    </>
  );
}

/** One press for every client on the screen that has not been written to about its step. */
function TellAll({
  clients,
  engine,
  write,
}: {
  clients: ClientJourney[];
  engine: NumberEngine | null;
  write: AdminAccess;
}) {
  const waiting = clients.filter((client) => client.turn === "client" && client.told_at === null);
  // What one request takes; the rest stay on the list for another press.
  const batch = waiting.slice(0, 100);
  const tell = useTellClients();
  const feedback = useActionFeedback(tell, {
    errorDisplay: "inline",
    successToast: (data) => `Wrote to ${formatCountOf(data.told, "client")}`,
  });
  // Who the question names, held from the press: the list behind it reads itself again, and a
  // second try must go to the same clients.
  const [asking, setAsking] = useState<ClientJourney[] | null>(null);
  if (waiting.length < 2 && !asking) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
      <p className="text-body text-ink">
        {formatCountOf(waiting.length, "client")} have not been told their next step.
      </p>
      <ActionButton
        variant="secondary-sm"
        className="max-sm:w-full"
        disabled={!write.allowed}
        onClick={() => {
          resetIfSettled(tell);
          setAsking(batch);
        }}
      >
        Write to {batch.length < waiting.length ? "the first" : "all"} {batch.length}
      </ActionButton>
      {asking && (
        <ConfirmDialog
          title={`Write to ${formatCountOf(asking.length, "client")}?`}
          confirmLabel="Write to them"
          tone="primary"
          pendingLabel="Writing…"
          successLabel="Sent"
          status={feedback.status}
          error={tell.error}
          onCancel={() => setAsking(null)}
          onConfirm={() =>
            tell.mutate(
              {
                tenant_ids: asking.map((client) => client.tenant_id),
                engine,
              },
              { onSuccess: () => setAsking(null) },
            )
          }
        >
          <p>Each gets one email and one bell note about its own next step:</p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
            {asking.map((client) => (
              <li key={client.tenant_id} className="[overflow-wrap:anywhere]">
                {client.client}
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Row({
  client,
  engine,
  write,
  onOpen,
}: {
  client: ClientJourney;
  engine: NumberEngine | null;
  write: AdminAccess;
  onOpen: () => void;
}) {
  // Whatever step it is on, a suspension holds its calls out until an operator clears it.
  const suspended = isSuspended(client);
  const turn = suspended ? TURN.operator : (lookup(TURN, client.turn) ?? { label: "Not known", tone: "neutral" as const });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/tenants/${client.tenant_id}/numbers`}
            className="text-body font-semibold text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline"
          >
            {client.client}
          </Link>
          <StatusPill tone={turn.tone}>{turn.label}</StatusPill>
        </div>
        <p className="text-body text-ink-muted">
          {suspended
            ? SUSPENDED
            : client.certificate_came
              ? "It sent the certificate you asked for."
              : place(client)}
          {!suspended && client.told_at && ` Told ${formatISTDate(client.told_at)}.`}
        </p>
        <Numbers client={client} />
        {client.can_change_engine && client.engine && engine && client.engine !== engine && (
          <PlannedElsewhere client={client} on={client.engine} engine={engine} write={write} />
        )}
      </div>
      <Next client={client} engine={engine} write={write} onOpen={onOpen} />
    </li>
  );
}

/** Chosen for the other platform while that one was picked above; nothing is filed there yet. */
function PlannedElsewhere({
  client,
  on,
  engine,
  write,
}: {
  client: ClientJourney;
  on: NumberEngine;
  engine: NumberEngine;
  write: AdminAccess;
}) {
  const change = useChangeNumberEngine();
  const feedback = useActionFeedback(change, {
    errorDisplay: "toast",
    successToast: `${client.client} gets its number on ${providerLabel(engine)}`,
  });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
      Planned for {providerLabel(on)}.
      <ActionButton
        variant="secondary-sm"
        status={feedback.status}
        pendingLabel="Moving…"
        successLabel="Planned here"
        disabled={!write.allowed}
        aria-label={`Plan it here instead: ${client.client}`}
        onClick={() => feedback.run({ tenantId: client.tenant_id, engine })}
      >
        Plan it here instead
      </ActionButton>
    </div>
  );
}

function Numbers({ client }: { client: ClientJourney }) {
  // A number never breaks over two lines, so its spaces hold.
  const listed = (numbers: { e164: string }[]) =>
    numbers.map((n) => formatPhone(n.e164).replaceAll(" ", "\u00a0")).join(", ");
  const old = listed(client.old_numbers);
  const fresh = listed(client.new_numbers);
  if (!old && !fresh) return null;
  return (
    <p className="text-meta tabular-nums text-ink-muted">
      {old && `${client.old_numbers.length > 1 ? "Old numbers" : "Old number"} ${old}`}
      {old && fresh && ". "}
      {fresh && `${client.new_numbers.length > 1 ? "New numbers" : "New number"} ${fresh}`}
      {fresh && client.sends && !client.in_own_name && ", not in its own name yet"}
      {fresh &&
        client.new_numbers.length < client.old_numbers.length &&
        `. ${formatCountOf(client.old_numbers.length, "old number")}, ${client.new_numbers.length} new`}
    </p>
  );
}

/** A row's buttons: side by side, and one under the other across a phone. All white: with one filled
 *  button for each row that waits on us, none of them was the main one. */
const ACTIONS =
  "flex flex-wrap items-center justify-end gap-x-4 gap-y-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch";
const ACTION = `${SECONDARY_BUTTON_SM} max-sm:w-full`;

/** The one next action, and a way into its documents where they are what is being worked on. */
function Next({
  client,
  engine,
  write,
  onOpen,
}: {
  client: ClientJourney;
  engine: NumberEngine | null;
  write: AdminAccess;
  onOpen: () => void;
}) {
  const on = client.engine ?? engine;
  const named = (action: string) => `${action}: ${client.client}`;
  const papers = (
    <button type="button" className={`${TEXT_ACTION} mx-0 max-sm:justify-center`} aria-label={named("Documents")} onClick={onOpen}>
      Documents
    </button>
  );
  if (isSuspended(client)) {
    return (
      <div className={ACTIONS}>
        {papers}
        {client.sends && <Check client={client} write={write} />}
      </div>
    );
  }
  switch (client.step) {
    case "review":
      return (
        <Link
          className={ACTION}
          href={`/admin/tenants/${client.tenant_id}/kyc`}
          aria-label={named("Review")}
        >
          Review
        </Link>
      );
    case "send":
    case "fix":
      // A session that may not send them may still read them.
      if (write.reason !== null) return papers;
      return (
        <button
          type="button"
          className={ACTION}
          aria-label={named(client.step === "fix" ? "Put it right" : "Send its documents")}
          onClick={onOpen}
        >
          {client.step === "fix" ? "Put it right" : client.sends ? "Send its documents" : "File its documents"}
        </button>
      );
    case "approval":
      return (
        <div className={ACTIONS}>
          {papers}
          {client.sends && <Check client={client} write={write} />}
        </div>
      );
    case "number":
      return (
        <div className={ACTIONS}>
          {papers}
          {client.turn === "client" && <Tell client={client} engine={on} write={write} />}
          <Link
            className={ACTION}
            href={`/admin/tenants/${client.tenant_id}/numbers?add=${on ?? ""}`}
            aria-label={named("Get its number")}
          >
            Get its number
          </Link>
        </div>
      );
    case "switch":
      return (
        <div className={ACTIONS}>
          {client.can_send && papers}
          <Link className={ACTION} href="/admin/ops/engine" aria-label={named("Switch engine")}>
            Switch engine
          </Link>
        </div>
      );
    case "release":
      return <Release client={client} write={write} />;
    case "done":
      return null;
    default:
      return (
        <div className={ACTIONS}>
          {/* Given a number before its documents went: they still have to. */}
          {client.new_numbers.length > 0 && client.can_send && papers}
          <Tell client={client} engine={on} write={write} />
        </div>
      );
  }
}

function Tell({
  client,
  engine,
  write,
}: {
  client: ClientJourney;
  engine: NumberEngine | null;
  write: AdminAccess;
}) {
  const tell = useTellClients();
  const feedback = useActionFeedback(tell, {
    errorDisplay: "toast",
    successToast: `Wrote to ${client.client}`,
  });
  return (
    <ActionButton
      variant="secondary-sm"
      className="max-sm:w-full"
      status={feedback.status}
      pendingLabel="Writing…"
      successLabel="Sent"
      disabled={!write.allowed}
      aria-label={`${client.told_at ? "Write again" : "Write to the client"}: ${client.client}`}
      onClick={() => feedback.run({ tenant_ids: [client.tenant_id], engine })}
    >
      {client.told_at ? "Write again" : "Write to the client"}
    </ActionButton>
  );
}

function Check({ client, write }: { client: ClientJourney; write: AdminAccess }) {
  const check = useCheckPapers();
  const { toast } = useToast();
  const feedback = useActionFeedback(check, { errorDisplay: "toast" });
  // Checked is not moved on: only a client whose place changed gets the tick.
  const said = (now: ClientJourney) => {
    const moved = now.step !== client.step || now.application?.status !== client.application?.status;
    toast({
      kind: moved ? "success" : "info",
      title: isSuspended(now)
        ? `${client.client}: still suspended at the phone company`
        : `${client.client}: ${place(now).replace(/^./, (first) => first.toLowerCase())}`,
    });
  };
  return (
    <ActionButton
      variant="secondary-sm"
      className="max-sm:w-full"
      status={feedback.status}
      pendingLabel="Checking…"
      successLabel="Checked"
      disabled={!write.allowed}
      aria-label={`Check now: ${client.client}`}
      onClick={() => check.mutate(client.tenant_id, { onSuccess: said })}
    >
      Check now
    </ActionButton>
  );
}

function Release({ client, write }: { client: ClientJourney; write: AdminAccess }) {
  const release = useReleaseOldNumber();
  const old = client.old_numbers[0];
  const givenUp = useRef("");
  const feedback = useActionFeedback(release, {
    errorDisplay: "inline",
    successToast: () => `${givenUp.current} given up`,
  });
  // The number the question is about, held from the press: after a lost answer the list reads itself
  // again, and "Give it up" under the first try would have been for the client's next old number.
  const [asking, setAsking] = useState<typeof old | null>(null);
  if (!old && !asking) return null;
  return (
    <>
      <ActionButton
        variant="secondary-sm"
        className="max-sm:w-full"
        disabled={!write.allowed}
        aria-label={`Give up the old number: ${client.client}`}
        onClick={() => {
          if (!old) return;
          resetIfSettled(release);
          givenUp.current = formatPhone(old.e164);
          setAsking(old);
        }}
      >
        Give up the old number
      </ActionButton>
      {asking && (
        <GiveUpDialog
          title={`Give up ${formatPhone(asking.e164)} for good?`}
          confirmLabel="Give it up"
          pendingLabel="Giving it up…"
          successLabel="Given up"
          status={feedback.status}
          error={release.error}
          onCancel={() => setAsking(null)}
          onConfirm={(knowingly) =>
            release.mutate(
              { tenantId: client.tenant_id, numberId: asking.id, knowingly },
              { onSuccess: () => setAsking(null) },
            )
          }
        >
          <p>
            It is held by {engineInSentence(asking.held_by)}. Calls to it reach nobody and its rent stops. It
            cannot be got back.
          </p>
        </GiveUpDialog>
      )}
    </>
  );
}
