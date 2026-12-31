"use client";

import { useState, type ReactNode } from "react";

import { lastCallWords } from "@/app/admin/lastCall";
import { inForce } from "@/app/admin/ops/SecretsPanel";
import { isForbidden } from "@/app/admin/withheld";
import { Drawer } from "@/components/console/drawer";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION } from "@/components/console/section";
import { ToggleSwitch, formatCount, formatCountOf } from "@/components/ui";
import type { ConfigField, ConfigList, ConfigTopic, ConfigWrite } from "@/lib/api/opsConfig";
import { liveApplyLine, usePlatformLiveApply } from "@/lib/api/opsLiveApply";
import { useSecrets } from "@/lib/api/opsSecrets";
import { lookup } from "@/lib/lookup";

import { ConfigForm } from "./ConfigForm";
import { WriteReceipt, useSettling } from "./ConfigRow";
import { etagOf } from "./configField";
import type { PanelAccess } from "./configPanels";
import { KEYS_PANEL, fieldsIn, isUnset, lacking, topicAnchor } from "./configTopics";
import { useDisplayValue } from "./useDisplayValue";

/**
 * ONE TOPIC AS ONE ROW: its name and what it is about, how many settings it holds and how many of
 * them are missing, and Open. A topic that really is one switch has it on the row.
 */
export function TopicRow({
  topic,
  config,
  access,
  onOpen,
}: {
  topic: ConfigTopic;
  config: ConfigList | undefined;
  access: PanelAccess;
  onOpen: () => void;
}) {
  const fields = config ? fieldsIn(topic, config) : [];
  const at = (key: string | null | undefined) => fields.find((field) => field.key === key);
  const flag = at(topic.switch);
  const shown = at(topic.shows);
  const warned = topic.warning && at(topic.warning.key)?.value === topic.warning.when ? topic.warning.says : null;
  const open = (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${topic.label}`}
      // The whole row opens it; its switch stands above that.
      className={`${TEXT_ACTION} mr-0! pr-0! after:absolute after:inset-0`}
    >
      Open
    </button>
  );
  return (
    <li
      id={topicAnchor(topic.id)}
      className="@container relative scroll-mt-4 px-(--panel-x) py-3 transition-colors duration-(--duration-fast) hover:bg-ink/[0.02]"
    >
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 ${flag ? "@md:grid-cols-[minmax(0,1fr)_auto_auto_auto]" : "@md:grid-cols-[minmax(0,1fr)_auto_auto]"}`}>
        <div className="min-w-0">
          <h3 className="text-body font-semibold text-ink">{topic.label}</h3>
          <p className="text-meta text-ink-muted">
            {topic.line}
            {shown && !isUnset(shown) ? <NowInUse field={shown} /> : null}
          </p>
        </div>
        <p className="col-start-1 row-start-2 min-w-0 text-meta text-ink-muted tabular-nums @md:col-start-2 @md:row-start-1 @md:text-right">
          <Facts topic={topic} fields={fields} config={config} access={access} />
          {warned && <span className="block font-semibold text-danger">{warned}</span>}
        </p>
        {flag ? (
          <TopicSwitch key={flag.key} field={flag} access={access.settings} open={open} />
        ) : (
          <div className="col-start-2 row-span-2 row-start-1 @md:col-start-3 @md:row-span-1">{open}</div>
        )}
      </div>
    </li>
  );
}

/** The one value a topic turns on, such as the company our emails go through. */
function NowInUse({ field }: { field: ConfigField }) {
  const shown = useDisplayValue(field);
  return <>. Now: {shown(field.value)}</>;
}

type FactsProps = { topic: ConfigTopic; fields: ConfigField[]; config: ConfigList | undefined; access: PanelAccess };

/** What a panel says on its topic's row. A panel not named here says nothing until it is opened. */
const PANEL_FACTS: Record<string, (props: FactsProps) => ReactNode> = {
  [KEYS_PANEL]: ({ access }) => <KeysFacts access={access.keys} />,
  what_changed: ({ config }) => (config ? <LastChange config={config} /> : null),
};

