"use client";

import { useState } from "react";

import { SettingsLayout } from "@/components/console/settingsLayout";
import { LoadMore } from "@/components/interior/load-more";
import { Pagination } from "@/components/interior/pagination";
import { Tabs } from "@/components/interior/tabs";
import { lookup } from "@/lib/lookup";

import { KitDemo, KitGrid, KitSection } from "../kitLayout";

const TABS = [
  { value: "calls", label: "Calls" },
  { value: "leads", label: "Leads" },
  { value: "billing", label: "Billing", disabled: true },
];

const PANEL_TEXT: Record<string, string> = {
  calls: "Every call this week.",
  leads: "Everyone who left a number.",
  hours: "Mon to Sat, 9 am to 7 pm.",
  number: "One number rings this agent.",
  voice: "Speaks Telugu and English.",
};

const PAGE = 3;
const TOTAL = 8;

function MoreRows() {
  const [shown, setShown] = useState(PAGE);
  const load = () =>
    new Promise<void>((resolve) =>
      window.setTimeout(() => {
        setShown((was) => Math.min(TOTAL, was + PAGE));
        resolve();
      }, 700),
    );
  return (
    <>
      <ul className="divide-y divide-line">
        {Array.from({ length: shown }, (_, i) => (
          <li key={i} className="py-2 text-body text-ink">
            Lead {i + 1}
          </li>
        ))}
      </ul>
      <LoadMore auto={false} hasMore={shown < TOTAL} onLoad={load} labels={{ idle: "Show more leads" }} className="mt-3" />
    </>
  );
}

export function MovingSection() {
  const [page, setPage] = useState(4);
  return (
    <KitSection
      id="moving"
      title="Moving around"
      lead="Tabs switch views of one thing. A settings page has a menu of sections in its address. A long list loads more, or has pages where the reader needs to come back to one."
    >
      <KitGrid>
        <KitDemo label="Tabs · underline, one closed">
          <Tabs
            label="Sample views"
            items={TABS}
            defaultValue="calls"
            panelClassName="pt-3"
            renderPanel={(value) => <p className="text-body text-ink">{lookup(PANEL_TEXT, value)}</p>}
          />
        </KitDemo>
        <KitDemo label="Pagination · twelve pages">
          <Pagination label="Sample pages" count={12} page={page} onPageChange={setPage} />
        </KitDemo>
        <KitDemo label="LoadMore · button, loading, end">
          <MoreRows />
        </KitDemo>
        <KitDemo label="SettingsLayout · menu as a row" note="The open section is in the address, so a link opens it.">
          <SettingsLayout
            label="Sample settings"
            param="sample"
            menu="row"
            sections={[
              { id: "hours", label: "Hours" },
              { id: "number", label: "Number", badge: "1" },
              { id: "voice", label: "Voice" },
            ]}
            renderSection={(id) => <p className="text-body text-ink">{lookup(PANEL_TEXT, id)}</p>}
          />
        </KitDemo>
      </KitGrid>
    </KitSection>
  );
}
