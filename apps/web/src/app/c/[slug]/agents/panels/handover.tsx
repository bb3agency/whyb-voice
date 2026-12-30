"use client";

/**
 * WHO A CALLER IS PUT THROUGH TO (D-533, D-1380): urgent callers, to everybody chosen for them at
 * once, and callers who ask for a person, to one after another.
 *
 * **WHETHER A CALL CAN BE PUT THROUGH AT ALL IS THE ENGINE'S ANSWER, NOT THIS PANEL'S (D-592).**
 * `GET …/handoff` returns it as `unavailable_reason` with its `remediation`. Render the server's
 * sentence.
 *
 * The people come from the business profile (D-695), where their names and mobiles are kept once for
 * every agent. One person may be on either list or both, with one note and one "away".
 *
 * Everything here saves at once: "move Priya above Ravi and switch Ravi off while he is away" is one
 * intention, and four requests over rows can half-apply into two people at the same position.
 */

import Link from "next/link";
import { ListOrdered, MessageCircle, Users } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowCards, RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { SaveBar } from "@/components/console/saveBar";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  NOTICE_BAR,
  NOTICE_BASE,
} from "@/components/ui";
import { useHandoff, useSetHandoff, type Agent, type HandoffOut } from "@/lib/api/agents";
import { setupHref, useBusinessProfile } from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { isChanged, ontoLatest, toEdit, toSave, type HandoverEdit } from "./handoverDraft";
import { FLUSH, PeopleChips, PeopleNotes, type HandoverTools } from "./handoverPeople";
import { RecentHandovers } from "./handoverRecent";
import { UrgentCard } from "./handoverUrgent";

const PEOPLE = new Intl.ListFormat("en-IN", { type: "conjunction" });

