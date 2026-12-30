"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Cloud } from "lucide-react";

import { ActionButton, useActionFeedback, type ActionFeedback } from "@/components/arc/feedback";
import { SearchField } from "@/components/arc/search-field";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FieldMessage, useFormValidation } from "@/components/formValidation";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import {
  useCreatePipecatCloudAgent,
  usePipecatCloud,
  usePipecatCloudAccount,
  usePipecatCloudLogs,
  usePipecatCloudSession,
  useSetPipecatCloudDefaultRegion,
  useSetPipecatCloudScaling,
  useStopPipecatCloudSession,
  useSyncPipecatCloudSecret,
  type PipecatCloudAccount,
  type PipecatCloudAgent,
  type PipecatCloudOverview,
} from "@/lib/api/pipecatCloud";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { CallServiceTest } from "./CallServiceTest";
import { configHref } from "./config/configSections";
import { CopyId } from "./CopyId";
import type { OpsAccess } from "./opsAccess";
import { ToolFold, Wrong } from "./ToolFold";
import { useNextRow } from "./useNextRow";

/**
 * OUR CALL LOOP ON PIPECAT CLOUD. Primary job: *is it up, how full is it, and fix the two things
 * that go wrong (too few instances, a stale secret).*
 *
 * Shown only to `ops:manage`. While the console says the loop runs on our own server the API
 * asks Pipecat Cloud nothing, and this says so in one line.
 */
export function PipecatCloudPanel({
  access,
  headingLevel = 2,
}: {
  access: OpsAccess;
  /** 3 inside a set-up step, whose own name is the `h2`. */
  headingLevel?: 2 | 3;
}) {
  const overview = usePipecatCloud(access.allowed);
  if (!access.allowed) return null;
  // Named once calls run there, or its address is kept for when they do or for standing in.
  const hostedHere = typeof overview.data?.agent_name === "string";
  const takesCalls = overview.data?.connected === true && overview.data.agent?.available === true;
  return (
    <ToolFold
      id="pipecat-cloud"
      title="Call loop on Pipecat Cloud"
      headingLevel={headingLevel}
      description="Instances, live calls, secret and warm-instance cost."
      read={overview.error ? "failed" : overview.data ? "read" : "reading"}
      tone="settings"
      icon={Cloud}
      value={
        !hostedHere ? "Our own server" : !overview.data?.connected ? "Not connected" : takesCalls ? (
          "Takes calls"
        ) : (
          <Wrong>{overview.data.agent ? "Not taking calls" : "No agent yet"}</Wrong>
        )
      }
      chip={hostedHere && overview.data?.connected && !takesCalls ? "Look" : null}
      owed={hostedHere && overview.data?.connected === true && !takesCalls}
      done={hostedHere && takesCalls}
    >
      {overview.data && <ReadAgainFailed className="mb-4" what="The call loop did not refresh." read={overview} />}
      {!overview.data ? (
        overview.error ? (
          <ProblemNotice error={overview.error} what="The call loop did not load." onRetry={() => void overview.refetch()} />
        ) : (
          <Skeleton rows={3} />
        )
      ) : !hostedHere ? (
        <p className="text-body text-ink-muted">
          The call loop runs on our own server. Nothing here asks Pipecat Cloud.
        </p>
      ) : !overview.data.connected ? (
        <p className="text-body text-ink-muted">
          Pipecat Cloud&apos;s private key is not saved.{" "}
          <Link
            href={configHref("credentials", { credential: "pipecat_cloud_private_key" })}
            className="font-emphasis text-ink underline underline-offset-4"
          >
            Save it
          </Link>{" "}
          to read the loop here.
        </p>
      ) : (
        <Hosted data={overview.data} headingLevel={headingLevel} />
      )}
    </ToolFold>
  );
}

const FACTS = "grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 text-meta";