function Facts(props: FactsProps) {
  const { topic, fields } = props;
  const own = topic.panels.map((id) => lookup(PANEL_FACTS, id)).find(Boolean);
  if (own) return <>{own(props)}</>;
  if (fields.length === 0) return null;
  const { unset, dead } = lacking(fields);
  return (
    <>
      {formatCountOf(fields.length, "setting")}
      {/* A saved choice that no longer works comes first: the default is running in its place. */}
      {dead > 0 && <span className="font-semibold text-warn">, {formatCount(dead)} to reset</span>}
      {unset > 0 && `, ${formatCount(unset)} not set`}
    </>
  );
}

function KeysFacts({ access }: { access: PanelAccess["keys"] }) {
  const keys = useSecrets(access.allowed);
  const held = keys.data?.secrets;
  if (access.refused || isForbidden(keys.error)) return <>Not shown to your account</>;
  if (!held) return keys.error ? <span className="text-danger">Did not load</span> : null;
  const saved = held.filter(inForce).length;
  return (
    <>
      {formatCount(saved)} of {formatCount(held.length)} saved
    </>
  );
}

/** How far the last change has got to live agents. One that stalled or missed an agent is said here. */
function LastChange({ config }: { config: ConfigList }) {
  const run = usePlatformLiveApply().data?.runs[0];
  if (!run) {
    return <>{config.config_changed_at ? `Last changed ${lastCallWords(config.config_changed_at)}` : "Never changed here"}</>;
  }
  const bad = run.not_started === true ? "Not started" : run.failed > 0 ? `${formatCountOf(run.failed, "agent")} missed` : null;
  return (
    <>
      {liveApplyLine(run)}
      {bad && <span className="block font-semibold text-warn">{bad}</span>}
    </>
  );
}

/**
 * The switch a whole topic hangs on. It asks why before it moves, as every setting does, because it
 * moves for every client; the form behind it is the setting's own.
 */
function TopicSwitch({
  field,
  access,
  open,
}: {
  field: ConfigField;
  access: PanelAccess["settings"];
  open: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [receipt, setReceipt] = useState<{ write: ConfigWrite; at: number } | null>(null);
  const tag = etagOf(field);
  const write = receipt?.write;
  const settling = useSettling(write, field);
  // A save the read behind the row has not caught up with is still the value that was stored.
  const on = (write && settling === "waiting" ? write.field.value : field.value) === true;
  return (
    <>
      <div className="col-start-2 row-start-2 justify-self-end @md:col-start-3 @md:row-start-1">{open}</div>
      <div className="relative col-start-2 row-start-1 flex items-center gap-2 justify-self-end @md:col-start-4">
        <SavedTick at={write && write.recorded !== false ? (receipt?.at ?? 0) : 0} />
        <ToggleSwitch
          label={<span className="sr-only">{field.label}</span>}
          checked={on}
          disabled={!access.allowed || !field.editable || tag === null}
          onChange={() => {
            setReceipt(null);
            setAsking(true);
          }}
        />
      </div>
      {write && (
        <div className="relative col-span-full">
          <WriteReceipt write={write} field={field} late={settling === "late"} onDismiss={() => setReceipt(null)} />
        </div>
      )}
      <Drawer
        open={asking && field.editable && tag !== null}
        onClose={() => setAsking(false)}
        title={`Switch ${on ? "off" : "on"}: ${field.label}`}
        description={field.description}
        width="md"
      >
        {tag !== null && (
          <ConfigForm
            field={field}
            basis={tag}
            start={!on}
            onDone={() => setAsking(false)}
            onWritten={(saved) => {
              setReceipt({ write: saved, at: Date.now() });
              setAsking(false);
            }}
          />
        )}
      </Drawer>
    </>
  );
}
