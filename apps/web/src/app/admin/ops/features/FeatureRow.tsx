"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { ConfigForm } from "@/app/admin/ops/config/ConfigForm";
import { WriteReceipt, useSettling } from "@/app/admin/ops/config/ConfigRow";
import { lockedReason } from "@/app/admin/ops/config/configControl";
import { etagOf } from "@/app/admin/ops/config/configField";
import { configHref } from "@/app/admin/ops/config/configSections";
import { Drawer } from "@/components/console/drawer";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION } from "@/components/console/section";
import { ToggleSwitch, formatCountOf } from "@/components/ui";
import type { ClientFeature } from "@/lib/api/clientFeatures";
import type { ConfigField, ConfigValue, ConfigWrite } from "@/lib/api/opsConfig";

import { StartingValues } from "./StartingValues";

/** A master that names clients instead of being on or off: all of them, some, or nobody. */
const EVERY_CLIENT = "all";

type Position = "on" | "off" | "some";

function positionOf(value: ConfigValue): Position {
  if (typeof value === "string" && value !== "") return value === EVERY_CLIENT ? "on" : "some";
  return value === true ? "on" : "off";
}

/** The value that puts this setting on the other side: a client list is emptied, or holds everybody. */
function otherSide(field: ConfigField, position: Position): ConfigValue {
  if (field.kind === "boolean") return position === "off";
  return position === "off" ? EVERY_CLIENT : "";
}

/**
 * ONE FEATURE: what it is, how many clients used it, what they start with, and its switch. The switch
 * asks why before it moves, because it moves for every client. Off, the name goes grey and the count
 * gives way to "Off for everyone": nobody can be using it.
 */
export function FeatureRow({
  feature,
  field,
  days,
  fields,
  access,
  wanted,
}: {
  feature: ClientFeature;
  /** The setting that is its switch. */
  field: ConfigField;
  days: number;
  fields: ReadonlyMap<string, ConfigField>;
  access: { allowed: boolean; reason: string | null };
  /** The setting a link from elsewhere asked for. */
  wanted: string | null;
}) {
  const [open, setOpen] = useState<"switch" | "starting" | null>(() =>
    feature.starting.some((start) => start.key === wanted) ? "starting" : null,
  );
  const [receipt, setReceipt] = useState<{ write: ConfigWrite; at: number } | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const why = useId();
  const here = wanted === field.key;
  useEffect(() => {
    if (here) row.current?.scrollIntoView?.({ block: "center" });
  }, [here]);
  const write = receipt?.write;
  const settling = useSettling(write, field);
  // A save the read behind the row has not caught up with is still the value that was stored.
  const position = positionOf(write && settling === "waiting" ? write.field.value : field.value);
  const off = position === "off";
  const tag = etagOf(field);
  const locked = !field.editable;
  const waits = off ? feature.waits_for : null;
  const used =
    position === "some"
      ? "Only chosen clients"
      : off
        ? "Off for everyone"
        : feature.used_by === null
          ? "Not counted yet"
          : `Used by ${formatCountOf(feature.used_by, "client")}`;
  const setUp = position === "some" ? "Choose clients" : waits ? "Set it up" : null;
  return (
    <li ref={row} className={`@container px-(--panel-x) py-3.5 ${here ? "bg-brand/5" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 @2xl:grid-cols-[minmax(0,1fr)_9.5rem_7.5rem_auto]">
        <div className="col-start-1 row-start-1 min-w-0">
          <h3 className={`text-body font-semibold ${off ? "text-ink-muted" : "text-ink"}`}>
            {feature.label}{" "}
            <span className="*:align-middle">
              <SavedTick at={write && write.recorded !== false ? (receipt?.at ?? 0) : 0} />
            </span>
          </h3>
          <p className="text-meta text-ink-muted">{feature.line}</p>
        </div>
        <p
          className="col-start-1 row-start-2 min-w-0 text-meta text-ink-muted tabular-nums @2xl:col-start-2 @2xl:row-start-1 @2xl:text-right"
          title={off || position === "some" ? undefined : `In the last ${days} days`}
        >
          {used}
        </p>
        <div className="col-start-2 row-start-2 flex min-w-0 justify-end @2xl:col-start-3 @2xl:row-start-1">
          {feature.starting.length > 0 ? (
            <button
              type="button"
              className={`${TEXT_ACTION} -my-1.5 mr-0! pr-0! touch:-my-3`}
              aria-label={`Starting values: ${feature.label}`}
              onClick={() => setOpen("starting")}
            >
              Starting values
            </button>
          ) : setUp ? (
            <Link href={configHref(field.section, { setting: field.key })} className={`${TEXT_ACTION} -my-1.5 mr-0! pr-0! touch:-my-3`}>
              {setUp}
            </Link>
          ) : null}
        </div>
        <ToggleSwitch
          className="col-start-2 row-start-1 justify-self-end @2xl:col-start-4"
          label={<span className="sr-only">{feature.label}</span>}
          checked={!off}
          disabled={!access.allowed || locked || tag === null || waits !== null}
          describedBy={waits || locked ? why : undefined}
          onChange={() => {
            setReceipt(null);
            setOpen("switch");
          }}
        />
      </div>
      {waits || locked ? (
        <p id={why} className="mt-1.5 max-w-prose text-meta text-ink-muted">
          {locked ? lockedReason(field) : `Before it can be on: ${waits}`}
        </p>
      ) : null}
      {write && <WriteReceipt write={write} field={field} late={settling === "late"} onDismiss={() => setReceipt(null)} />}
      <Drawer
        open={open === "switch" && field.editable && tag !== null}
        onClose={() => setOpen(null)}
        title={off ? `Switch on: ${feature.label}` : `Switch off: ${feature.label}`}
        description={meaning(position, feature.used_by, days)}
        width="md"
      >
        {tag !== null && (
          <ConfigForm
            field={field}
            basis={tag}
            start={otherSide(field, position)}
            onDone={() => setOpen(null)}
            onWritten={(saved) => {
              setReceipt({ write: saved, at: Date.now() });
              setOpen(null);
            }}
          />
        )}
      </Drawer>
      <Drawer
        open={open === "starting"}
        onClose={() => setOpen(null)}
        title={feature.label}
        description="What a client has until they choose their own."
        width="md"
      >
        <StartingValues starting={feature.starting} fields={fields} access={access} onDone={() => setOpen(null)} />
      </Drawer>
    </li>
  );
}

/** What the switch is about to do, before its reason is asked for. */
function meaning(position: Position, used: number | null, days: number): string {
  if (position === "off") return "Each client can then use it, and chooses for themselves.";
  const now = used ? `${formatCountOf(used, "client")} used it in the last ${days} days. ` : "";
  const kept = position === "some" ? "The clients chosen now are taken off." : "What each client chose is kept.";
  return `${now}Off stops it for every client at once and hides it from them. ${kept}`;
}