function Hosted({ data, headingLevel }: { data: PipecatCloudOverview; headingLevel: 2 | 3 }) {
  // Creating the agent takes its own form away; the reader goes on at the facts that replace it.
  const made = useArrivalFocus<HTMLDivElement>();
  return (
    <div className="space-y-5 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-5">
      <Group title="The loop" level={headingLevel}>
        {data.agent ? (
          <div ref={made.ref} tabIndex={-1} className="space-y-4 outline-none">
            <AgentFacts agent={data.agent} data={data} />
            <Scaling agent={data.agent} callsNow={data.active_total ?? 0} />
            <CallServiceTest />
          </div>
        ) : (
          <CreateAgent onCreated={made.arrive} />
        )}
      </Group>
      {data.agent && (
        <Group title="Calls" level={headingLevel}>
          <ActiveSessions data={data} />
          <EndedSessions data={data} />
        </Group>
      )}
      <Group title="Secret, account and log" level={headingLevel}>
        <SecretSet data={data} />
        {/* Two buttons side by side until one is opened; then it takes a line of its own. */}
        <div className="flex flex-wrap gap-3 [&>:not(button)]:basis-full">
          <Account />
          <Logs />
        </div>
      </Group>
    </div>
  );
}

function Group({ title, level, children }: { title: string; level: 2 | 3; children: ReactNode }) {
  const Heading = level === 2 ? "h3" : "h4";
  return (
    <section className="space-y-4">
      <Heading className="text-body font-semibold text-ink">{title}</Heading>
      {children}
    </section>
  );
}

function AgentFacts({ agent, data }: { agent: PipecatCloudAgent; data: PipecatCloudOverview }) {
  const warm = data.warm_cost;
  const deployment = [agent.phase, agent.health?.state, agent.health?.message].filter(Boolean).join(", ");
  return (
    <dl className={FACTS}>
      <dt className="text-ink-muted">Takes calls</dt>
      <dd>{agent.available ? "Yes" : "No"}</dd>
      <dt className="text-ink-muted">Calls now</dt>
      <dd>
        {data.active_total ?? 0} of {agent.max_agents ?? "?"}
      </dd>
      <dt className="text-ink-muted">Ready copies</dt>
      <dd>
        {agent.ready_replicas ?? "Not known"}
        {agent.health?.restart_count
          ? `, restarted ${formatCountOf(agent.health.restart_count, "time")}`
          : ""}
      </dd>
      <dt className="text-ink-muted">Kept warm</dt>
      <dd>
        {agent.min_agents ?? 0}
        {warm
          ? warm.usd_per_day !== null
            ? `, $${warm.usd_per_day} a day (${warm.reserved_minutes_per_day} reserved minutes)`
            : ", price of a warm minute not confirmed yet"
          : ""}
      </dd>
      <dt className="text-ink-muted">Deployment</dt>
      <dd className="[overflow-wrap:anywhere]">{deployment || "Not known"}</dd>
      <dt className="text-ink-muted">Agent</dt>
      <dd className="[overflow-wrap:anywhere]">
        {agent.name}, {agent.region ?? data.region}
      </dd>
      <dt className="text-ink-muted">Image</dt>
      <dd>{agent.image ? <CopyId id={agent.image} label="Copy the image" /> : "Not known"}</dd>
    </dl>
  );
}

/** The API's own limit (`pipecat_cloud_routes.MAX_AGENTS`). */
const MOST_COPIES = 50;
const MINUTES_IN_A_DAY = 1_440;

/** What the typed figures will do once saved: one copy carries one call, and a warm one bills all day. */
function scalingEffects(
  agent: PipecatCloudAgent,
  least: string,
  most: string,
  callsNow: number,
): string[] {
  if (![least, most].every((typed) => /^\d+$/.test(typed.trim()))) return [];
  const [warm, all] = [Number(least), Number(most)];
  if (warm > all || all < 1 || all > MOST_COPIES) return [];
  const says: string[] = [];
  if (warm !== (agent.min_agents ?? 0))
    says.push(
      warm === 0
        ? "With none kept warm, a caller waits while one starts."
        : `${warm} kept warm ${warm === 1 ? "bills" : "bill"} ${formatCount(warm * MINUTES_IN_A_DAY)} minutes a day, with or without calls.`,
    );
  if (all !== agent.max_agents) says.push(`${formatCountOf(all, "call")} at once, for all clients together.`);
  if (all < callsNow) says.push(`${formatCount(callsNow)} are on now, so no new one starts until some end.`);
  return says;
}

