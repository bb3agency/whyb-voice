"use client";

// Adapted from interior.dev (github.com/ddoemonn/interior @3148000), MIT License,
// Copyright (c) 2026 ozzy. Full notice: ./LICENSE.

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, LoaderCircle, X } from "lucide-react";
import clsx from "clsx";

import { QUIET_ICON_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";

export type ActivityPhase = "running" | "success" | "error";

export type Activity = {
  id: string;
  title: string;
  detail?: string;
  progress?: number | null;
  phase: ActivityPhase;
  action?: { label: string; onClick: () => void };
};

export type ActivityInput = {
  title: string;
  detail?: string;
  progress?: number | null;
};

export type UseLiveActivityOptions = {
  linger?: number;
};

export function useLiveActivity({ linger = 2000 }: UseLiveActivityOptions = {}) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const start = useCallback(
    (input: ActivityInput) => {
      clear();
      seq.current += 1;
      const id = `activity-${seq.current}`;
      setActivity({ progress: null, ...input, id, phase: "running" });
      return id;
    },
    [clear],
  );

  const update = useCallback((patch: Partial<ActivityInput>) => {
    setActivity((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const dismiss = useCallback(() => {
    clear();
    setActivity(null);
  }, [clear]);

  const succeed = useCallback(
    (patch?: Partial<ActivityInput>) => {
      setActivity((prev) =>
        prev ? { ...prev, ...patch, phase: "success", progress: 1 } : prev,
      );
      clear();
      timer.current = setTimeout(() => {
        timer.current = null;
        setActivity(null);
      }, linger);
    },
    [clear, linger],
  );

  const fail = useCallback(
    (patch?: Partial<ActivityInput>, action?: Activity["action"]) => {
      clear();
      setActivity((prev) =>
        prev ? { ...prev, ...patch, phase: "error", action } : prev,
      );
    },
    [clear],
  );

  useEffect(() => clear, [clear]);

  return { activity, start, update, succeed, fail, dismiss };
}

export type UseLiveActivityReturn = ReturnType<typeof useLiveActivity>;

export type LiveActivityProps = {
  activity: Activity | null;
  onDismiss?: () => void;
  dismissLabel?: string;
  label?: string;
  className?: string;
};

const ICON = { running: LoaderCircle, success: CircleCheck, error: CircleX } as const;
const ICON_TONE = {
  running: "text-ink-muted motion-safe:animate-spin",
  success: "text-brand-strong",
  error: "text-danger",
} as const;

/**
 * A running task as a plain row on its panel's own edge: what is running, its latest step, and
 * how it ended. It draws no frame, since the panel round it is one.
 */
export function LiveActivity({
  activity,
  onDismiss,
  dismissLabel = "Dismiss activity",
  label = "Activity",
  className,
}: LiveActivityProps) {
  // Said a render after the row appears: a live region that arrives with its words is not read out.
  // A new step of the same task is not announced.
  const [spoken, setSpoken] = useState("");
  const title = activity?.title;
  useEffect(() => setSpoken(title ?? ""), [title]);

  if (activity === null) return null;
  const Icon = ICON[activity.phase];
  const running = activity.phase === "running";
  return (
    <div role="region" aria-label={label} className={clsx("flex items-start gap-3", className)}>
      <Icon aria-hidden className={clsx("mt-0.5 h-4.5 w-4.5 shrink-0", ICON_TONE[activity.phase])} />
      <div className="min-w-0 flex-1">
        <p className="break-words text-body font-semibold text-ink">{activity.title}</p>
        {activity.detail ? (
          <p className="[overflow-wrap:anywhere] text-meta text-ink-muted">{activity.detail}</p>
        ) : null}
      </div>
      {running && typeof activity.progress === "number" ? (
        <span className="shrink-0 text-meta tabular-nums text-ink-muted">
          {Math.round(Math.min(1, Math.max(0, activity.progress)) * 100)}%
        </span>
      ) : null}
      {activity.action ? (
        <button type="button" onClick={activity.action.onClick} className={clsx(SECONDARY_BUTTON_SM, "shrink-0")}>
          {activity.action.label}
        </button>
      ) : null}
      {onDismiss && !running ? (
        <button type="button" aria-label={dismissLabel} onClick={onDismiss} className={clsx(QUIET_ICON_BUTTON, "-my-1 -mr-2 touch:-my-2.5")}>
          <X aria-hidden className="h-4 w-4" />
        </button>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">
        {spoken}
      </span>
    </div>
  );
}
