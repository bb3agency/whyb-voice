"use client";

import type { ReactNode } from "react";

import { FoldPanel, FoldPanels } from "@/components/console/foldPanel";
import { Panel } from "@/components/console/panel";
import { SettingRows } from "@/components/console/settingRow";
import { formatCountOf } from "@/components/ui";
import type { ConfigField, ConfigList, ConfigSection } from "@/lib/api/opsConfig";

import { ConfigRow } from "./ConfigRow";
import { displayValue } from "./configControl";
import { ConfigPanel } from "./configPanels";
import { fieldsIn, groupAnchor, groupFields, isUnset } from "./configSections";

type Access = { allowed: boolean; reason: string | null };

/**
 * One served section: the panels the server placed before its settings, the settings in
 * their subsections, then the panels after.
 *
 * Each subsection folds, saying how many settings it holds and how many have no value. A short
 * section opens whole; in a long one only the first group does, because fifty open rows is a
 * list nobody reads. Search opens nothing by hand: it shows the rows it found.
 *
 * Settings the current engine does not read are set apart in a closed fold whose
 * closed state says how many there are and which engine is in force (UX-DOCTRINE §3: the
 * fact stays readable, the click buys the controls). They stay editable — an operator
 * preparing an engine switch sets them before the switch.
 */
export function ConfigSectionBody({
  lead,
  section,
  config,
  access,
}: {
  /** The section's one line; the buttons that fold everything stand on it. */
  lead: ReactNode;
  section: ConfigSection;
  config: ConfigList;
  access: Access;
}) {
  const fields = fieldsIn(section, config);
  const { groups, unused } = groupFields(section, fields);
  const engine = config.fields.find((field) => field.key === "engine");

  const body = (
    <>
      {section.panels_before.map((id) => (
        <ConfigPanel key={id} id={id} access={access} config={config} />
      ))}
      {fields.length > 0 && (
        <div className="flex min-w-0 flex-col gap-3">
          {groups.map((group, index) => (
            <FoldPanel
              key={group.id}
              id={groupAnchor(section.id, group.id)}
              title={group.label}
              aside={counted(group.fields)}
              defaultOpen={index === 0 || fields.length <= SHORT_SECTION}
            >
              <SettingsList fields={group.fields} access={access} />
            </FoldPanel>
          ))}
          {unused.length > 0 && (
            <FoldPanel
              id={groupAnchor(section.id, "unused")}
              title="Not used by the current engine"
              defaultOpen={groups.length === 0}
              hint={
                <>
                  {unused.length === 1 ? "1 setting" : `${unused.length} settings`} only another
                  engine reads. The engine in force is {engine ? displayValue(engine, engine.value) : "unknown"}.
                </>
              }
            >
              <SettingsList fields={unused} access={access} label="Settings not used by the current engine" />
            </FoldPanel>
          )}
        </div>
      )}
      {fields.length === 0 && section.panels_before.length + section.panels_after.length === 0 && (
        // A statement from a read that ARRIVED.
        <Panel>
          <p className="py-4 text-center text-body text-ink-muted">
            This deployment has no settings in this section.
          </p>
        </Panel>
      )}
      {section.panels_after.map((id) => (
        <ConfigPanel key={id} id={id} access={access} config={config} />
      ))}
    </>
  );
  // "Collapse all" and "Expand all" only where there is more than one group to fold.
  if (groups.length + (unused.length > 0 ? 1 : 0) <= 1) {
    return (
      <>
        {lead}
        {body}
      </>
    );
  }
  return (
    // The lead pulls itself up under its heading (`-mt-3`); beside the button the whole row does,
    // or the line stands level with the button's top edge and away from its heading.
    <div className={lead ? "-mt-3 min-w-0 [&_[data-lead]]:mt-0" : "min-w-0"}>
      <FoldPanels header={lead}>
        <div className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem)">{body}</div>
      </FoldPanels>
    </div>
  );
}

/** With this many settings or fewer, a section's groups all open. */
const SHORT_SECTION = 12;

function counted(fields: readonly ConfigField[]): string {
  const unset = fields.filter(isUnset).length;
  const all = formatCountOf(fields.length, "setting");
  return unset === 0 ? all : `${all}, ${unset} not set`;
}

/** Rows of settings, a hairline between them. The panel around them is the frame. */
export function SettingsList({
  fields,
  access,
  label,
}: {
  fields: readonly ConfigField[];
  access: Access;
  label?: string;
}) {
  return (
    <div
      role={label ? "group" : undefined}
      aria-label={label}
      className="[&>div>:first-child]:pt-0 [&>div>:last-child]:pb-0"
    >
      <SettingRows>
        {fields.map((field) => (
          <ConfigRow key={field.key} field={field} access={access} />
        ))}
      </SettingRows>
    </div>
  );
}