function Scaling({ agent, callsNow }: { agent: PipecatCloudAgent; callsNow: number }) {
  const [least, setLeast] = useState(String(agent.min_agents ?? 0));
  const [most, setMost] = useState(String(agent.max_agents ?? 1));
  const [problem, setProblem] = useState<string | null>(null);
  const mostBox = useRef<HTMLInputElement>(null);
  const leastBox = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const effectsId = useId();
  const effects = scalingEffects(agent, least, most, callsNow);
  useUnsavedGuard(least !== String(agent.min_agents ?? 0) || most !== String(agent.max_agents ?? 1));
  const save = useSetPipecatCloudScaling();
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  return (
    <form
      noValidate
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const bad = [
          { value: least, box: leastBox },
          { value: most, box: mostBox },
        ].find(({ value }) => !/^\d+$/.test(value.trim()));
        const over = !bad && Number(least) > Number(most);
        const none = !bad && Number(most) < 1;
        const many = !bad && Number(most) > MOST_COPIES;
        setProblem(
          bad
            ? "Use whole numbers."
            : none
              ? "The most at once is 1 or more, or no call could run."
              : many
                ? `The most at once is ${MOST_COPIES} or fewer.`
                : over
                  ? "Kept warm cannot be more than the most at once."
                  : null,
        );
        if (bad || none || many || over) {
          (bad?.box ?? (none || many ? mostBox : leastBox)).current?.focus();
          return;
        }
        feedback.run({ min_agents: Number(least), max_agents: Number(most) });
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="w-28 max-sm:min-w-28 max-sm:flex-1">
          <span className={FIELD_LABEL}>Kept warm</span>
          <input
            ref={leastBox}
            className={FIELD}
            inputMode="numeric"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? problemId : undefined}
            value={least}
            onChange={(event) => setLeast(event.target.value)}
          />
        </label>
        <label className="w-28 max-sm:min-w-28 max-sm:flex-1">
          <span className={FIELD_LABEL}>Most at once</span>
          <input
            ref={mostBox}
            className={FIELD}
            inputMode="numeric"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? problemId : undefined}
            value={most}
            onChange={(event) => setMost(event.target.value)}
          />
        </label>
        <ActionButton
          type="submit"
          variant="secondary"
          aria-describedby={effects.length > 0 ? effectsId : undefined}
          status={feedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
        >
          Save copies
        </ActionButton>
      </div>
      {effects.length > 0 && (
        <p id={effectsId} className="text-meta text-ink-muted">
          {effects.join(" ")}
        </p>
      )}
      {problem && <FieldMessage id={problemId}>{problem}</FieldMessage>}
      {save.error != null && <ProblemNotice error={save.error} />}
    </form>
  );
}

