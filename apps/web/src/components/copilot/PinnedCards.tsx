"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from "lucide-react";

import { problemToast, useActionFeedback } from "@/components/arc/feedback";
import { InlineEdit } from "@/components/arc/inline-edit";
import { Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { ProblemNotice, QUIET_ICON_BUTTON, Skeleton } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  usePinCard,
  usePins,
  useRemovePin,
  useRenamePin,
  useReorderPins,
  useRestorePin,
  type Pin,
} from "@/lib/api/pins";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import type { ChartRealm } from "@/lib/copilot/charts";
import { useLook } from "@/lib/look";

import { ChartView } from "./ChartView";

/**
 * The charts people pinned from Pip (D-934), on the client home or the admin home. Each
 * card re-runs its chart for whoever is looking, so a card the viewer may not see says so
 * instead of showing a figure. Rename in place, move earlier or later, remove with Undo — each at
 * once. Nothing renders until something is pinned: an empty section is homework.
 */
export function PinnedCards({
  session,
  realm,
  canEdit,
}: {
  session: Session;
  realm: ChartRealm;
  canEdit: boolean;
}) {
  const look = useLook();
  const pins = usePins(session, realm);
  const reorder = useReorderPins(session, realm);
  const reorderFeedback = useActionFeedback(reorder, { errorTitle: "Could not move this card" });
  // Pending (and paused offline) renders nothing, like an empty list: nothing is claimed.
  if (pins.isPending) return null;
  if (!pins.data) {
    return (
      <Section title="Pinned charts">
        <Panel className={look ? "" : "rounded-card border border-line bg-surface p-4"}>
          <ProblemNotice what="Your pinned charts did not load." error={pins.error} onRetry={() => void pins.refetch()} />
        </Panel>
      </Section>
    );
  }
  // The order asked for shows while it is saved; a refusal shows the saved one again.
  const asked = reorder.isPending ? reorder.variables : null;
  const list = asked
    ? [...pins.data.pins].sort((a, b) => asked.indexOf(a.id) - asked.indexOf(b.id))
    : pins.data.pins;
  if (list.length === 0) return null;

  const move = (index: number, by: -1 | 1) => {
    const ids = list.map((pin) => pin.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved as string);
    reorderFeedback.run(ids);
  };

  return (
    <Section title="Pinned charts" description={`Kept here from ${ASSISTANT_NAME}. Always up to date.`}>
      <ul className={`grid grid-cols-1 page-lg:grid-cols-2 ${look ? "gap-(--panel-gap)" : "gap-4"}`}>
        {list.map((pin, index) => (
          <PinnedCard
            key={pin.id}
            session={session}
            realm={realm}
            pin={pin}
            canEdit={canEdit}
            onEarlier={index > 0 ? () => move(index, -1) : undefined}
            onLater={index < list.length - 1 ? () => move(index, 1) : undefined}
          />
        ))}
      </ul>
    </Section>
  );
}

function PinnedCard({
  session,
  realm,
  pin,
  canEdit,
  onEarlier,
  onLater,
}: {
  session: Session;
  realm: ChartRealm;
  pin: Pin;
  canEdit: boolean;
  onEarlier?: () => void;
  onLater?: () => void;
}) {
  const card = usePinCard(session, realm, pin.id);
  const rename = useRenamePin(session, realm);
  const renameFeedback = useActionFeedback(rename, { errorDisplay: "inline" });
  const restore = useRestorePin(session, realm);
  const restoreFeedback = useActionFeedback(restore, { errorTitle: "Could not put this card back" });
  const remove = useRemovePin(session, realm);
  const removeFeedback = useActionFeedback(remove, {
    errorTitle: "Could not remove this card",
    successToast: "Card removed",
    undo: (_removed, id) => restoreFeedback.run(id),
  });
  const spec = card.data?.spec;
  const look = useLook();
  // Out of sight at the press and back on a refusal. Hidden rather than unmounted, so its Undo and
  // its refusal still have somewhere to come from.
  const leaving = (remove.isPending || remove.isSuccess) && !restore.isSuccess;

  return (
    <li hidden={leaving}>
      <Panel className={look ? "h-full" : "rounded-card border border-line bg-surface p-4"}>
        {/* While the name is a field it has the row to itself: beside its own Save and Cancel, a second
            cross removed the card. */}
        <div className="group/name mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2 touch:min-h-11">
          {canEdit ? (
            <InlineEdit
              value={pin.title}
              label="Card name"
              maxLength={80}
              textClassName="text-body font-semibold"
              wrap
              className="min-w-0 flex-1 basis-32"
              status={renameFeedback.status}
              errorMessage={problemToast(rename.error, "Could not save that name").description}
              onSave={(title) => renameFeedback.run({ id: pin.id, title })}
            />
          ) : (
            <h3 className="min-w-0 flex-1 basis-32 text-body font-semibold text-ink [overflow-wrap:anywhere]">{pin.title}</h3>
          )}
          {canEdit ? (
            <div
              data-slot="card-actions"
              className={`flex shrink-0 gap-1 group-has-[form]/name:hidden ${look ? "-mr-2" : ""}`}
            >
              <button
                type="button"
                className={QUIET_ICON_BUTTON}
                onClick={onEarlier}
                disabled={onEarlier === undefined}
                aria-label={`Move “${pin.title}” earlier`}
              >
                {/* The way it moves: along the row where two stand side by side, else up the list. */}
                <ArrowUp aria-hidden className="h-4 w-4 page-lg:hidden" />
                <ArrowLeft aria-hidden className="hidden h-4 w-4 page-lg:block" />
              </button>
              <button
                type="button"
                className={QUIET_ICON_BUTTON}
                onClick={onLater}
                disabled={onLater === undefined}
                aria-label={`Move “${pin.title}” later`}
              >
                <ArrowDown aria-hidden className="h-4 w-4 page-lg:hidden" />
                <ArrowRight aria-hidden className="hidden h-4 w-4 page-lg:block" />
              </button>
              <button
                type="button"
                className={QUIET_ICON_BUTTON}
                onClick={() => removeFeedback.run(pin.id)}
                aria-label={`Remove “${pin.title}”`}
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
          ) : null}
        </div>
        {card.isPending ? (
          <Skeleton rows={4} label="Loading the chart…" />
        ) : card.isError && !spec ? (
          <ProblemNotice what="This chart did not load." error={card.error} onRetry={() => void card.refetch()} />
        ) : spec ? (
          <>
            {card.isError ? (
              <ProblemNotice what="This chart did not refresh." error={card.error} onRetry={() => void card.refetch()} />
            ) : null}
            <ChartView spec={spec} hideTitle />
          </>
        ) : (
          <p className="text-body text-ink-muted">{card.data?.refused ?? "This chart is not available."}</p>
        )}
      </Panel>
    </li>
  );
}
