"use client";

import { useState, type ReactNode } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { WriteFailure } from "@/app/admin/writeFailure";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { confirmationMatches } from "@/components/typedConfirmation";
import { FIELD, NoticeBox, RestrictionNote, formatINRExact, formatIST } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import {
  comparePrices,
  priceTyped,
  useEndClientPrice,
  useSetClientPrice,
  type ClientPrice,
  type VoicePrice,
} from "@/lib/api/clientPrice";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { Field, describedBy } from "./fields";
import { moneyInDoubt } from "./Landed";

/** What is wrong with one typed price, or null. An empty box is unfinished, not wrong. */
function priceProblem(typed: string, voice: VoicePrice): string | null {
  if (typed.trim() === "") return null;
  const price = priceTyped(typed);
  if (price === null) return "Type a price in rupees, such as 4.25.";
  if (comparePrices(price, voice.standard_inr_per_min) > 0)
    return `Cannot be more than the standard ${formatINRExact(voice.standard_inr_per_min)}.`;
  return null;
}

/**
 * THE TWO PRICES, TYPED. The server judges them again; what is said here is only so the operator
 * learns it at the box and not after pressing.
 */
export function SetPriceForm({
  tenantId,
  clientName,
  price,
  heldInr,
  onClose,
}: {
  tenantId: string;
  clientName: string;
  price: ClientPrice;
  heldInr: string | null;
  onClose: () => void;
}) {
  const save = useSetClientPrice(tenantId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useAdminAccess("admin:tenants", "set this client's price");
  // Filled with what they pay now, so lowering one voice never means retyping the other. Only what
  // was typed is kept: a box nobody touched follows a price a colleague sets meanwhile, or saving
  // this form would quietly put the old one back.
  const [own, setTyped] = useState<Record<string, string>>({});
  const typed: Record<string, string> = Object.fromEntries(
    price.voices.map((v) => [v.voice, own[v.voice] ?? priceTyped(v.pays_inr_per_min.replace(/00$/, "")) ?? ""]),
  );
  const [reason, setReason] = useState("");
  const [held, setHeld] = useState(false);
  const [belowCost, setBelowCost] = useState(false);
  const [confirm, setConfirm] = useState("");
  const untouched = Object.keys(own).length === 0;
  useUnsavedGuard(!save.data && (`${reason}${confirm}`.trim() !== "" || held || !untouched));

  const problems = price.voices.map((voice) => priceProblem(typed[voice.voice] ?? "", voice));
  const clear = priceTyped(typed.clear ?? "");
  const studio = priceTyped(typed.studio ?? "");
  const whole = clear !== null && studio !== null && problems.every((problem) => problem === null);
  const inverted = whole && comparePrices(studio, clear) < 0;
  const same = (against: "standard_inr_per_min" | "pays_inr_per_min") =>
    whole && price.voices.every((v) => comparePrices(priceTyped(typed[v.voice] ?? "") ?? "0", v[against]) === 0);
  const nothing = same("standard_inr_per_min") || (price.special && same("pays_inr_per_min") && !held);
  // The server's estimate includes a share of the price itself, so its refusal also opens the box.
  const losing =
    (whole && price.voices.some((v) => comparePrices(priceTyped(typed[v.voice] ?? "") ?? "0", v.cost_inr_per_min) < 0)) ||
    (save.error instanceof ApiProblem && save.error.code === "client_price_below_cost");
  const said = reason.trim().length >= 3;
  const confirmed = confirmationMatches(confirm, clientName);
  const mismatch = confirm.trim() !== "" && !confirmed;
  const ready = write.allowed && whole && !inverted && !nothing && (!losing || belowCost) && said && confirmed;

  // The price on file is the one that was sent, so its lost answer was a yes.
  const landed =
    save.variables !== undefined &&
    moneyInDoubt(save.error) &&
    price.special &&
    price.history[0]?.reason === save.variables.reason &&
    comparePrices(price.history[0]?.clear_inr_per_min ?? "0", save.variables.clear) === 0 &&
    comparePrices(price.history[0]?.studio_inr_per_min ?? "0", save.variables.studio) === 0;
  const done = save.data ?? (landed ? price : null);
  if (done) {
    const since = done.history[0]?.set_at;
    return (
      <WriteReceipt onClose={onClose}>
        <NoticeBox
          tone="ok"
          title={`${clientName} now pays ${done.voices.map((v) => `${v.label} ${formatINRExact(v.pays_inr_per_min)}`).join(" and ")} a minute`}
        >
          <p className="mt-1">
            {since ? `From ${formatIST(since, { year: true })}, on` : "On"} all credit they buy or are given.{" "}
            {heldInr === null
              ? null
              : held
                ? `The ${formatINRExact(heldInr)} they hold costs no more than this either.`
                : `The ${formatINRExact(heldInr)} they hold keeps its own price and is used first.`}
          </p>
        </NoticeBox>
      </WriteReceipt>
    );
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || clear === null || studio === null) return;
        save.mutate({
          clear,
          studio,
          reason: reason.trim(),
          includeHeldCredit: held,
          acceptBelowCost: losing && belowCost,
        });
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {price.voices.map((voice, index) => {
          const id = `price-${voice.voice}`;
          const error = problems[index] ?? (inverted && voice.voice === "studio" ? "Studio cannot cost less than Clear." : null);
          return (
            <Field
              key={voice.voice}
              label={`${voice.label}, a minute`}
              id={id}
              hint={`Standard ${formatINRExact(voice.standard_inr_per_min)}. Costs us about ${formatINRExact(voice.cost_inr_per_min)}.`}
              error={error}
            >
              <RupeeInput
                id={id}
                value={typed[voice.voice] ?? ""}
                disabled={!write.allowed}
                onChange={(event) => {
                  const next = event.target.value;
                  setTyped((was) => ({ ...was, [voice.voice]: next }));
                  setBelowCost(false);
                  resetIfSettled(save);
                }}
                aria-describedby={describedBy(id, error !== null)}
                aria-invalid={error !== null}
              />
            </Field>
          );
        })}
      </div>

      {losing && (
        <NoticeBox tone="warn" title="This is less than a minute costs us">
          <Tick checked={belowCost} disabled={!write.allowed} onChange={setBelowCost}>
            Sell below cost to {clientName} on purpose
          </Tick>
        </NoticeBox>
      )}

      {heldInr !== null && (
        <Tick checked={held} disabled={!write.allowed} onChange={setHeld}>
          Also lower the price of the {formatINRExact(heldInr)} they already hold
          <span className="mt-1 block text-meta text-ink-muted">
            {held
              ? "It cannot be raised again afterwards."
              : "Left out, that credit keeps its own price and is used first."}
          </span>
        </Tick>
      )}

      <Field label="Why" id="price-reason" hint="Kept with the price for later." error={null}>
        <input
          id="price-reason"
          value={reason}
          maxLength={500}
          disabled={!write.allowed}
          onChange={(event) => setReason(event.target.value)}
          aria-describedby={describedBy("price-reason", false)}
          className={FIELD}
        />
      </Field>

      <Field
        label="Type the client's name to confirm"
        id="price-confirm"
        hint={`Type ${clientName}. Everything they buy from now on is at this price. They are not emailed.`}
        error={mismatch ? "These do not match." : null}
      >
        <input
          id="price-confirm"
          value={confirm}
          autoComplete="off"
          disabled={!write.allowed}
          onChange={(event) => setConfirm(event.target.value)}
          aria-describedby={describedBy("price-confirm", mismatch)}
          aria-invalid={mismatch}
          className={FIELD}
        />
      </Field>

      <FormEnd error={save.error} failure={<WriteFailure error={save.error} actionLabel="Set the price" />}>
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Setting the price…"
          successLabel="Price set"
          disabled={!ready}
          waitingFor={
            !write.allowed
              ? null
              : problems.some((problem) => problem !== null)
                ? "Put the price right first."
                : !whole
                  ? "Type both prices."
                  : inverted
                    ? "Studio cannot cost less than Clear."
                    : nothing
                      ? untouched
                        ? "Type the new price."
                        : same("standard_inr_per_min")
                          ? "These are the standard prices."
                          : "They already pay this."
                      : losing && !belowCost
                        ? "Confirm that you mean to sell below cost."
                        : !said
                          ? "Say why."
                          : !confirmed
                            ? "Type the client's name to confirm."
                            : null
          }
        >
          {whole && !(nothing && untouched) ? `Set Clear ${formatINRExact(clear)} and Studio ${formatINRExact(studio)}` : "Set the price"}
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}

export function EndPriceForm({
  tenantId,
  clientName,
  price,
  onClose,
}: {
  tenantId: string;
  clientName: string;
  price: ClientPrice;
  onClose: () => void;
}) {
  const end = useEndClientPrice(tenantId);
  const feedback = useActionFeedback(end, { errorDisplay: "inline" });
  const write = useAdminAccess("admin:tenants", "set this client's price");
  const [reason, setReason] = useState("");
  useUnsavedGuard(!end.data && reason.trim() !== "");
  const said = reason.trim().length >= 3;

  const landed = moneyInDoubt(end.error) && !price.special;
  const done = end.data ?? (landed ? price : null);
  if (done) {
    const since = done.history[0]?.set_at;
    return (
      <WriteReceipt onClose={onClose}>
        <NoticeBox tone="ok" title={`${clientName} is back on the standard price`}>
          <p className="mt-1">
            {since ? `From ${formatIST(since, { year: true })}, new` : "New"} credit costs{" "}
            {done.voices.map((v) => `${v.label} ${formatINRExact(v.pays_inr_per_min)}`).join(" and ")} a minute. Credit they
            already bought keeps the price it has.
          </p>
        </NoticeBox>
      </WriteReceipt>
    );
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (write.allowed && said) end.mutate(reason.trim());
      }}
    >
      <p className="text-body text-ink">
        New credit will cost{" "}
        {price.voices.map((v) => `${v.label} ${formatINRExact(v.standard_inr_per_min)}`).join(" and ")} a minute. Credit
        they already bought keeps the price it has.
      </p>
      <Field label="Why" id="price-end-reason" hint="Kept with the price for later." error={null}>
        <input
          id="price-end-reason"
          value={reason}
          maxLength={500}
          disabled={!write.allowed}
          onChange={(event) => setReason(event.target.value)}
          aria-describedby={describedBy("price-end-reason", false)}
          className={FIELD}
        />
      </Field>
      <FormEnd error={end.error} failure={<WriteFailure error={end.error} actionLabel="Go back to standard" />}>
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Changing the price…"
          successLabel="Price changed"
          disabled={!write.allowed || !said}
          waitingFor={!write.allowed || said ? null : "Say why."}
        >
          Go back to the standard price
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}

function Tick({
  checked,
  disabled,
  onChange,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-body text-ink">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-[3px] shrink-0 touch:mt-0"
      />
      <span>{children}</span>
    </label>
  );
}
