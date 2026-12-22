"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  RestrictionNote,
  formatINRExact,
  formatIST,
  formatISTDate,
  formatRupeeRateExact,
} from "@/components/ui";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { WriteFailure } from "@/app/admin/writeFailure";
import {
  useApplyLotOverride,
  type CreditLot,
  type OverridePack,
} from "@/lib/api/creditLots";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * SELL THIS LOT AT ANOTHER PACK'S RATES — the founding-client promotion, and every
 * negotiated deal after it (plan §0 Q6).
 *
 * A control rather than a manual grant because a grant can only give more CREDIT, and what
 * is promised is a cheaper MINUTE: a bigger grant on the list rate still bills at the list
 * rate.
 *
 * - **The lot is chosen, never typed**, so the rates it carries are visible when choosing.
 * - **The pack is chosen from the SERVER's ladder**, with the rates it would freeze beside
 *   it. This console does no arithmetic and quotes no rate it was not sent.
 * - **The confirmation is the LOT's own id and goes on the wire**, bound to that lot, so a
 *   confirmation captured for one purchase cannot re-price another.
 * - **A reason is required**: this is the one act that makes the wallet disagree with the
 *   card the money was taken under, and the audit row is the only place that is explained.
 */

interface OverrideDraft {
  lotId: string;
  packId: string;
  confirm: string;
  reason: string;
}

const NO_OVERRIDE: OverrideDraft = { lotId: "", packId: "", confirm: "", reason: "" };

/** Said wherever the re-price control is withheld for want of a pack ladder. */
export function NoPackLadder() {
  return (
    <p className="text-meta text-ink-muted">
      Re-pricing a lot at another pack&apos;s rates is not offered here: this deployment
      sent no pack ladder, and a control that let you choose a pack whose rates it could
      not show you would be re-pricing a client&apos;s minutes blind.
    </p>
  );
}

