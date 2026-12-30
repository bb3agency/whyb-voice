"use client";

/**
 * TRANSFER TO A PERSON (D-533, D-1380): urgent callers, to everybody ticked for them at once, and
 * callers who ask for a person, to one after another. The agent page's row of that name opens it.
 *
 * **WHETHER A CALL CAN BE PUT THROUGH AT ALL IS THE ENGINE'S ANSWER, NOT THIS PAGE'S (D-592).**
 * `GET …/handoff` returns it as `unavailable_reason` with its `remediation`. Render the server's
 * sentence.
 *
 * The people come from the business profile (D-695), where their names and mobiles are kept once for
 * every agent. Everything here saves at once: "move Priya above Ravi and mark Ravi away" is one
 * intention, and four requests over rows can half-apply into two people at the same position.
 */

import { PhoneForwarded } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { PlaceTile } from "@/components/console/placeMark";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { isDeleted } from "@/lib/agentState";
import { useAgent, useHandoff, useSetHandoff, type Agent, type HandoffOut } from "@/lib/api/agents";
import { setupHref, useBusinessProfile } from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { CopilotSurfaceScope } from "@/lib/copilot/registry";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ROW_ABOUT } from "../sections/aboutRows";
import { AGENT_TABS } from "../sections/agentSections";
import { DangerCard, HELP_MIN } from "./DangerCard";
import { AskKind, UrgentKind } from "./KindCards";
import { RecentTransfers } from "./RecentTransfers";
import { TeamList } from "./TeamList";
import { UrgentSigns } from "./UrgentSigns";
import { WhatsAppCard } from "./WhatsAppCard";
import { Warning } from "./parts";
import { isChanged, notAgreed, ontoLatest, toEdit, toSave, type TransferEdit } from "./transferDraft";

/** With this many lines the urgent list stands about as tall as the card beside it. */
const EVEN_SIGNS = 4;

export function TransferPage({ slug, agentId }: { slug: string; agentId: string }) {
  const { session, href } = useClientRealm();
  const agent = useAgent(session, agentId);
  const back = { href: href(`/c/${slug}/agents/${agentId}`), label: agent.data?.name ?? "The agent" };
  return (
    <CopilotSurfaceScope
      route="/c/{slug}/agents/{id}"
      title={`Agent: ${ROW_ABOUT.handover.title}${agent.data ? ` (${agent.data.name})` : ""}`}
      realm="client"
      facts={[
        { key: "agent_id", label: "Agent id", value: agentId },
        { key: "what_is_here", label: "What this page holds", value: ROW_ABOUT.handover.holds },
      ]}
    >
      <PageTop title={AGENT_TABS.handover} mark={<PlaceTile place="garden" icon={PhoneForwarded} />} back={back} />
      <PageStack rows className="@container">
        {agent.error && !agent.data ? (
          <Panel>
            <ProblemNotice what="This agent did not load." error={agent.error} onRetry={() => void agent.refetch()} />
          </Panel>
        ) : !agent.data ? (
          <Panel>
            <Skeleton rows={6} />
          </Panel>
        ) : isDeleted(agent.data) ? (
          <Panel>
            <p className="text-body text-ink-muted">This agent is deleted. Bring it back to change who it rings.</p>
            <Link href={back.href} className={`mt-3 ${SECONDARY_BUTTON}`}>
              Open the agent
            </Link>
          </Panel>
        ) : (
          <Transfer agent={agent.data} slug={slug} />
        )}
      </PageStack>
    </CopilotSurfaceScope>
  );
}