export function Handover({ agent }: { agent: Agent }) {
  const { session, href: realmHref } = useClientRealm();
  const handoff = useHandoff(session, agent.id);
  const profile = useBusinessProfile(session);
  const save = useSetHandoff(session, agent.id);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline", successToast: "Changes saved" });
  // `PUT /v1/agents/{id}/handoff` is `org:manage`; staff read this panel on `agents:read`.
  const write = useWriteAccess(session, "org:manage", "change who calls are put through to");

  // What is being changed, and the answer it was opened on: a save names that answer's digest, so a
  // list changed elsewhere since is refused rather than written over. Null follows the server, whose
  // answer is read again every time the page is come back to.
  const [draft, setDraft] = useState<{ began: HandoffOut; edit: HandoverEdit } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const why = useId();

  const saved = handoff.data;
  const asSaved = useMemo(() => (saved ? toEdit(saved) : null), [saved]);
  const dirty = draft !== null && isChanged(draft.edit, draft.began);
  useUnsavedGuard(dirty);

  // The AI's list arrives while something else is being changed: it joins the change, or the save
  // would be refused as somebody else's.
  useEffect(() => {
    if (!saved || !draft?.began.urgent.writing || saved.urgent.writing) return;
    setDraft({ began: saved, edit: ontoLatest(toEdit(draft.began), draft.edit, toEdit(saved)) });
  }, [saved, draft]);

  // Read again each time the page is come back to: one that fails then must not take the list, and what is being
  // changed in it, off the screen.
  const unread = !handoff.data && handoff.error ? handoff : !profile.data && profile.error ? profile : null;
  if (handoff.isLoading || profile.isLoading || unread) {
    return unread ? (
      <ProblemNotice what="Who takes its calls did not load." error={unread.error} onRetry={() => void unread.refetch()} />
    ) : (
      <Skeleton rows={4} />
    );
  }
  if (!saved || !asSaved || !profile.data) return null;

  const began = draft?.began ?? saved;
  const edit = draft?.edit ?? asSaved;
  const change = (next: Partial<HandoverEdit>) => setDraft({ began, edit: { ...edit, ...next } });
  const contacts = profile.data.contacts;
  const contactsHref = setupHref((path) => realmHref(`/c/${session.orgSlug}${path}`), "contacts");
  const tools: HandoverTools = {
    contacts,
    rows: edit.rows,
    setRows: (rows) => change({ rows }),
    open,
    setOpen,
    canChange: write.allowed,
  };

  const send = () =>
    save.mutate(toSave(edit, began), {
      onSuccess: () => {
        setDraft(null);
        setOpen(null);
      },
    });

  const loadLatest = async () => {
    const latest = (await handoff.refetch({ throwOnError: true })).data;
    if (!latest) return;
    setDraft({ began: latest, edit: ontoLatest(toEdit(began), edit, toEdit(latest)) });
    save.reset();
  };

  /*
   * A warning only when the owner has something to do. "Off" restates the switch, and
   * "outside hours" or "this agent cannot transfer" ask nothing of them, so those are a
   * quiet line at most. The two that need action: on with nobody switched on (judged on
   * the DRAFT, so it clears the moment someone is added) and hours the server cannot read.
   */
  const tried = edit.rows.filter((row) => row.calls);
  const nobodyChosen = edit.enabled && !tried.some((row) => row.active);
  const needsHours = edit.enabled && !nobodyChosen && saved.unavailable_reason === "hours_unknown";
  const quietNote =
    saved.unavailable_reason === "platform_cannot_transfer" ||
    (edit.enabled && !nobodyChosen && saved.unavailable_reason === "outside_hours")
      ? saved.remediation
      : null;
  const onDuty = saved.members.find((member) => member.id === saved.on_duty_member_id)?.label;
  const listed = edit.rows.filter((row) => row.calls || row.urgent);
  const agreed = new Set(began.members.flatMap((member) => (member.whatsapp_agreed ? [member.contact_id] : [])));
  const unsaid = listed
    .filter((row) => !agreed.has(row.contact_id))
    .map((row) => contacts.find((contact) => contact.id === row.contact_id)?.label ?? "someone since removed");
  const suggested = saved.urgent.suggested && !edit.urgent.enabled && !edit.rows.some((row) => row.urgent);

  // No switch or list where no call can be put through: both would save and change nothing.
  // The list is kept, and is back with the first line that can.
  if (saved.unavailable_reason === "platform_cannot_transfer" && saved.recent.length === 0) {
    return <p className="text-body text-ink-muted">{saved.remediation}</p>;
  }

  return (
    <RowCards>
      <ReadAgainFailed what="Who takes its calls did not load again." read={handoff.error ? handoff : profile} />
      <form
        className="space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty) send();
        }}
      >
        {suggested ? (
          <Panel className="py-3!">
            <p className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
              <span className="font-semibold">Your callers may have emergencies.</span> Choose who we ring.
            </p>
          </Panel>
        ) : null}
        {/* Held while it saves: a change made then would be read over by the saved list. */}
        <fieldset disabled={!write.allowed || save.isPending} className="min-w-0 space-y-3">
          {saved.urgent.available ? (
            <UrgentCard
              saved={began.urgent}
              urgent={edit.urgent}
              onChange={(next) => change({ urgent: { ...edit.urgent, ...next } })}
              knowsHours={profile.data.hours.length > 0}
              tools={tools}
            />
          ) : null}
          <SentenceCard title="Callers who ask for a person">
            <SentenceRow
              icon={Users}
              place="green"
              plain
              end={
                <ToggleSwitch
                  checked={edit.enabled}
                  onChange={(enabled) => change({ enabled })}
                  describedBy={nobodyChosen ? why : undefined}
                  label={<span className="sr-only">Let callers reach your team</span>}
                />
              }
            >
              Callers who ask for a person reach your team{" "}
              <span>in opening hours</span>
              <RowInfo about="transfers">
                <ul className="list-disc space-y-1 pl-5">
                  <li>We ring one person after another, in this order. Whoever picks up gets the caller at once.</li>
                  <li>Away? Open their name and switch them off. They keep their place and their note.</li>
                  <li>To pass to another agent, add its number to your profile.</li>
                </ul>
                <p>
                  People come from your{" "}
                  <Link href={contactsHref} className="font-emphasis text-brand-strong hover:underline">
                    business profile
                  </Link>
                  .
                </p>
              </RowInfo>
              <span className="mt-0.5 block text-meta text-ink-muted">
                {!edit.enabled ? (
                  "Off: they are offered a call-back."
                ) : !dirty && onDuty ? (
                  <>Right now {onDuty} is tried first.</>
                ) : null}
              </span>
              {quietNote ? <span className="block text-meta text-ink-muted">{quietNote}</span> : null}
              <OpenUnder open={nobodyChosen}>
                <p id={why} role="status" className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
                  {tried.length === 0
                    ? "Nobody is chosen to take calls. Callers get a call-back."
                    : "Everyone chosen is away. Callers get a call-back."}
                </p>
              </OpenUnder>
              <OpenUnder open={needsHours && !!saved.remediation}>
                <p role="status" className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
                  {saved.remediation}
                </p>
              </OpenUnder>
            </SentenceRow>
            {contacts.length > 0 ? (
              <SentenceRow icon={ListOrdered} place="green">
                <span className={FLUSH}>
                  Tries{" "}
                  {tried.length === 0 && !write.allowed ? (
                    "nobody yet"
                  ) : (
                    <PeopleChips list="calls" between="then" about="for callers who ask" tools={tools} />
                  )}
                </span>
                <PeopleNotes list="calls" tools={tools} />
                <span className="block text-meta leading-normal text-ink-muted">Nobody free? The agent offers a call-back.</span>
              </SentenceRow>
            ) : null}
            <SentenceRow
              icon={MessageCircle}
              place="green"
              plain
              end={
                <ToggleSwitch
                  checked={edit.whatsapp}
                  onChange={(whatsapp) => change({ whatsapp })}
                  label={<span className="sr-only">Send the caller&apos;s details on WhatsApp</span>}
                />
              }
            >
              Send them the caller&apos;s details on WhatsApp
              <RowInfo about="the WhatsApp message">
                <p>Sent while the phones ring, to the people being rung: who is calling, their number and why.</p>
              </RowInfo>
              {edit.whatsapp && listed.length > 0 && unsaid.length === 0 ? (
                <span className="mt-0.5 block text-meta text-ink-muted">{saved.whatsapp_notice.text}</span>
              ) : null}
              {/* On from the start, but nobody is messaged before a save has said the business's sentence. */}
              <OpenUnder open={edit.whatsapp && unsaid.length > 0}>
                <div className="space-y-3 leading-normal">
                  <p className="text-body text-ink">
                    <span className="font-semibold">Not sent to {PEOPLE.format(unsaid)} yet.</span>
                    {session.impersonateOrg ? null : (
                      <>
                        {" "}
                        {dirty ? "Saving says this is true:" : "Is this true?"} {saved.whatsapp_notice.text}
                      </>
                    )}
                  </p>
                  {session.impersonateOrg || dirty ? null : (
                    <ActionButton variant="secondary-sm" status={saveFeedback.status} disabled={!write.allowed} onClick={send}>
                      Yes, they have agreed
                    </ActionButton>
                  )}
                </div>
              </OpenUnder>
            </SentenceRow>
          </SentenceCard>

          {contacts.length === 0 ? (
            <Panel>
              <EmptyState
                illustration={<EmptySketch kind="numbers" />}
                message="Nobody can take calls yet."
                hint="Add them to your business profile first."
                action={
                  <Link href={contactsHref} className={SECONDARY_BUTTON_SM}>
                    Add people
                  </Link>
                }
              />
            </Panel>
          ) : null}
        </fieldset>
        {(dirty || save.isPending) && (
          <Panel className="space-y-3">
            {isChangedElsewhere(save.error) && <LoadTheLatest onLoad={loadLatest} />}
            <SaveBar
              carded
              label="Save changes"
              status={saveFeedback.status}
              disabled={!write.allowed}
              title={write.reason ?? undefined}
              error={save.error}
              onCancel={() => {
                save.reset();
                setDraft(null);
                setOpen(null);
              }}
            />
          </Panel>
        )}
      </form>

      {saved.recent.length > 0 && <RecentHandovers recent={saved.recent} />}
    </RowCards>
  );
}
