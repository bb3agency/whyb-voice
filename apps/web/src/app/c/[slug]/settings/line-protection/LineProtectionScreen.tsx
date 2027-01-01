"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, Phone, PhoneCall, Shield, Sparkle } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { EditableSetting, RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { OpenUnder, RowOpener, SentenceList, SentenceRow } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AgentName } from "@/components/console/agentMark";
import { DatePick, dateFields, fillDates, useDateChoice, type DateChoice } from "@/components/console/dateChoice";
import { PageStack, Panel } from "@/components/console/panel";
import {
  FIELD,
  FIELD_HINT,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
  formatPhone,
} from "@/components/ui";
import {
  normaliseIndianMobile,
  useDecideProposal,
  useFallbackPhone,
  useHealerProposals,
  useLineIncidents,
  usePastLineIncidents,
  useRestoreLine,
  useSetFallbackPhone,
  type HealerProposal,
  type LineIncident,
} from "@/lib/api/healer";
import { isIndianMobile } from "@/lib/phoneNumber";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

/** What the row of past problems opens on. */
const USUAL_DAYS = 30;

/**
 * What callers get when an agent cannot take calls properly, and what went wrong lately (D-1229).
 *
 * What is wrong first: what and since when, the one button that ends it, and behind the others who to
 * ring back and the server's own three sentences. Under it one row each for the backup phone, the
 * suggested fixes, which change nothing until approved, and the problems that are over.
 */
export function LineProtectionScreen() {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const write = useWriteAccess(session, "org:manage", "change line protection");
  const incidents = useLineIncidents(session);
  const items = incidents.data?.items;
  // One that still asks for a press, or has people to ring back, stays in view though it is over.
  const settled = (item: LineIncident) => item.state !== "open" && !item.can_restore && item.call_backs.length === 0;
  const over = items?.filter(settled);
  const above = new Set(items?.filter((item) => !settled(item)).map((item) => item.id));
  const pastDates = useDateChoice(`line-protection:${session.orgSlug}`, USUAL_DAYS);

  useCopilotSurface({
    route: "/c/{slug}/settings/line-protection",
    title: "If a line fails",
    realm: "client",
    saves: "view",
    fields: dateFields("line-problems", pastDates),
    facts: [
      {
        key: "open",
        label: "Line problems still open",
        value: incidents.data ? String(incidents.data.open) : incidents.error ? "could not be read" : "still loading",
      },
      { key: "past_dates", label: "Dates the past problems cover (IST)", value: pastDates.words },
    ],
    apply: (items) => fillDates("line-problems", pastDates, items),
  });

  return (
    <PageStack>
      <Panel className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </Panel>
      <Problems
        session={session}
        slug={slug}
        href={href}
        allowed={write.allowed}
        shown={items?.filter((item) => !settled(item))}
        anyOver={over !== undefined && over.length > 0}
      />
      <SentenceList>
        <BackupPhone session={session} allowed={write.allowed} />
        <Suggestions session={session} slug={slug} href={href} allowed={write.allowed} />
        <Past session={session} dates={pastDates} above={above} />
      </SentenceList>
    </PageStack>
  );
}

type Realm = ReturnType<typeof useClientRealm>;

