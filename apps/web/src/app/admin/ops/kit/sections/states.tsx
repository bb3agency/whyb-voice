"use client";

import { useState } from "react";

import { RouteLoading } from "@/components/console/routeLoading";
import { StatusPill } from "@/components/console/statusPill";
import { ProgressBar } from "@/components/interior/progress-bar";
import { Disclosure, NoticeBox, Skeleton, type NoticeTone } from "@/components/ui";

import { KitDemo, KitGrid, KitSection } from "../kitLayout";

const TONES: { tone: NoticeTone; word: string; title: string; detail: string }[] = [
  { tone: "ok", word: "Live", title: "Your agent is live", detail: "It answers on both numbers." },
  { tone: "info", word: "New", title: "A new voice is ready", detail: "Play it before you choose it." },
  { tone: "warn", word: "Low", title: "Credit is running low", detail: "About 40 minutes are left." },
  { tone: "stop", word: "Stopped", title: "Calls have stopped", detail: "Add credit to start them again." },
  { tone: "neutral", word: "Draft", title: "Not published yet", detail: "Callers still hear the last version." },
];

export function StatesSection() {
  const [part, setPart] = useState(40);
  return (
    <KitSection
      id="states"
      title="States and waiting"
      lead="One word of state is a pill. A sentence somebody must read is a notice. A wait has the shape of what is coming."
    >
      <KitGrid>
        <KitDemo label="StatusPill · every tone">
          <div className="flex flex-wrap gap-2">
            {TONES.map(({ tone, word }) => (
              <StatusPill key={tone} tone={tone}>
                {word}
              </StatusPill>
            ))}
          </div>
        </KitDemo>
        <KitDemo label="ProgressBar · part done, unknown">
          <div className="space-y-4">
            <ProgressBar label="Reading your file" value={part} />
            <ProgressBar label="Starting" value={null} />
            <input
              type="range"
              aria-label="How much is done"
              value={part}
              onChange={(event) => setPart(Number(event.target.value))}
              className="w-full accent-(--brand-strong) touch:h-11"
            />
          </div>
        </KitDemo>
        <KitDemo label="NoticeBox · every tone" wide>
          <div className="space-y-4">
            {TONES.map(({ tone, title, detail }) => (
              <NoticeBox key={tone} tone={tone} title={title}>
                {detail}
              </NoticeBox>
            ))}
          </div>
        </KitDemo>
        <KitDemo label="Disclosure · row, with a state">
          <Disclosure variant="row" headingLevel={3} title="Leads that arrive after hours" status="Call when you open">
            <p className="text-body text-ink">They wait for your opening time.</p>
          </Disclosure>
        </KitDemo>
        <KitDemo label="Skeleton · three rows">
          <Skeleton />
        </KitDemo>
        <KitDemo label="RouteLoading · a list on its way" wide>
          <RouteLoading shape="list" label="Opening the sample" />
        </KitDemo>
      </KitGrid>
    </KitSection>
  );
}
