"use client";

import { useEffect, useState } from "react";

import { useLanded } from "@/app/admin/useLanded";
import { Field } from "@/components/arc/field";
import { useActionFeedback, type ActionFeedbackOptions } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FIELD, FIELD_LABEL } from "@/components/ui";
import { useHealerIncidents, usePostStatus, type HealerIncident, type StatusComponentKey } from "@/lib/api/opsHealer";
import { siteUrl } from "@/lib/site";

export const STATUS_COMPONENTS: { value: StatusComponentKey; label: string }[] = [
  { value: "calls", label: "Phone calls" },
  { value: "numbers", label: "Phone numbers" },
  { value: "dashboard", label: "Dashboard" },
  { value: "assistant", label: "Pip" },
];

/** What the public reads, on the public site: this console runs on another host. */
export const STATUS_PAGE = siteUrl("/status");

type Post = { incidentId: string | null; title: string | null; component: StatusComponentKey };

/** What a change to the public page says once it is made, with the way to look at it. */
function posted(title: string): ActionFeedbackOptions<HealerIncident, Post> {
  return {
    errorDisplay: "inline",
    successToast: title,
    successDescription: (_data, vars) => (vars.title === null ? undefined : `“${vars.title}”`),
    undo: () => void window.open(STATUS_PAGE, "_blank", "noopener"),
    undoLabel: "See it",
  };
}

/** Too short to tell the public anything, and what the server refuses. */
const SHORTEST = 3;

/**
 * What the public is told, read back before it goes out: a notice on the status page cannot be
 * taken back unseen. For an open problem (`incident`) or, without one, a notice of its own.
 */
export function StatusDialog({ incident, onClose }: { incident: HealerIncident | null; onClose: () => void }) {
  const post = usePostStatus();
  const changing = incident?.public ?? false;
  const feedback = useActionFeedback(
    post,
    posted(changing ? "Status page notice changed" : "Posted on the status page"),
  );
  // Each opening mounts this afresh, so it starts from what the public reads now.
  const problems = useHealerIncidents().data?.items;
  useLanded(
    post.error,
    problems !== undefined && problems.some(
      (one) => one.public && one.public_title === post.variables?.title && (incident === null || one.id === incident.id),
    ),
    onClose,
  );
  const [title, setTitle] = useState(incident?.public_title ?? "");
  const [component, setComponent] = useState<StatusComponentKey>(incident?.component ?? "calls");
  useEffect(() => {
    if (feedback.status === "success") onClose();
    // `onClose` is a new function on every render of the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedback.status]);
  const trimmed = title.trim();
  return (
    <ConfirmDialog
      title={changing ? "Change the status page notice" : incident ? "Show this on the status page" : "Post on the status page"}
      confirmLabel={changing ? "Change it" : "Post it"}
      tone="primary"
      pendingLabel="Posting…"
      status={feedback.status}
      confirmDisabled={trimmed.length < SHORTEST}
      error={post.error}
      onCancel={onClose}
      onConfirm={() => feedback.run({ incidentId: incident?.id ?? null, title: trimmed, component })}
    >
      <p>The public reads this at whybvoice.com/status. Name no client and no supplier.</p>
      <Field className="mt-3" label="What the public reads" hint={
          trimmed.length < SHORTEST
            ? "Write what the public reads, such as: Some calls are not connecting."
            : "One short sentence."
        }>
        {(aria) => (
          <input
            {...aria}
            className={FIELD}
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </Field>
      <label className="mt-3 block">
        <span className={FIELD_LABEL}>Which part</span>
        <select
          className={FIELD}
          value={component}
          onChange={(event) => setComponent(event.target.value as StatusComponentKey)}
        >
          {STATUS_COMPONENTS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
    </ConfirmDialog>
  );
}

/**
 * An open problem's notice on the public status page: post it, change what it says, or take
 * it off while the problem is still open. Closing the problem ("Mark as handled") is what
 * ends a notice for good; this is for a notice that is wrong now, such as the outage
 * playbook's automatic one once the scope is known (runbooks/auto-healer.md §3).
 */
export function StatusNotice({
  incident,
  editing,
  onClose,
}: {
  incident: HealerIncident;
  /** Which dialog the problem's menu asked for. */
  editing: "post" | "remove" | null;
  onClose: () => void;
}) {
  return (
    <>
      {incident.public && (
        <p className="text-meta text-ink">
          On the status page: <span className="font-semibold">“{incident.public_title}”</span>{" "}
          <a
            href={STATUS_PAGE}
            target="_blank"
            rel="noopener"
            className="whitespace-nowrap font-emphasis underline underline-offset-2"
          >
            See it
          </a>
        </p>
      )}
      {editing === "post" && <StatusDialog incident={incident} onClose={onClose} />}
      {editing === "remove" && <TakeOffDialog incident={incident} onClose={onClose} />}
    </>
  );
}

function TakeOffDialog({ incident, onClose }: { incident: HealerIncident; onClose: () => void }) {
  const post = usePostStatus();
  const feedback = useActionFeedback(post, posted("Taken off the status page"));
  useLanded(post.error, !incident.public, onClose);
  useEffect(() => {
    if (feedback.status === "success") onClose();
    // `onClose` is a new function on every render of the row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedback.status]);
  return (
    <ConfirmDialog
      title="Take this off the status page?"
      confirmLabel="Take it off"
      pendingLabel="Taking it off…"
      cancelLabel="Leave it on"
      status={feedback.status}
      error={post.error}
      onCancel={onClose}
      onConfirm={() =>
        feedback.run({ incidentId: incident.id, title: null, component: incident.component ?? "calls" })
      }
    >
      The public stops seeing this notice. The problem itself stays open here.
    </ConfirmDialog>
  );
}
