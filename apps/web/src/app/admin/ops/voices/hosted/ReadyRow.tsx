"use client";

import { CircleCheck } from "lucide-react";

import { FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import type { FeedbackStatus } from "@/components/arc/feedback";
import { PanelSections } from "@/components/console/panel";
import { RowBody, RowValue } from "@/components/console/rowValue";
import { formatCountOf } from "@/components/ui";
import {
  useClearCompany,
  useMaynaHearing,
  useStudioVoices,
  type ClearCompany,
  type HostedVoices,
} from "@/lib/api/opsHostedVoices";

import { ClearCompanyCard } from "./ClearCompanyCard";
import { MaynaHearingCard } from "./MaynaHearingCard";
import { StudioVoicesCard } from "./StudioVoicesCard";

/** One company's voices (or, for Mayna, its hearing) as the row counts them. */
type Standing = { name: string; state: "on" | "testing" | "off" | "reading" | "failed"; wrong?: string };

/** "Gnani, Koyal and Mayna". */
const joinWords = (words: readonly string[]) =>
  [words.slice(0, -1).join(", "), words.at(-1)].filter(Boolean).join(" and ");

type Read<T> = { data: T | undefined; error: unknown };

function standing<T extends { enabled: boolean; ready: boolean; test_accounts: readonly unknown[] }>(
  name: string,
  read: Read<T>,
  wrong: (data: T) => string | undefined,
): Standing {
  if (!read.data) return { name, state: read.error == null ? "reading" : "failed" };
  const { enabled, ready, test_accounts: testing } = read.data;
  return {
    name,
    state: enabled ? "on" : testing.length > 0 ? "testing" : "off",
    wrong: wrong(read.data) ?? (enabled && !ready ? `${name} is not complete` : undefined),
  };
}

const otherVoice = (data: ClearCompany) =>
  data.agents_to_change.length > 0
    ? `${formatCountOf(data.agents_to_change.length, "agent")} ${data.agents_to_change.length === 1 ? "needs" : "need"} another voice`
    : undefined;

/** "Studio, Sarvam", then what is only tested, then what is off. */
function standingLine(all: readonly Standing[]): string {
  const named = (state: Standing["state"]) => all.filter((each) => each.state === state).map((each) => each.name);
  const on = named("on");
  const testing = named("testing");
  const off = named("off");
  return [
    on.length > 0 ? on.join(", ") : null,
    testing.length > 0 ? `Testing ${joinWords(testing)}` : null,
    off.length > 0 ? `${joinWords(off)} off` : null,
  ]
    .filter(Boolean)
    .join(". ");
}

/**
 * What each company's voices still need before clients can have them, and the switch of each, behind
 * one row that says who is on. The parts read under the same keys, so the row costs no request.
 */
export function ReadyRow({
  added,
  onAdd,
  onRefresh,
  refreshing,
}: {
  added: HostedVoices;
  onAdd: () => void;
  onRefresh: () => void;
  refreshing: FeedbackStatus;
}) {
  const studio = useStudioVoices(true);
  const gnani = useClearCompany("gnani");
  const koyal = useClearCompany("koyal");
  const mayna = useMaynaHearing();
  const all: Standing[] = [
    studio.data
      ? { name: "Studio", state: studio.data.ready ? "on" : "off", wrong: studio.data.ready ? undefined : "Studio is not ready" }
      : { name: "Studio", state: studio.error == null ? "reading" : "failed" },
    // Sarvam has no set-up of its own here: its voices are on when clients can choose one.
    ...(added.voices.some((voice) => voice.company === "Sarvam" && voice.offered)
      ? [{ name: "Sarvam", state: "on" } as const]
      : []),
    standing("Gnani", gnani, otherVoice),
    standing("Koyal", koyal, otherVoice),
    standing("Mayna", mayna, (data) =>
      data.resting && (data.enabled || data.test_accounts.length > 0) ? "Mayna is failing" : undefined,
    ),
  ];
  const failed = all.filter((each) => each.state === "failed").map((each) => each.name);
  const wrong = all.flatMap((each) => each.wrong ?? []);
  const reading = all.some((each) => each.state === "reading");
  const chip = failed.length > 0 ? `${joinWords(failed)} did not load` : wrong.length > 1 ? `${wrong.length} to look at` : wrong[0];
  return (
    <FoldSection
      id="ready"
      title="Ready to use"
      tone="settings"
      icon={CircleCheck}
      value={reading ? null : <RowValue chip={chip} tone={failed.length > 0 ? "stop" : "warn"}>{standingLine(all)}</RowValue>}
      done={!reading && chip === undefined}
      // While a step of Studio's is left it is the first thing on the page.
      defaultOpen={added.studio_ready ? undefined : true}
    >
      <RowBody>
        <PanelSections>
          <StudioVoicesCard onRefresh={onRefresh} refreshing={refreshing} />
          <ClearCompanyCard company="gnani" onAdd={onAdd} />
          <ClearCompanyCard company="koyal" onAdd={onAdd} />
          <MaynaHearingCard />
        </PanelSections>
      </RowBody>
    </FoldSection>
  );
}
