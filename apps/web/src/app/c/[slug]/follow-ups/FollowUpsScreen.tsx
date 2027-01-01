"use client";

import { useRef } from "react";

import { PartHead } from "../knowledge/cards";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { NoticeBox, ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useFollowUpPeople, type FollowUpCounts, type PeopleLens } from "@/lib/api/followUpPeople";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { useKeptState } from "@/lib/keptState";
import { lookup } from "@/lib/lookup";
import { useNow } from "@/lib/useNow";

import { FirstDay } from "./FirstDay";
import { PeopleBand } from "./PeopleBand";
import { PeoplePart } from "./PeopleList";
import { OtherFollowUps, SituationCards, StopLine } from "./Situations";
import { NewFollowUpButton, Starters } from "./Starters";
import { STATUS_WORDS } from "./followUpCopy";
import { situationName } from "./situationCopy";
import { useSituationCards } from "./useSituationCards";

const EVERYBODY: PeopleLens = { view: "next" };

const nobodyYet = (counts: FollowUpCounts) =>
  counts.needs_you + counts.today + counts.later + counts.waiting + counts.finished === 0;

/**
 * FOLLOW-UPS (D-940, people first D-1418).
 *
 * PRIMARY JOB: see who needs you and who is next, and have the rest run by itself.
 *
 * - People stand first, then the situations that run by themselves, then every other Follow-up and the
 *   ready-made ones. Each part has its own read, so one that fails says so in its place.
 * - Every count opens the list it is the length of.
 * - "Tell Pip what you want" opens Pip with the request written; there is no builder here (founder
 *   decision 3). A ready-made one makes a draft, so nothing calls anybody until the owner publishes.
 */
export function FollowUpsScreen() {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const now = useNow();
  const write = useWriteAccess(session, "leads:dispatch", "change Follow-ups");
  const owner = useWriteAccess(session, "org:manage", `change what goes out about ${own.bookings}`);
  const refused = me.data !== undefined && !me.data.permissions.includes("leads:read");
  const people = useFollowUpPeople(session, EVERYBODY, !refused);
  const { read, cards, others, list, trialNotice } = useSituationCards();
  const [lens, setLens] = useKeptState<PeopleLens>(`follow-ups:${session.orgSlug}`, EVERYBODY);
  const listTop = useRef<HTMLDivElement>(null);
  const first = people.data?.pages[0];
  const rows = list.data?.items;

  useCopilotSurface({
    route: "/c/{slug}/follow-ups",
    title: "Follow-ups",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: rows ? "the Follow-ups below have loaded" : list.error ? "the list failed to load" : "still loading",
      },
      ...(rows
        ? [
            {
              key: "follow_ups",
              label: "Follow-ups",
              value: rows.map((row) => `${row.name} (${lookup(STATUS_WORDS, row.status) ?? row.status})`).join("; ") || "none",
            },
          ]
        : []),
      ...(cards
        ? [
            {
              key: "runs_by_itself",
              label: "What runs by itself",
              value: cards
                .map(({ situation, needs }) => `${situationName(situation.key, own)}: ${situation.on ? "on" : situation.state}${needs.length ? ` (needs ${needs.join(", ")})` : ""}`)
                .join("; "),
            },
          ]
        : []),
      ...(first
        ? [
            {
              key: "people",
              label: "How many people",
              value: `${first.counts.needs_you} need the owner, ${first.counts.today} today, ${first.counts.later} later, ${first.counts.waiting} waited for, ${first.counts.finished} finished in 30 days`,
            },
          ]
        : []),
      { key: "can_change", label: "Can this person change them?", value: write.allowed ? "yes" : "no" },
    ],
    // Nothing to fill: Pip changes a Follow-up through its own tools, not this screen.
    apply: () => {},
  });

  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason="Follow-ups are for those who may see the people you call. Ask your owner." />
      </Panel>
    );
  }

  const show = (next: PeopleLens) => {
    setLens(next);
    // The list is further down, and on a phone out of sight; the keyboard goes there too.
    requestAnimationFrame(() => {
      const heading = listTop.current?.querySelector<HTMLElement>("#who-is-next");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    });
  };

  const empty = first !== undefined && nobodyYet(first.counts);
  const anyOn = (cards?.some((card) => card.situation.can_switch && card.situation.on) ?? false) || (others?.some((other) => other.status === "live") ?? false);

  return (
    <PageStack>
      <div className="@container">
        <div className="mb-4 space-y-3 empty:hidden">
          <RestrictionNote reason={write.reason} />
          {trialNotice ? (
            <NoticeBox tone="warn" title="Free trial: test calls only">
              {trialNotice} Follow-ups start when you go live.
            </NoticeBox>
          ) : null}
          {people.data ? <ReadAgainFailed what="Who is next did not load again." read={people} /> : null}
        </div>

        {empty ? (
          <FirstDay cards={cards ?? []} canChange={write.allowed} canChangeBookings={owner.allowed} onTrial={trialNotice !== null} />
        ) : (
          <>
            <PeopleBand read={{ data: first, error: people.error, retry: () => void people.refetch() }} now={now} onShow={show} />
            {first ? (
              <div ref={listTop}>
                <PeoplePart lens={lens} onLens={setLens} canChange={write.allowed} now={now} />
              </div>
            ) : null}
          </>
        )}

        <PartHead id="runs-by-itself" title={anyOn ? "What runs by itself" : "What can run by itself"} end={write.allowed && !empty ? <NewFollowUpButton /> : undefined}>
          {anyOn ? "Turn on what fits your business." : "Each says what it does before you turn it on."}
        </PartHead>
        {cards && others ? (
          <>
            <ReadAgainFailed what="What runs by itself did not load again." read={read} />
            <SituationCards
              cards={cards}
              others={others}
              canChange={write.allowed}
              canChangeBookings={owner.allowed}
              onTrial={trialNotice !== null}
              onShow={show}
            />
            <StopLine />
            <OtherFollowUps others={others} list={rows} />
          </>
        ) : read.error ? (
          <ProblemNotice what="What runs by itself did not load." error={read.error} onRetry={() => void read.refetch()} />
        ) : (
          <Skeleton rows={6} label="Loading what runs by itself" />
        )}

        {write.allowed && rows ? (
          <div className="mt-6">
            <Starters session={session} href={href} taken={new Set(rows.flatMap((row) => (row.starter ? [row.starter] : [])))} />
          </div>
        ) : null}
      </div>
    </PageStack>
  );
}
