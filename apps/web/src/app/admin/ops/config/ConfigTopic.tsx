"use client";

import { FoldPanel } from "@/components/console/foldPanel";
import { SettingRows } from "@/components/console/settingRow";
import { formatCountOf } from "@/components/ui";
import type { ConfigField, ConfigList, ConfigTopic } from "@/lib/api/opsConfig";

import { ConfigRow } from "./ConfigRow";
import { displayValue } from "./configControl";
import { ConfigPanel, type PanelAccess } from "./configPanels";
import { fieldsIn, groupFields } from "./configTopics";

type Access = { allowed: boolean; reason: string | null };

/**
 * What one topic opens on: its panels, its settings under their headings, then the fine tuning,
 * folded because nobody touches it in a normal month.
 *
 * A setting the call service in use does not read stays in its place, drawn quieter and naming the
 * service it is for: an operator preparing a switch sets it before the switch. The line on top says
 * how many there are, so a value that changes nothing today is never taken for one that does.
 */
export function ConfigTopicBody({
  topic,
  config,
  access,
}: {
  topic: ConfigTopic;
  config: ConfigList | undefined;
  access: PanelAccess;
}) {
  const fields = config ? fieldsIn(topic, config) : [];
  const { groups, fine } = groupFields(fields);
  const idle = fields.filter((field) => !field.used_by_current_engine).length;
  const alone = topic.panels.length === 1 && fields.length === 0;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {topic.panels.map((id) => (
        <ConfigPanel key={id} id={id} access={access} config={config} named={alone} />
      ))}
      {idle > 0 && config && <NotRead idle={idle} all={fields.length} config={config} />}
      {groups.map((group) => (
        <section key={group.heading ?? ""} className="min-w-0">
          {group.heading && <h3 className="mb-1.5 text-body font-semibold text-brand">{group.heading}</h3>}
          <SettingsList fields={group.fields} access={access.settings} label={group.heading ?? topic.label} ruled={group.heading !== null} />
        </section>
      ))}
      {fine.length > 0 && (
        <FoldPanel
          id={`config-fine-${topic.id}`}
          title="Fine tuning"
          aside={formatCountOf(fine.length, "setting")}
          headingLevel={3}
          defaultOpen={groups.length === 0 && topic.panels.length === 0}
        >
          <SettingsList fields={fine} access={access.settings} label="Fine tuning" ruled />
        </FoldPanel>
      )}
      {fields.length + topic.panels.length === 0 && (
        <p className="text-body text-ink-muted">There are no settings here.</p>
      )}
    </div>
  );
}

function NotRead({ idle, all, config }: { idle: number; all: number; config: ConfigList }) {
  const engine = config.fields.find((field) => field.key === "engine");
  const now = engine ? displayValue(engine, engine.value) : "another service";
  return (
    <p className="text-body text-ink-muted">
      {idle === all
        ? "These settings do nothing now."
        : `${formatCountOf(idle, "setting")} here ${idle === 1 ? "does" : "do"} nothing now.`}{" "}
      Call service in use: {now}.
    </p>
  );
}

/** Rows of settings, a hairline between them. The panel around them is the frame. */
export function SettingsList({
  fields,
  access,
  label,
  ruled = false,
}: {
  fields: readonly ConfigField[];
  access: Access;
  label: string;
  /** A hairline over the first row too, where a heading stands above it. */
  ruled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={`[&>div>:last-child]:pb-0 ${ruled ? "border-t border-line" : "[&>div>:first-child]:pt-0"}`}>
      <SettingRows>
        {fields.map((field) => (
          <ConfigRow key={field.key} field={field} access={access} />
        ))}
      </SettingRows>
    </div>
  );
}