function Transfer({ agent, slug }: { agent: Agent; slug: string }) {
  const { session, href } = useClientRealm();
  const handoff = useHandoff(session, agent.id);
  const profile = useBusinessProfile(session);
  const save = useSetHandoff(session, agent.id);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: "Changes saved" });
  // `PUT /v1/agents/{id}/handoff` is `org:manage`; staff read this page on `agents:read`.
  const write = useWriteAccess(session, "org:manage", "change who calls are put through to");

  // What is being changed, and the answer it was opened on: a save names that answer's digest, so a
  // list changed elsewhere since is refused rather than written over. Null follows the server, whose
  // answer is read again every time the page is come back to.
  const [draft, setDraft] = useState<{ began: HandoffOut; edit: TransferEdit } | null>(null);

  const saved = handoff.data;
  const asSaved = useMemo(() => (saved ? toEdit(saved) : null), [saved]);
  const dirty = draft !== null && isChanged(draft.edit, draft.began);
  useUnsavedGuard(dirty);
  const page = useRef<HTMLFormElement>(null);

  // The AI's list arrives while something else is being changed: it joins the change, or the save
  // would be refused as somebody else's.
  useEffect(() => {
    if (!saved || !draft?.began.urgent.writing || saved.urgent.writing) return;
    setDraft({ began: saved, edit: ontoLatest(toEdit(draft.began), draft.edit, toEdit(saved)) });
  }, [saved, draft]);

  // Read again each time the page is come back to: one that fails then must not take the list, and what is being
  // changed in it, off the screen.
  const unread = !handoff.data && handoff.error ? handoff : !profile.data && profile.error ? profile : null;
  if (unread) {
    return (
      <Panel>
        <ProblemNotice what="Who takes its calls did not load." error={unread.error} onRetry={() => void unread.refetch()} />
      </Panel>
    );
  }
  if (!saved || !asSaved || !profile.data) {
    return (
      <Panel>
        <Skeleton rows={6} />
      </Panel>
    );
  }

  const began = draft?.began ?? saved;
  const edit = draft?.edit ?? asSaved;
  const change = (next: Partial<TransferEdit>) => setDraft({ began, edit: { ...edit, ...next } });
  const changeUrgent = (next: Partial<TransferEdit["urgent"]>) => change({ urgent: { ...edit.urgent, ...next } });
  const contacts = profile.data.contacts;
  const unsaid = notAgreed(edit.people, began).map((person) => contacts.find((one) => one.id === person.contact_id)?.label ?? "someone since removed");
  const urgentToo = saved.urgent.available;
  const nobody = edit.people.length === 0;
  const held = !write.allowed || save.isPending;

  const loadLatest = async () => {
    const latest = (await handoff.refetch({ throwOnError: true })).data;
    if (!latest) return;
    setDraft({ began: latest, edit: ontoLatest(toEdit(began), edit, toEdit(latest)) });
    save.reset();
  };

  // Nothing to set where no call can be put through: it would save and change nothing. What is saved
  // is kept, and is back with the first line that can.
  if (saved.unavailable_reason === "platform_cannot_transfer" && saved.recent.length === 0) {
    return (
      <Panel>
        <p className="text-body text-ink-muted">{saved.remediation}</p>
      </Panel>
    );
  }

  return (
    <form
      ref={page}
      className="flex min-w-0 flex-col gap-(--panel-gap)"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!dirty) return;
        if (urgentToo && edit.urgent.help.length > 0 && edit.urgent.help.length < HELP_MIN) {
          page.current?.querySelector<HTMLInputElement>("[data-help-number]")?.focus();
          return;
        }
        save.mutate(toSave(edit, began), { onSuccess: () => setDraft(null) });
      }}
    >
      <ReadAgainFailed what="Who takes its calls did not load again." read={handoff.error ? handoff : profile} />
      {saved.urgent.suggested && !nobody && !edit.urgent.enabled && !edit.people.some((person) => person.urgent) ? (
        <Panel className="py-3!">
          <Warning>
            <span className="font-semibold">Your callers may have emergencies.</span> Tick who we ring for urgent calls.
          </Warning>
        </Panel>
      ) : null}
      {/* Held while it saves: a change made then would be read over by the saved list. */}
      <fieldset disabled={held} className="flex min-w-0 flex-col gap-(--panel-gap)">
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-3 @2xl:gap-4 ${urgentToo ? "@2xl:grid-cols-2" : ""}`}>
          {urgentToo ? (
            <UrgentKind
              urgent={edit.urgent}
              people={edit.people}
              hoursKnown={saved.opening_today !== null}
              canChange={!held}
              onChange={changeUrgent}
            />
          ) : null}
          {/* On a phone the first thing to do is to add somebody; this kind waits until there is one. */}
          <div className={`*:h-full ${urgentToo && nobody && !edit.enabled ? "hidden @2xl:block" : ""}`}>
            <AskKind
              saved={saved}
              on={edit.enabled}
              people={edit.people}
              dirty={dirty}
              hoursHref={setupHref((path) => href(`/c/${slug}${path}`), "hours")}
              onSwitch={(enabled) => change({ enabled })}
            />
          </div>
        </div>
        <TeamList
          people={edit.people}
          contacts={contacts}
          on={{ urgent: edit.urgent.enabled, calls: edit.enabled }}
          urgentToo={urgentToo}
          suggested={saved.urgent.suggested}
          canChange={!held}
          // The box was ticked for the people listed then: somebody new is asked about.
          onChange={(people) => change({ people, agreed: edit.agreed && people.length > edit.people.length ? null : edit.agreed })}
        />
        {urgentToo ? (
          <div
            // As tall as each other, until the list is so long that the other would be mostly empty.
            className={`grid grid-cols-[minmax(0,1fr)] gap-(--panel-gap) @2xl:grid-cols-2 @2xl:gap-4 ${edit.urgent.signs.length > EVEN_SIGNS ? "items-start" : ""}`}
          >
            <UrgentSigns urgent={edit.urgent} writing={began.urgent.writing} canChange={!held} onChange={changeUrgent} />
            {nobody ? null : <DangerCard help={edit.urgent.help} usual={began.urgent.default_help_number} onChange={(help) => changeUrgent({ help })} />}
          </div>
        ) : null}
        {nobody ? null : (
          <WhatsAppCard
            saved={saved}
            on={edit.whatsapp}
            anybody={edit.people.length > 0}
            unsaid={unsaid}
            agreed={edit.agreed}
            operator={session.impersonateOrg !== undefined && session.impersonateOrg !== null}
            onSwitch={(whatsapp) => change({ whatsapp })}
            onAgree={(agreed) => change({ agreed })}
          />
        )}
      </fieldset>
      {saved.recent.length > 0 ? <RecentTransfers recent={saved.recent} slug={slug} agentId={agent.id} /> : null}
      {dirty || save.isPending ? (
        <div className="settings-enter sticky -bottom-4 z-sticky -mx-4 -mb-16 space-y-3 border-t border-line bg-surface px-4 py-3 sm:mx-0 sm:rounded-t-card sm:border-x lg:-bottom-8 lg:-mb-20">
          {isChangedElsewhere(save.error) ? <LoadTheLatest onLoad={loadLatest} /> : null}
          {save.error ? <ProblemNotice error={save.error} /> : null}
          <div className="flex gap-2.5 sm:justify-end">
            <ActionButton
              variant="secondary"
              className="flex-1 sm:flex-none"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                setDraft(null);
              }}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              className="flex-1 sm:flex-none"
              status={feedback.status}
              retryable={retryCanCure(save.error)}
              pendingLabel="Saving…"
              successLabel="Saved"
              disabled={!write.allowed}
              title={write.reason ?? undefined}
            >
              Save changes
            </ActionButton>
          </div>
        </div>
      ) : null}
    </form>
  );
}
