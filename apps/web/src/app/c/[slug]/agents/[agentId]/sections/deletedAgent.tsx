"use client";

import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { Disclosure } from "@/components/ui";
import { DIRECTION_COPY } from "@/lib/agentState";
import type { Agent } from "@/lib/api/agents";
import { agentLlmView } from "@/lib/api/llmModels";
import { languageLabel } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";

import { PURPOSES } from "../../PurposeChoice";

/**
 * The body of a deleted agent's page: what it was, as facts, behind one fold, because the
 * header already carries its name and "Bring it back". Its own module so a live agent's page
 * never downloads it.
 */
export function DeletedAgentBody({ agent }: { agent: Agent }) {
  const purpose = PURPOSES.find((one) => one.value === agent.purpose)?.label;
  return (
    <Disclosure
      title="What it was"
      subtitle="Bring it back to change any of this."
      headingLevel={3}
    >
      <SettingRows>
        <SettingRow label="What it did" value={lookup(DIRECTION_COPY, agent.direction)?.label ?? agent.direction} />
        {purpose && <SettingRow label="What it was for" value={purpose} />}
        <SettingRow label="Languages" value={agent.reply_languages.map(languageLabel).join(", ")} />
        <SettingRow label="How well it thought" value={agentLlmView(agent).label} />
      </SettingRows>
    </Disclosure>
  );
}
