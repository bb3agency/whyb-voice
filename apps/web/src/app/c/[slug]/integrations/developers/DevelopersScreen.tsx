"use client";

import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { Fragment, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AgentName } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { RowMenu } from "@/components/arc/menu";
import {
  ListCard,
  OpenUnder,
  PickChip,
  RowEnds,
  RowInfo,
  RowOpener,
  SentenceCard,
  SentenceList,
  SentenceRow,
  ThingRow,
} from "@/components/callSentence";
import { StatusPill } from "@/components/console/statusPill";
import { FootedDrawer, FormFoot } from "@/components/formFoot";
import { useFormValidation } from "@/components/formValidation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import { CopyButton } from "@/components/interior/copy-button";
import { Why } from "@/components/why";
import { useAgents } from "@/lib/api/agents";
import { API_BASE } from "@/lib/api/client";
import { useOwnAccess, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";

import { CopyRow, SecretNeverSeen } from "../../lead-sources/IssuedSecretNotice";
import { OnceDrawer } from "../OnceDrawer";
import { SEND_RESULTS } from "../anchors";
import {
  useApiActivity,
  useApiKeys,
  useCreateApiKey,
  useRenewApiKey,
  useRevokeApiKey,
  type ApiKey,
  type CreatedApiKey,
} from "./api";
import { PRESETS, SCOPE_WORDS, parseAddresses, presetScopes, type PresetId } from "./presets";
import { plainWords, wordsFor } from "@/lib/plainWords";
import { unanswered, useHold } from "@/lib/useHold";

const STATE: Record<ApiKey["state"], { label: string; tone: NoticeTone }> = {
  active: { label: "Working", tone: "ok" },
  expiring: { label: "Expires soon", tone: "warn" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Revoked", tone: "neutral" },
};

const DOT: Record<NoticeTone, string> = {
  ok: "bg-brand",
  warn: "bg-warn",
  stop: "bg-danger",
  neutral: "bg-ink-faint",
  info: "bg-ink-faint",
};

const CHECK_KEY = `curl ${API_BASE}/api/v1/me \\\n  -H "Authorization: Bearer YOUR_KEY"`;

/** "640 ms", "1.1 s". */
const tookWords = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/**
 * Keys for the business's own systems to use the public API (D-1047): make one, see what
 * each one did in the last day, renew it before it lapses, stop it at once.
 *
 * The key is shown once, in the drawer that made it. The list shows only its first
 * characters, so a screenshot of this page is never a disclosure.
 */
export function DevelopersScreen() {
  const { session, href } = useClientRealm();
  const write = useWriteAccess(session, "org:manage", "make or stop API keys");
  const own = useOwnAccess(session, "org:manage", "make or stop API keys");
  const keys = useApiKeys(session, write.allowed);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<CreatedApiKey | null>(null);
  const [stopping, setStopping] = useState<ApiKey | null>(null);
  const revoke = useRevokeApiKey(session);
  const revokeFeedback = useActionFeedback(revoke, { errorDisplay: "inline" });
  const renew = useRenewApiKey(session);
  const renewFeedback = useActionFeedback(renew, { errorDisplay: "inline" });
  const [keyFilter, setKeyFilter] = useState<string | null>(null);
  const [failedOnly, setFailedOnly] = useState(false);
  const [showing, setShowing] = useState(false);
  const activity = useApiActivity(session, keyFilter, failedOnly, write.allowed);
  // Undefined until the keys arrive: a failed or parked read is refused below, never shown
  // as "No keys yet".
  const list = keys.data?.keys;
  const names = new Map(list?.map((k) => [k.id, k.name]));
  const held = useHold(unanswered(keys));

  const header = (
    <PageTop
      // The menu's word for this address is its parent's, "Integrations".
      title="API keys"
      // How many work, and what was refused, is on each key below.
      summary="Place calls, read results and keep your do-not-call list."
      back={{ href: href(`/c/${session.orgSlug}/integrations`), label: "Integrations" }}
      actions={
        own.allowed ? (
          <button type="button" onClick={() => setMaking(true)} className={PRIMARY_BUTTON}>
            <Plus aria-hidden className="h-4 w-4" />
            Make a key
          </button>
        ) : undefined
      }
    />
  );
  if (!write.allowed) {
    return (
      <PageStack>
        {header}
        <Panel>
          {write.reason ? <RestrictionNote reason={write.reason} /> : <Skeleton rows={3} label="Loading your keys…" />}
        </Panel>
      </PageStack>
    );
  }

  const firstRequest = (
    <SentenceCard heading="h2" title="First request">
      <SentenceRow
        icon={FileText}
        place="evening"
        plain
        end={<RowOpener label="Show it" about="a first request" open={showing} onPress={() => setShowing(!showing)} />}
      >
        Try a key with one request
        <RowInfo about="a first request">
          <p>
            Send the key as a bearer token. The header means a retry never rings twice. Every answer says how many requests are left this minute.
          </p>
        </RowInfo>
        <span className="mt-0.5 block text-meta text-ink-muted">
          Each key works from a server, never from a web page.
        </span>
        <OpenUnder open={showing}>
          <p className="text-meta font-semibold text-ink-muted">Check a key works</p>
          <div className="mt-1 flex items-start gap-1">
            {/* Broken where a shell allows it: a line broken inside a word is copied wrong by eye. */}
            <pre className="min-w-0 flex-1 font-mono text-meta whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
              {CHECK_KEY.split(/(?<=\/)(?!\/)/).map((part, i) => (
                <Fragment key={i}>
                  {i > 0 ? <wbr /> : null}
                  {part}
                </Fragment>
              ))}
            </pre>
            <CopyButton value={CHECK_KEY} label="Copy the command" />
          </div>
          <p className="mt-3 text-meta text-ink-muted">
            Calls that ring a phone need an <span className="font-mono">Idempotency-Key</span> header of up to
            255 characters.
          </p>
          <p className="mt-1 text-meta text-ink-muted">
            <Link href={href(`/c/${session.orgSlug}/integrations#${SEND_RESULTS}`)} className="underline">
              Webhooks
            </Link>{" "}
            tell your system when calls finish.
          </p>
        </OpenUnder>
      </SentenceRow>
    </SentenceCard>
  );

  return (
    <PageStack>
      {header}

      <RestrictionNote reason={own.reason} />
      <ListCard
        heading="h2"
        title="Your keys"
        info={
          <p>
            A key can do only what you can do, and only what you tick. Keys stop after 90 days
            unless you renew them.
          </p>
        }
      >
        {(revoke.error && !stopping) || renew.error ? (
          <div className="space-y-3 py-3">
            {revoke.error && !stopping && <ProblemNotice error={revoke.error} />}
            {renew.error && <ProblemNotice error={renew.error} />}
          </div>
        ) : null}
        {keys.isLoading ? (
          <div className="py-3">
            <Skeleton rows={3} label="Loading your keys…" />
          </div>
        ) : keys.error || !list ? (
          <div className="py-3">
            <ProblemNotice
              what="Your API keys did not load."
              error={keys.error ?? new Error("Your API keys did not load.")}
              onRetry={() => void keys.refetch()}
            />
          </div>
        ) : list.length === 0 ? (
          <p className="py-3 text-body text-ink-muted">No keys yet.</p>
        ) : (
          <SentenceList bare label="Your keys">
            {list.map((key) => {
              const state = lookup(STATE, key.state);
              return (
                <ThingRow
                  key={key.id}
                  mark={<span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[state?.tone ?? "neutral"]}`} />}
                  endBelow
                  endInset="max-sm:pl-5"
                  end={
                    key.state === "active" || key.state === "expiring" ? (
                      <RowEnds>
                        <ActionButton
                          variant="text"
                          status={renew.variables === key.id ? renewFeedback.status : undefined}
                          successLabel="Renewed"
                          pendingLabel="Renewing…"
                          disabled={!own.allowed}
                          onClick={() => renew.mutate(key.id)}
                          aria-label={`Renew ${key.name}`}
                        >
                          Renew
                        </ActionButton>
                        <RowMenu
                          label={key.name}
                          items={[
                            {
                              id: "revoke",
                              label: "Revoke",
                              ariaLabel: `Revoke ${key.name}`,
                              tone: "danger",
                              disabled: !own.allowed,
                              onSelect: () => setStopping(key),
                            },
                          ]}
                        />
                      </RowEnds>
                    ) : null
                  }
                >
                  <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-semibold">{key.name}</span>
                    {key.state === "active" ? (
                      // Its green dot says it; the word stays for a screen reader.
                      <span className="sr-only">{state?.label}</span>
                    ) : (
                      <StatusPill tone={state?.tone ?? "neutral"}>{state?.label ?? plainWords(key.state)}</StatusPill>
                    )}
                  </span>
                  <span className="mt-0.5 block text-meta text-ink-muted">
                    <span className="font-mono">{key.display_prefix}…</span>{" "}
                    {key.scopes.map((s) => wordsFor(SCOPE_WORDS, s)).join(", ")}
                  </span>
                  <span className="mt-0.5 block text-meta text-ink-muted">
                    {key.state === "revoked" && key.revoked_at
                      ? `Revoked ${formatIST(key.revoked_at)}`
                      : `Expires ${formatIST(key.expires_at)}`}
                    {key.last_used_at ? `. Last used ${formatIST(key.last_used_at)}` : ". Not used yet"}
                  </span>
                  {key.health.requests_24h > 0 && (
                    <span className="mt-0.5 block text-meta text-ink-muted">
                      {`Last 24 hours: ${formatCountOf(key.health.requests_24h, "request")}, ${formatCount(key.health.failed_24h)} refused`}
                      {key.health.last_rate_limited_at
                        ? `. Slowed down ${formatIST(key.health.last_rate_limited_at)}`
                        : ""}
                    </span>
                  )}
                </ThingRow>
              );
            })}
          </SentenceList>
        )}
      </ListCard>

      {firstRequest}

      {/* The keys stand above it, any number of rows, and would push it down as they are read. */}
      {held ? null : (
        <Panel className="py-1!">
          <section aria-label="Recent requests">
            <h2 className="sr-only">Recent requests</h2>
            {/* Nothing sent and nothing narrowed: there is nothing to filter. */}
            {keyFilter === null && !failedOnly && !activity.data?.requests.length ? (
              <p className="border-b border-line py-3 text-body font-semibold text-ink">Recent requests</p>
            ) : (
              <p className="border-b border-line py-2.5 leading-9 text-ink">
                Show{" "}
                <PickChip
                  label="Result"
                  value={failedOnly ? "refused" : "every"}
                  options={[
                    { value: "every", label: "every request" },
                    { value: "refused", label: "refused requests" },
                  ]}
                  onChange={(next) => setFailedOnly(next === "refused")}
                />
                {list && list.length > 1 ? (
                  <>
                    {" "}
                    from{" "}
                    <PickChip
                      label="Key"
                      value={keyFilter ?? ""}
                      options={[{ value: "", label: "all keys" }, ...list.map((key) => ({ value: key.id, label: key.name }))]}
                      onChange={(next) => setKeyFilter(next === "" ? null : next)}
                    />
                  </>
                ) : null}
                <span className="block text-meta leading-snug text-ink-muted">The last 100, newest first.</span>
              </p>
            )}
            {activity.isLoading ? (
              <div className="py-3">
                <Skeleton rows={3} label="Loading recent requests…" />
              </div>
            ) : activity.error || !activity.data ? (
              <div className="py-3">
                <ProblemNotice
                  what="Recent requests did not load."
                  error={activity.error ?? new Error("Recent requests did not load.")}
                  onRetry={() => void activity.refetch()}
                />
              </div>
            ) : activity.data.requests.length === 0 ? (
              <p className="py-3 text-body text-ink-muted">
                {failedOnly ? "No refused requests." : keyFilter ? "Nothing with this key yet." : "Nothing yet."}
              </p>
            ) : (
              <SentenceList bare label="Recent requests">
                {activity.data.requests.map((row) => (
                  <ThingRow
                    key={row.id}
                    mark={
                      <StatusPill tone={row.status >= 400 ? "stop" : "ok"} className="min-w-14 tabular-nums">
                        {row.status}
                      </StatusPill>
                    }
                  >
                    <span className="font-mono text-meta">
                      {row.method} {row.route}
                    </span>
                    <span className="mt-0.5 block text-meta tabular-nums text-ink-muted">
                      {[
                        formatIST(row.created_at),
                        tookWords(row.latency_ms),
                        keyFilter ? null : names.get(row.api_key_id),
                        row.replayed ? "answered from the first try" : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                    {row.problem_code && (
                      <Why label="Why, and what to do" className="mt-1 min-w-0">
                        <p>{row.remediation ?? "Check the request and try again."}</p>
                        <p className="font-mono [overflow-wrap:anywhere]">{row.problem_code}</p>
                        {row.trace_id && <p className="font-mono [overflow-wrap:anywhere]">{`Reference ${row.trace_id}`}</p>}
                      </Why>
                    )}
                  </ThingRow>
                ))}
              </SentenceList>
            )}
          </section>
        </Panel>
      )}

      <MakeKeyDrawer
        open={making}
        onClose={() => setMaking(false)}
        onMade={(created) => {
          setMaking(false);
          setMade(created);
        }}
      />

      <OnceDrawer open={made !== null} title="Your new key" onSaved={() => setMade(null)}>
        {made && (
          <>
            <CopyRow label={made.key.name} value={made.secret} copyLabel="Copy the key" />
            <p className="text-meta text-ink-muted">Keep it on your server or in your automation tool.</p>
            <p className="text-meta text-ink-muted">Never put it in a web page or an app.</p>
          </>
        )}
      </OnceDrawer>

      {stopping && (
        <ConfirmDialog
          title={`Revoke ${stopping.name}?`}
          confirmLabel="Revoke the key"
          pendingLabel="Revoking…"
          successLabel="Revoked"
          cancelLabel="Keep it"
          status={revokeFeedback.status}
          error={revoke.error}
          onCancel={() => {
            revoke.reset();
            setStopping(null);
          }}
          onConfirm={() => revoke.mutate(stopping.id, { onSuccess: () => setStopping(null) })}
        >
          <p>Its next request is refused. Anything using it stops.</p>
          <p>
            <strong className="font-semibold text-ink">This cannot be undone.</strong> Make a new key to
            replace it.
          </p>
        </ConfirmDialog>
      )}
    </PageStack>
  );
}

function MakeKeyDrawer({
  open,
  onClose,
  onMade,
}: {
  open: boolean;
  onClose: () => void;
  onMade: (created: CreatedApiKey) => void;
}) {
  const { session } = useClientRealm();
  const agents = useAgents(session);
  const create = useCreateApiKey(session);
  const feedback = useActionFeedback(create, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<PresetId>("read");
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [addresses, setAddresses] = useState("");
  const [rate, setRate] = useState("");
  const formId = "make-api-key";
  const close = () => {
    // The drawer stays mounted between openings, so a refusal would greet the next one.
    create.reset();
    onClose();
  };

  const submit = () => {
    const perMinute = Number.parseInt(rate, 10);
    const ranges = parseAddresses(addresses);
    create.mutate(
      {
        name: name.trim(),
        scopes: presetScopes(preset),
        agent_ids: agentIds.length ? agentIds : null,
        ip_cidrs: ranges.length ? ranges : null,
        rate_per_minute: Number.isFinite(perMinute) ? perMinute : null,
      },
      {
        onSuccess: (created) => {
          setName("");
          setAgentIds([]);
          setAddresses("");
          setRate("");
          onMade(created);
        },
      },
    );
  };

  const toggleAgent = (id: string) =>
    setAgentIds((current) => (current.includes(id) ? current.filter((a) => a !== id) : [...current, id]));

  return (
    <FootedDrawer
      open={open}
      onClose={close}
      title="Make an API key"
      description="We will ask for the code we email you."
      dirty={name.length > 0}
    >
      <form id={formId} onSubmit={valid.onSubmit(submit)} noValidate className="space-y-5">
        <div>
        <label className="block">
          <span className={FIELD_LABEL}>Name</span>
          <input
            {...valid.field("name", "Give the key a name.")}
            className={FIELD}
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="Office CRM"
            required
          />
        </label>
        {valid.error("name")}
        <span className={FIELD_HINT}>So you can tell your keys apart.</span>
        </div>

        <fieldset className="space-y-2">
          <legend className={FIELD_LABEL}>What it may do</legend>
          {PRESETS.map((p) => (
            <label key={p.id} className="flex items-start gap-2 text-body touch:min-h-11">
              <input
                type="radio"
                name="preset"
                className="mt-1"
                checked={preset === p.id}
                onChange={() => setPreset(p.id)}
              />
              <span>
                <span className="font-semibold text-ink">{p.label}</span>
                <span className="block text-meta text-ink-muted">{p.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {agents.isLoading ? (
          <Skeleton rows={1} label="Loading your agents…" />
        ) : agents.error || !agents.data ? (
          <ProblemNotice
            what="Your agents did not load."
            error={agents.error ?? new Error("Your agents did not load.")}
            onRetry={() => void agents.refetch()}
          />
        ) : agents.data.length > 1 && (
          <fieldset className="space-y-2">
            <legend className={FIELD_LABEL}>Only these agents (optional)</legend>
            {agents.data.map((agent) => (
              <label key={agent.id} className="flex items-center gap-2 text-body touch:min-h-11">
                <input
                  type="checkbox"
                  checked={agentIds.includes(agent.id)}
                  onChange={() => toggleAgent(agent.id)}
                />
                <AgentName id={agent.id} name={agent.name} />
              </label>
            ))}
            <span className={FIELD_HINT}>Leave all unticked to allow every agent.</span>
          </fieldset>
        )}

        <label className="block">
          <span className={FIELD_LABEL}>Only from these addresses (optional)</span>
          <textarea
            className={FIELD}
            rows={2}
            value={addresses}
            onChange={(e) => setAddresses(e.target.value)}
            placeholder="203.0.113.7, 198.51.100.0/24"
          />
          <span className={FIELD_HINT}>Your server&apos;s address. Requests from elsewhere are refused.</span>
        </label>

        <label className="block">
          <span className={FIELD_LABEL}>Most requests a minute (optional, up to 120)</span>
          <input
            className={FIELD}
            inputMode="numeric"
            value={rate}
            onChange={(e) => setRate(e.target.value.replace(/\D/g, ""))}
            placeholder="120"
          />
        </label>
        {/* The key is in the answer and is shown once, so this waits for it. */}
        <FormFoot
          busy={create.isPending}
          problem={
            create.error && (
              <>
                <ProblemNotice error={create.error} />
                <SecretNeverSeen error={create.error}>
                  <span className="block">If it is in your list now, revoke it and make another.</span>
                  <span className="block">Its key cannot be shown again.</span>
                </SecretNeverSeen>
              </>
            )
          }
        >
          <ActionButton variant="secondary" onClick={close} disabled={create.isPending}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            form={formId}
            status={feedback.status}
            pendingLabel="Making it…"
            successLabel="Made"
          >
            Make the key
          </ActionButton>
        </FormFoot>
      </form>
    </FootedDrawer>
  );
}