export function OverrideForm({
  lots,
  packs,
  tenantId,
  write,
  clientName,
  initialLotId,
  onClose,
}: {
  lots: readonly CreditLot[];
  packs: readonly OverridePack[];
  tenantId: string;
  write: { allowed: boolean; reason: string | null };
  clientName: string;
  initialLotId?: string;
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState<OverrideDraft>(() => ({
    ...NO_OVERRIDE,
    lotId: initialLotId ?? "",
  }));
  useUnsavedGuard(`${draft.reason}${draft.confirm}`.trim() !== "");
  const apply = useApplyLotOverride(tenantId);
  // `WriteFailure` above the form owns the refusal, which may be a step-up answer.
  const applyFeedback = useActionFeedback(apply, { errorDisplay: "inline" });
  // What the last write changed, for its receipt: the server answers it without a body.
  const [repriced, setRepriced] = useState<{ lot: CreditLot; pack: OverridePack } | null>(null);
  const chosen = lots.find((lot) => lot.lot_id === draft.lotId) ?? null;
  const pack = packs.find((row) => row.pack_id === draft.packId) ?? null;
  const ready =
    chosen !== null &&
    pack !== null &&
    draft.reason.trim().length >= 3 &&
    draft.confirm.trim() === chosen.lot_id;

  if (apply.isSuccess && repriced) {
    const { lot, pack: sold } = repriced;
    return (
      <WriteReceipt againLabel="Re-price another lot" onAgain={() => apply.reset()} onClose={onClose}>
        <NoticeBox
          tone="ok"
          title={`Lot of ${formatISTDate(lot.opened_at)} now ${formatRupeeRateExact(sold.clear_inr_per_min)}/min ${lot.clear_label}, ${formatRupeeRateExact(sold.studio_inr_per_min)}/min ${lot.studio_label}`}
        >
          Credit did not move. Only what a minute drawn from this lot costs has changed.
        </NoticeBox>
      </WriteReceipt>
    );
  }

  // An empty ladder offers NO CONTROL: a pack select with nothing in it would be
  // re-pricing a client's minutes blind.
  if (packs.length === 0) return <NoPackLadder />;

  return (
    <div className="space-y-4">
      <p className="text-meta text-ink-muted">
        For a promotion or a negotiated deal: {clientName}&apos;s credit stays exactly as
        it is, and the minutes it buys become cheaper. It changes a term this client was
        sold, so it needs a reason and cannot be undone, only re-priced again.
      </p>

      <label className="block">
        <span className={FIELD_LABEL}>Which lot</span>
        <select
          value={draft.lotId}
          onChange={(e) =>
            // The confirmation is the LOT id, so changing the lot must clear it — otherwise
            // a confirmation typed for one purchase would arm the write against another.
            setDraft((was) => ({ ...was, lotId: e.target.value, confirm: "" }))
          }
          className={FIELD}
        >
          <option value="">Choose a lot…</option>
          {lots.map((lot) => (
            <option key={lot.lot_id} value={lot.lot_id}>
              {formatINRExact(lot.credits_remaining)} left · opened {formatIST(lot.opened_at, { year: true })} ·{" "}
              {formatRupeeRateExact(lot.clear_inr_per_min)} /{" "}
              {formatRupeeRateExact(lot.studio_inr_per_min)} per min
            </option>
          ))}
        </select>
        <span className={FIELD_HINT}>
          Only this lot is re-priced. Credit already spent is not re-billed: a call is
          charged when it ends, at the rate the lot carried then.
        </span>
      </label>

      <label className="block">
        <span className={FIELD_LABEL}>Sell it at</span>
        <select
          value={draft.packId}
          onChange={(e) => setDraft((was) => ({ ...was, packId: e.target.value }))}
          className={FIELD}
        >
          <option value="">Choose a pack…</option>
          {packs.map((row) => (
            <option key={row.pack_id} value={row.pack_id}>
              {row.pack_id} ({formatINRExact(row.amount_inr)}) · Clear {formatRupeeRateExact(row.clear_inr_per_min)} ·
              Studio {formatRupeeRateExact(row.studio_inr_per_min)}
            </option>
          ))}
        </select>
        {pack && chosen && (
          <span className={FIELD_HINT}>
            This lot goes from Clear {formatRupeeRateExact(chosen.clear_inr_per_min)} / Studio{" "}
            {formatRupeeRateExact(chosen.studio_inr_per_min)} to Clear{" "}
            {formatRupeeRateExact(pack.clear_inr_per_min)} / Studio{" "}
            {formatRupeeRateExact(pack.studio_inr_per_min)} per minute.
          </span>
        )}
      </label>

      <label className="block">
        <span className={FIELD_LABEL}>Reason</span>
        <input
          value={draft.reason}
          onChange={(e) => setDraft((was) => ({ ...was, reason: e.target.value }))}
          minLength={3}
          maxLength={500}
          className={FIELD}
        />
        <span className={FIELD_HINT}>
          Such as a founding-client promotion, and who approved it. Kept on the lot.
        </span>
      </label>

      <TypedConfirmation
        match="exact"
        label="Type the lot id to confirm"
        phrase={chosen?.lot_id ?? ""}
        value={draft.confirm}
        onChange={(next) => setDraft((was) => ({ ...was, confirm: next }))}
        placeholder=""
        disabled={chosen === null}
        hint={
          chosen ? (
            <>
              Type <span className="break-all font-mono text-ink">{chosen.lot_id}</span>
            </>
          ) : (
            "Choose a lot first."
          )
        }
      />

      <FormEnd
        error={apply.error}
        failure={<WriteFailure error={apply.error} actionLabel="Re-price this lot" />}
      >
        <ActionButton
          status={applyFeedback.status}
          pendingLabel="Re-pricing…"
          successLabel="Re-priced"
          disabled={!ready || !write.allowed}
          waitingFor={
            !write.allowed
              ? null
              : chosen === null
                ? "Choose the lot first."
                : pack === null
                  ? "Choose the pack whose rates it takes."
                  : draft.reason.trim().length < 3
                    ? "Say why."
                    : draft.confirm.trim() !== chosen.lot_id
                      ? "Type the lot id to confirm."
                      : null
          }
          onClick={() => {
            if (chosen === null || pack === null) return;
            apply.mutate(
              { lotId: draft.lotId, packId: draft.packId, reason: draft.reason.trim() },
              {
                onSuccess: () => {
                  setRepriced({ lot: chosen, pack });
                  setDraft(NO_OVERRIDE);
                },
              },
            );
          }}
        >
          Re-price this lot
        </ActionButton>
        {!write.allowed && <RestrictionNote reason={write.reason} />}
      </FormEnd>
    </div>
  );
}