/** "If an agent stops, calls ring +91 98765 43210", in the words of what the calls can do now. */
function BackupPhone({ session, allowed }: { session: Realm["session"]; allowed: boolean }) {
  const phone = useFallbackPhone(session);
  const save = useSetFallbackPhone(session);
  // What Remove took away, for its Undo.
  const removed = useRef<string | null>(null);
  const saveFeedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (_data, vars) => (vars === null ? "Backup phone removed" : null),
    undo: () => {
      if (removed.current) save.mutate(removed.current);
    },
  });
  // One write sets or clears the phone; its face shows on the button that was pressed.
  const [pressed, setPressed] = useState<"save" | "remove">("save");
  // The number is judged once the owner has left the box or pressed Save, not while typing it.
  const [judged, setJudged] = useState(false);
  const saved = phone.data?.phone_e164 ?? null;
  const editor = useRowEditor(() => (saved ? formatPhone(saved) : ""), save.error);
  const { editing, form: value, setForm, close, open } = editor;
  const normalised = normaliseIndianMobile(value);
  const wrong = value.trim() !== "" && !isIndianMobile(normalised);
  const changed = editing && normalised !== "" && normalised !== saved;
  useRowChange(editor, changed);

  if (!phone.data) {
    return (
      <SentenceRow icon={Shield} place="green" plain>
        {/* An empty box over a failed read would claim no backup phone is set and invite overwriting
            one that is. */}
        {phone.error != null ? (
          <ProblemNotice what="Your backup phone did not load." error={phone.error} onRetry={() => void phone.refetch()} />
        ) : (
          <Skeleton rows={1} label="Loading your backup phone" />
        )}
      </SentenceRow>
    );
  }
  const { forwarding_supported: rings } = phone.data;
  return (
    <SentenceRow icon={Shield} place="green">
      {rings ? "If an agent stops, calls ring " : "Backup phone, not in use yet: "}
      <EditableSetting
        name="Backup phone"
        hint={
          rings
            ? "If your agent stops or is busy, callers ring this phone."
            : "Not in use yet: callers hear “try again later”."
        }
        value={saved ? formatPhone(saved) : rings ? "no one yet" : "none yet"}
        canChange={allowed}
        editing={editing}
        changed={changed}
        status={pressed === "save" ? saveFeedback.status : "idle"}
        onOpen={() => {
          setJudged(false);
          setPressed("save");
          open();
        }}
        onClose={close}
      >
        <RowEditor
          label="Save backup phone"
          changed={changed}
          status={pressed === "save" ? saveFeedback.status : "idle"}
          waitingFor={pressed === "remove" && save.isPending ? "Removing the old one." : null}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => {
            setJudged(true);
            if (wrong || !changed) return;
            setPressed("save");
            save.mutate(normalised, { onSuccess: close });
          }}
        >
          <div className="max-w-md">
            <Field
              id="backup-phone"
              label="Phone number"
              error={judged && wrong ? "Enter an Indian mobile number, like +91 98765 43210." : null}
            >
              {(control) => (
                <>
                  <input
                    {...control}
                    aria-describedby={["backup-phone-hint", control["aria-describedby"]].filter(Boolean).join(" ")}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    className={FIELD}
                    value={value}
                    placeholder="+91 98765 43210"
                    onChange={(event) => setForm(event.target.value)}
                    onBlur={() => setJudged(true)}
                  />
                  {control["aria-invalid"] ? null : (
                    <span id="backup-phone-hint" className={FIELD_HINT}>
                      An Indian mobile your team answers.
                    </span>
                  )}
                </>
              )}
            </Field>
          </div>
        </RowEditor>
        {saved && !changed ? (
          <div className="space-y-3">
            <ActionButton
              variant="secondary-sm"
              status={pressed === "remove" ? saveFeedback.status : "idle"}
              pendingLabel="Removing…"
              successLabel="Removed"
              onClick={() => {
                setPressed("remove");
                removed.current = saved;
                save.mutate(null, { onSuccess: close });
              }}
            >
              Remove
            </ActionButton>
            {pressed === "remove" && editor.refusal ? <ProblemNotice error={editor.refusal} /> : null}
          </div>
        ) : null}
      </EditableSetting>
    </SentenceRow>
  );
}

const MARK = "flex size-11.5 shrink-0 items-center justify-center rounded-[0.9375rem]";

