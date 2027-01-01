"use client";

import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { NoticeBox, ProblemNotice, RestrictionNote } from "@/components/ui";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import type { SituationKey } from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { RecordLoading } from "../../ClientPageTop";
import { useSituationSwitch } from "../SituationSwitch";
import { FOR_WHOM, SITUATION_LOOK, fixOf, situationLine, situationName } from "../situationCopy";
import { useSituationCards } from "../useSituationCards";
import { FollowUpScreen } from "./FollowUpScreen";
import { NeedRow } from "../NeedRow";
import { SevenDays } from "./SideCards";
import { SimpleSteps } from "./SimpleSteps";

/** The situations that are Follow-ups, by the word in their address (`/follow-ups/deciding`). */
export const MADE_HERE: ReadonlySet<string> = new Set<SituationKey>(["new", "missed", "deciding"]);

const NOBODY = new Map<string, number>();

/** One situation: its Follow-up once there is one, and before that what it would do. Looking makes
 *  nothing; the first thing chosen or switched on does. */
export function SituationScreen({ name }: { name: SituationKey }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const write = useWriteAccess(session, "leads:dispatch", "change Follow-ups");
  const { read, cards, others, trialNotice } = useSituationCards();
  const card = cards?.find(({ situation }) => situation.key === name);
  const made = card?.situation.follow_up?.id;
  const title = situationName(name, own);

  useCopilotSurface(
    card && !made
      ? {
          route: `/c/${session.orgSlug}/follow-ups/${name}`,
          title,
          realm: "client",
          fields: [],
          facts: [
            { key: "state", label: "How it stands", value: "not made yet, and off" },
            { key: "does", label: "What it would do", value: situationLine(name, card.steps, own) },
            { key: "needs", label: "What it needs first", value: card.needs.join(", ") || "nothing" },
          ],
          apply: noFill,
        }
      : null,
  );

  if (me.data !== undefined && !me.data.permissions.includes("leads:read")) {
    return (
      <Panel>
        <RestrictionNote reason="Follow-ups are for those who may see the people you call. Ask your owner." />
      </Panel>
    );
  }
  if (made) return <FollowUpScreen followUpId={made} />;
  const back = { href: href(`/c/${session.orgSlug}/follow-ups`), label: "All Follow-ups" };
  if (!card) {
    if (!read.error) return <RecordLoading list="follow-ups" />;
    return (
      <PageStack>
        <PageTop back={back} title={title} />
        <Panel>
          <ProblemNotice what="This did not load." error={read.error} onRetry={() => void read.refetch()} />
        </Panel>
      </PageStack>
    );
  }
  const { icon: Icon, place } = SITUATION_LOOK[name];
  const fixes = card.needs.flatMap((need) => fixOf(need, card.situation, trialNotice !== null) ?? []);
  return (
    <PageStack>
      <PageTop
        back={back}
        title={title}
        mark={
          <span aria-hidden data-place={place} className="grid size-9.5 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
            <Icon className="size-5" />
          </span>
        }
        status={<StatusPill tone="neutral">Off</StatusPill>}
        summary={`${FOR_WHOM[name] ?? ""}.`}
      />
      <div className="space-y-4">
        <RestrictionNote reason={write.reason} />
        {trialNotice ? (
          <NoticeBox tone="warn" title="Free trial: test calls only">
            {trialNotice} Follow-ups start when you go live.
          </NoticeBox>
        ) : null}
        <SwitchRow card={card} allowed={write.allowed} others={others ?? []} />
        {fixes.map((fix) => (
          <NeedRow key={fix.label} fix={fix} />
        ))}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.35fr_1fr]">
          <section aria-label="What happens" data-place={place} className="rounded-[1.125rem] border border-line bg-surface p-4 sm:p-5">
            <h2 className="mb-3 text-heading text-ink">What happens</h2>
            <SimpleSteps situation={card.situation} followUp={null} canEdit={write.allowed} here={NOBODY} onHere={() => {}} />
          </section>
          <SevenDays calls={name !== "deciding"} />
        </div>
      </div>
    </PageStack>
  );
}

function SwitchRow({ card, allowed, others }: { card: NonNullable<ReturnType<typeof useSituationCards>["cards"]>[number]; allowed: boolean; others: NonNullable<ReturnType<typeof useSituationCards>["others"]> }) {
  const { toggle, said, dialog } = useSituationSwitch(card.situation, { allowed, waits: card.needs.length > 0, others });
  return (
    <div className="rounded-[1.125rem] border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <span aria-hidden className="text-body font-semibold text-ink">
          Off. Nobody is in it.
        </span>
        {toggle}
      </div>
      {said}
      {dialog}
    </div>
  );
}