function ActiveSessions({ data }: { data: PipecatCloudOverview }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const active = data.active ?? [];
  const next = useNextRow(
    active.map((row) => row.session_id),
    openId,
    () => setOpenId(null),
  );
  if (active.length === 0) {
    return (
      <p ref={next.empty} tabIndex={-1} className="text-meta text-ink-muted outline-none">
        No call is on.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line" aria-label="Pipecat Cloud sessions">
      {active.map((row) => {
        const open = openId === row.session_id;
        const since = row.created_at ? `On since ${formatIST(row.created_at)}` : "On, start not known";
        return (
          <li key={row.session_id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="min-w-0 flex-1 text-body text-ink 2xl:max-w-fit">{since}</p>
              <button
                type="button"
                ref={next.control(row.session_id)}
                className={SECONDARY_BUTTON_SM}
                aria-expanded={open}
                aria-label={`${open ? "Close" : "Open"} the session: ${since}`}
                onClick={() => setOpenId(open ? null : row.session_id)}
              >
                {open ? "Close" : "Open"}
              </button>
            </div>
            {open && (
              <SessionDetail sessionId={row.session_id} since={since} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** How the last calls started and finished: a cold start is the caller's wait. */
function EndedSessions({ data }: { data: PipecatCloudOverview }) {
  const ended = data.ended ?? [];
  if (ended.length === 0) return null;
  return (
    <div>
      <p className="text-meta text-ink-muted">Last finished</p>
      <ul className="mt-1 divide-y divide-line" aria-label="Finished sessions">
        {ended.map((row) => (
          <li key={row.session_id} className="py-2 text-meta">
            <p className="text-ink">
              {row.created_at ? formatIST(row.created_at) : "Time not known"}. {startWords(row)}
              {row.completion_status ? `. ${row.completion_status}` : ""}
            </p>
            <span className="text-ink-muted">
              <CopyId id={row.session_id} label="Copy the session id" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function startWords(row: { cold_start: boolean | null; bot_start_seconds: number | null }): string {
  const kind = row.cold_start === null ? "Start not known" : row.cold_start ? "Cold start" : "Warm start";
  return row.bot_start_seconds === null
    ? kind
    : `${kind}, ${row.bot_start_seconds} ${row.bot_start_seconds === 1 ? "second" : "seconds"}`;
}

function SessionDetail({
  sessionId,
  since,
}: {
  sessionId: string;
  since: string;
}) {
  const seen = usePipecatCloudSession(sessionId);
  const stop = useStopPipecatCloudSession();
  const [asking, setAsking] = useState(false);
  const feedback = useActionFeedback(stop, { errorDisplay: "inline", successToast: "Session stopped" });
  if (seen.error)
    return (
      <ProblemNotice
        error={seen.error}
        what="This session did not load."
        onRetry={() => void seen.refetch()}
      />
    );
  if (!seen.data) return <Skeleton rows={1} />;
  const row = seen.data;
  return (
    <div className="mt-3 space-y-3 border-l-2 border-line pl-3">
      <dl className={FACTS}>
        <dt className="text-ink-muted">Start</dt>
        <dd>{startWords(row)}</dd>
        <dt className="text-ink-muted">Ended</dt>
        <dd>
          {row.ended_at ? formatIST(row.ended_at) : "Still on"}
          {row.completion_status ? `. ${row.completion_status}` : ""}
        </dd>
        <dt className="text-ink-muted">Session</dt>
        <dd>
          <CopyId id={row.session_id} label="Copy the session id" />
        </dd>
      </dl>
      {row.ended_at === null && (
        <ActionButton variant="secondary-sm" onClick={() => setAsking(true)}>
          Stop this session
        </ActionButton>
      )}
      {asking && (
        <ConfirmDialog
          title="Stop this session?"
          confirmLabel="Stop it"
          pendingLabel="Stopping…"
          successLabel="Stopped"
          status={feedback.status}
          error={stop.error}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            stop.mutate(row.session_id, { onSuccess: () => setAsking(false) })
          }
        >
          {since}. Any call on it ends at once, with no goodbye.
        </ConfirmDialog>
      )}
    </div>
  );
}

function CreateAgent({ onCreated }: { onCreated: () => void }) {
  const [build, setBuild] = useState("");
  const create = useCreatePipecatCloudAgent();
  const feedback = useActionFeedback(create, { errorDisplay: "inline", successToast: "Agent created" });
  useUnsavedGuard(build.trim() !== "");
  const valid = useFormValidation();
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={valid.onSubmit(() => {
        if (create.isPending) return;
        create.mutate(
          { build_id: build.trim(), min_agents: 1, max_agents: 10 },
          { onSuccess: onCreated },
        );
      })}
    >
      <label className="block">
        <span className={FIELD_LABEL}>Build id</span>
        <input
          {...valid.field("build", "Enter the build id.")}
          required
          className={FIELD}
          value={build}
          onChange={(event) => setBuild(event.target.value)}
        />
        {valid.error("build")}
        <span className={FIELD_HINT}>No agent yet. Use the id of a build that succeeded.</span>
      </label>
      {create.error != null && <ProblemNotice error={create.error} />}
      <ActionButton
        type="submit"
        variant="secondary"
        status={feedback.status}
        pendingLabel="Creating…"
        successLabel="Created"
      >
        Create the agent
      </ActionButton>
    </form>
  );
}

function SecretSet({ data }: { data: PipecatCloudOverview }) {
  const sync = useSyncPipecatCloudSecret();
  const feedback = useActionFeedback(sync, { errorDisplay: "inline" });
  const held = data.secret_set;
  return (
    <div className="space-y-2">
      <p className="text-body text-ink [overflow-wrap:anywhere]">
        Secret set:{" "}
        {held
          ? `${held.name}, ${held.status}${held.keys.length ? `. Holds ${held.keys.join(", ")}` : ""}`
          : "not made yet"}
      </p>
      {held?.error && <p className="text-meta text-ink-muted">{held.error}</p>}
      <p className="text-meta text-ink-muted">
        {data.agent
          ? "Syncing redeploys the loop. Sync between calls."
          : held?.status === "ready"
            ? "Saved. It takes effect when the loop is created."
            : "The loop reads this when it is created."}
      </p>
      {sync.error != null && <ProblemNotice error={sync.error} />}
      <ActionButton
        variant="secondary-sm"
        status={feedback.status}
        pendingLabel="Queuing…"
        successLabel="Queued"
        onClick={() => feedback.run()}
      >
        Sync secret
      </ActionButton>
    </div>
  );
}

function Account() {
  const [open, setOpen] = useState(false);
  const account = usePipecatCloudAccount(open);
  const setDefault = useSetPipecatCloudDefaultRegion();
  const feedback = useActionFeedback(setDefault, { errorDisplay: "inline" });
  const opened = useRef<HTMLDivElement>(null);
  // The pressed button gives way to what it opened.
  useEffect(() => {
    if (open) opened.current?.focus();
  }, [open]);
  if (!open) {
    return (
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen(true)}>
        Check the account
      </button>
    );
  }
  return (
    <div ref={opened} tabIndex={-1} role="group" aria-label="The Pipecat Cloud account" className="outline-none">
      {account.error ? (
        <ProblemNotice
          error={account.error}
          what="The Pipecat Cloud account did not load."
          onRetry={() => void account.refetch()}
        />
      ) : !account.data ? (
        <Skeleton rows={2} />
      ) : (
        <AccountFacts found={account.data} setDefault={setDefault} feedback={feedback} />
      )}
    </div>
  );
}

function AccountFacts({
  found,
  setDefault,
  feedback,
}: {
  found: PipecatCloudAccount;
  setDefault: ReturnType<typeof useSetPipecatCloudDefaultRegion>;
  feedback: ActionFeedback<void>;
}) {
  return (
    <div className="space-y-3">
      <dl className={FACTS}>
        <dt className="text-ink-muted">Our region</dt>
        <dd>
          {found.our_region}, {found.our_region_offered ? "offered, arm64" : "not offered"}
        </dd>
        <dt className="text-ink-muted">Default region</dt>
        <dd>{found.default_region ?? "Not set"}</dd>
        <dt className="text-ink-muted">Agents</dt>
        <dd className="[overflow-wrap:anywhere]">{found.agents.join(", ") || "None"}</dd>
        <dt className="text-ink-muted">Secret sets</dt>
        <dd className="[overflow-wrap:anywhere]">
          {found.secret_sets.map((s) => `${s.name} (${s.region ?? "?"}, ${s.status})`).join(", ") ||
            "None"}
        </dd>
      </dl>
      {found.default_region !== found.our_region && (
        <>
          {setDefault.error != null && <ProblemNotice error={setDefault.error} />}
          <ActionButton
            variant="secondary-sm"
            status={feedback.status}
            pendingLabel="Saving…"
            successLabel="Saved"
            onClick={() => feedback.run()}
          >
            Make {found.our_region} the default
          </ActionButton>
        </>
      )}
    </div>
  );
}

function Logs() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [find, setFind] = useState("");
  const logs = usePipecatCloudLogs(open, find);
  if (!open) {
    return (
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen(true)}>
        Show recent log lines
      </button>
    );
  }
  return (
    <div className="space-y-3">
      <SearchField
        label="Find in the log"
        placeholder="Call id or event, like call_ended"
        value={typed}
        onValueChange={setTyped}
        onSearch={(words) => setFind(searchable(words))}
        className="max-w-xl"
      />
      {logs.error ? (
        <ProblemNotice error={logs.error} what="The log did not load." onRetry={() => void logs.refetch()} />
      ) : !logs.data ? (
        <Skeleton rows={2} />
      ) : logs.data.lines.length === 0 ? (
        <p className="text-meta text-ink-muted">No lines found.</p>
      ) : (
        <ul className="divide-y divide-line" aria-label="Pipecat Cloud log lines">
          {logs.data.lines.map((line, index) => (
            <li key={index} className="py-1 font-mono text-meta [overflow-wrap:anywhere]">
              {line.at ? `${formatIST(line.at)} ` : ""}
              {line.text_redacted}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One word of what the route takes: ids and event names, nothing a log line could not hold. */
function searchable(words: string): string {
  return words.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 100);
}