function Problems({
  session,
  slug,
  href,
  allowed,
  shown,
  anyOver,
}: {
  session: Realm["session"];
  slug: string;
  href: Realm["href"];
  allowed: boolean;
  /** The ones that are not over, or still ask something of the owner; undefined while they
   *  are not read. */
  shown: LineIncident[] | undefined;
  /** Some of the last 30 days' are over, which their own row says. */
  anyOver: boolean;
}) {
  const incidents = useLineIncidents(session);
  const restore = useRestoreLine(session);
  // The dialog shows a refusal inside itself and closes on success, so the success is said
  // in a toast where the person is still looking.
  const restoreFeedback = useActionFeedback(restore, {
    errorDisplay: "inline",
    successToast: "Your line is back on",
  });
  const [confirming, setConfirming] = useState<LineIncident | null>(null);
  const newest = shown?.find((item) => item.can_restore);
  // Back on already, from another tab or by a press whose answer was lost: nothing is left to ask.
  const asking = confirming && (restore.isPending || shown?.some((item) => item.id === confirming.id && item.can_restore)) ? confirming : null;

  return (
    <Panel>
      {incidents.error != null && (
        <ProblemNotice what="Problems with your lines did not load." error={incidents.error} onRetry={() => void incidents.refetch()} />
      )}
      {incidents.isLoading ? (
        <Skeleton rows={3} label="Checking your lines" />
      ) : !shown ? null : shown.length === 0 ? (
        <div className="flex items-center gap-4">
          <span aria-hidden data-place="green" className={`${MARK} bg-(--place-tint) text-(--place)`}>
            <Check className="size-5.5" />
          </span>
          <h2 className="text-heading text-ink">{anyOver ? "No open problems" : "No problems in the last 30 days"}</h2>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((item) => (
            <Problem
              key={item.id}
              item={item}
              callHref={(id) => href(`/c/${slug}/calls/${id}`)}
              // One filled button on the page: the newest line that can be turned back on.
              filled={item.id === newest?.id}
              // Its dialog shows the wait.
              disabled={!allowed || restore.isPending}
              onRestore={() => setConfirming(item)}
            />
          ))}
        </ul>
      )}
      {asking && (
        <ConfirmDialog
          title="Switch the line back on?"
          confirmLabel="Switch it back on"
          tone="primary"
          pendingLabel="Switching it on…"
          status={restoreFeedback.status}
          error={restore.error}
          onCancel={() => {
            // Or the refusal would greet the next line's dialog.
            restore.reset();
            setConfirming(null);
          }}
          onConfirm={() =>
            restore.mutate(asking.id, { onSuccess: () => setConfirming(null) })
          }
        >
          Callers reach {asking.agent_name ?? "your agent"} again now. If calls fail again, we step back in.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function Problem({
  item,
  callHref,
  filled,
  disabled,
  onRestore,
}: {
  item: LineIncident;
  callHref: (callId: string) => string;
  filled: boolean;
  disabled: boolean;
  onRestore: () => void;
}) {
  const [opened, setOpened] = useState<"calls" | "story" | null>(null);
  const press = (which: "calls" | "story") => () => setOpened(opened === which ? null : which);
  const open = item.state === "open";
  const forwarded = open && item.protection === "forwarded";
  // What the owner has to do stands in view; that there is nothing to do is part of the story.
  const askedOf = item.must_act || forwarded;
  const calls = item.call_backs.length;
  return (
    <li className="flex gap-3 py-(--panel-y) first:pt-0 last:pb-0 sm:gap-4">
      <span
        aria-hidden
        data-place="green"
        className={`${MARK} ${open ? "bg-danger-soft text-danger" : "bg-(--place-tint) text-(--place)"}`}
      >
        {open ? <Phone className="size-5.5" /> : <Check className="size-5.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-heading text-ink [overflow-wrap:anywhere]">
          <span className="sr-only">{open ? "Ongoing: " : "Fixed: "}</span>
          {item.headline}
        </h2>
        <p className="mt-0.5 text-body text-ink-muted">
          {`${span(item)}.`}
          {forwarded ? " Calls ring your backup phone." : ""}
          {askedOf ? ` ${item.your_part}` : ""}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {item.can_restore && (
            <ActionButton
              variant={filled ? "primary" : "secondary"}
              disabled={disabled}
              aria-label={`Switch it back on: ${item.headline}`}
              onClick={onRestore}
            >
              Switch it back on
            </ActionButton>
          )}
          {calls > 0 && (
            <button type="button" className={SECONDARY_BUTTON} aria-expanded={opened === "calls"} onClick={press("calls")}>
              <PhoneCall aria-hidden className="size-4" />
              {`${formatCount(calls)} ${calls === 1 ? "call" : "calls"} to ring back`}
              <span className="sr-only">{`: ${item.headline}`}</span>
            </button>
          )}
          <button
            type="button"
            className={SECONDARY_BUTTON}
            aria-expanded={opened === "story"}
            aria-label={`What happened: ${item.headline}`}
            onClick={press("story")}
          >
            What happened
          </button>
        </div>
        {opened === "calls" && (
          <ul className="mt-3 flex flex-wrap gap-2 rounded-card bg-app p-4">
            {item.call_backs.map((call) => (
              <li key={call.call_id}>
                <Link href={callHref(call.call_id)} className={SECONDARY_BUTTON_SM}>
                  <PhoneCall aria-hidden className="h-3.5 w-3.5" />
                  <span>
                    <span className="max-sm:sr-only">Ring back, called </span>
                    {formatIST(call.at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {opened === "story" && (
          <div className="mt-3 rounded-card bg-app p-4">
            <Story item={item} part={!askedOf} />
          </div>
        )}
      </div>
    </li>
  );
}

/** "Since 26 Dec, 5:30 pm", "From … to …". */
function span(item: LineIncident): string {
  if (item.state === "open") return `Since ${formatIST(item.opened_at)}`;
  return `From ${formatIST(item.opened_at)}${item.resolved_at ? ` to ${formatIST(item.resolved_at)}` : ""}`;
}

/** The server's three sentences: what happened, what we did, and what the owner has to do. */
function Story({ item, part = true }: { item: LineIncident; part?: boolean }) {
  return (
    <div className="space-y-2 text-body">
      <p className="text-ink-muted">{item.what_happened}</p>
      <dl className="space-y-1">
        <Sentence term="What we did" text={item.what_we_did} />
        {part ? <Sentence term="Your part" text={item.your_part} /> : null}
        {item.agent_name ? (
          <Sentence term="Agent" text={<AgentName id={item.agent_id} name={item.agent_name} className="text-ink" />} />
        ) : null}
      </dl>
    </div>
  );
}

/** The problems that are over, behind one row, for the dates somebody asks about. `above` are the
 *  ones the page already shows over it: older ones with people to ring back are listed only here. */
function Past({ session, dates, above }: { session: Realm["session"]; dates: DateChoice; above: ReadonlySet<string> }) {
  const past = usePastLineIncidents(session, dates);
  const items = past.data?.items.filter((item) => item.state !== "open" && !above.has(item.id)) ?? [];
  const [open, setOpen] = useState(false);
  const count = past.data
    ? `${formatCount(items.length)}${past.data.complete === false ? "+" : ""} ${items.length === 1 ? "problem" : "problems"} fixed`
    : "Problems fixed";
  return (
    <SentenceRow
      icon={Check}
      place="sea"
      plain
      end={<RowOpener label="Show" about={count} open={open} onPress={() => setOpen(!open)} />}
    >
      <b className="font-semibold">{count}</b>{" "}
      <span className="text-ink-muted">{dates.picked ? "in these dates" : `in the last ${dates.usualDays} days`}</span>
      <OpenUnder open={open}>
        <div className="mb-4 flex">
          <DatePick choice={dates} />
        </div>
        {past.error && !past.data ? <ProblemNotice what="Past problems did not load." error={past.error} onRetry={() => void past.refetch()} /> : null}
        {past.data && items.length === 0 ? <p className="text-body text-ink-muted">No problems in these dates.</p> : null}
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <li key={item.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <div>
                <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{item.headline}</h3>
                <p className="text-meta text-ink-muted">{span(item)}</p>
              </div>
              <Story item={item} />
            </li>
          ))}
        </ul>
      </OpenUnder>
    </SentenceRow>
  );
}

function Sentence({ term, text }: { term: string; text: ReactNode }) {
  return (
    <div className="sm:flex sm:gap-2">
      <dt className="shrink-0 font-semibold text-ink sm:w-28">{term}</dt>
      <dd className="text-ink-muted">{text}</dd>
    </div>
  );
}

function Suggestions({
  session,
  slug,
  href,
  allowed,
}: {
  session: Realm["session"];
  slug: string;
  href: Realm["href"];
  allowed: boolean;
}) {
  const proposals = useHealerProposals(session);
  const decide = useDecideProposal(session);
  // A decided suggestion leaves the list, so its outcome is said in a toast.
  const decideFeedback = useActionFeedback(decide, {
    errorDisplay: "inline",
    successToast: (_data, vars) =>
      vars.decision === "apply" ? "Fix applied" : "Suggestion dismissed",
  });
  const [deciding, setDeciding] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<HealerProposal | null>(null);
  const [open, setOpen] = useState(false);
  if (proposals.error || !proposals.data) {
    return proposals.error ? (
      <SentenceRow icon={Sparkle} place="evening" plain>
        <ProblemNotice what="Suggested fixes did not load." error={proposals.error} onRetry={() => void proposals.refetch()} />
      </SentenceRow>
    ) : null;
  }
  const pending = proposals.data.items.filter((p) => p.status === "pending");
  if (pending.length === 0) return null;

  const screenHref = (p: HealerProposal): string =>
    p.screen === "knowledge"
      ? href(`/c/${slug}/knowledge`)
      : href(`/c/${slug}/agents/${p.agent_id}`);

  const count = pending.length === 1 ? "One fix to approve" : `${formatCount(pending.length)} fixes to approve`;
  return (
    <SentenceRow
      icon={Sparkle}
      place="evening"
      plain
      end={
        <RowOpener
          label={pending.length === 1 ? "See it" : "See them"}
          about={count}
          open={open}
          onPress={() => setOpen(!open)}
        />
      }
    >
      <b className="font-semibold">{count}</b>{" "}
      {pending.length === 1 ? <span className="text-ink-muted">{pending[0]!.title}</span> : null}
      <OpenUnder open={open}>
        <p className="mb-3 text-meta text-ink-muted">Nothing changes until you approve.</p>
        <ul className="divide-y divide-line">
          {pending.map((p) => (
            <li key={p.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <h3 className="text-body font-semibold text-ink">
                {p.title}
              </h3>
              {p.agent_name && (
                <p className="text-meta text-ink">
                  <AgentName id={p.agent_id} name={p.agent_name} />
                </p>
              )}
              <p className="text-body text-ink-muted">{p.body}</p>
              <div className="flex flex-wrap gap-2">
                {p.can_apply ? (
                  <ActionButton
                    variant="secondary"
                    // Its dialog shows the wait.
                    disabled={!allowed || decide.isPending}
                    onClick={() => setConfirming(p)}
                  >
                    {p.action_label}
                  </ActionButton>
                ) : (
                  <Link href={screenHref(p)} className={SECONDARY_BUTTON}>
                    {p.action_label}
                  </Link>
                )}
                <ActionButton
                  variant="secondary"
                  status={deciding === p.id && !confirming ? decideFeedback.status : undefined}
                  pendingLabel="Dismissing…"
                  successLabel="Dismissed"
                  disabled={!allowed || (decide.isPending && deciding !== p.id)}
                  onClick={() => {
                    setDeciding(p.id);
                    decide.mutate({ id: p.id, decision: "dismiss" });
                  }}
                >
                  Dismiss
                </ActionButton>
              </div>
              {decide.error != null && !confirming && deciding === p.id && <ProblemNotice error={decide.error} />}
            </li>
          ))}
        </ul>
      </OpenUnder>
      {confirming && (
        <ConfirmDialog
          title={`${confirming.title}?`}
          confirmLabel={confirming.action_label}
          tone="primary"
          pendingLabel="Applying…"
          status={decideFeedback.status}
          error={decide.error}
          onCancel={() => {
            decide.reset();
            setConfirming(null);
          }}
          onConfirm={() => {
            setDeciding(confirming.id);
            decide.mutate(
              { id: confirming.id, decision: "apply" },
              { onSuccess: () => setConfirming(null) },
            );
          }}
        >
          <p className="text-ink">
            {/* Only going back to an earlier script is applied here (`can_apply`). */}
            {confirming.agent_name ?? "Your agent"} uses that script from now on.
          </p>
          <p>{confirming.body}</p>
        </ConfirmDialog>
      )}
    </SentenceRow>
  );
}
