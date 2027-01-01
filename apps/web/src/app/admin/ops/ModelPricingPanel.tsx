"use client";

import type { UseMutationResult } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { WriteFailure } from "@/app/admin/writeFailure";
import { StatusPill } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { todayIST } from "@/components/arc/ist-dates";
import { Section } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatIST,
  formatISTDate,
  istDateToInstant,
} from "@/components/ui";
import { Why } from "@/components/why";
import { providerLabel } from "@/lib/providerLabels";
import {
  useAttestEmbeddingPrice,
  useAttestInrLlmPrice,
  useAttestModelPrice,
  useInrLlmPrices,
  useModelPrices,
  type EmbeddingPrice,
  type InrLlmPrice,
  type ModelPrice,
} from "@/lib/api/opsModelPricing";
import { useAttestTtsPrice, type TtsPrice } from "@/lib/api/opsTtsPricing";
import { withoutPadding } from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { Facts } from "./Facts";
import { FormFoot } from "./FormFoot";
import { modelName } from "./modelNames";
import { LockedReason, MonoValue } from "./opsLanguage";
import { RecordRow, type InlineForm } from "./RecordRow";

type Access = { allowed: boolean; reason: string | null };
type Verdict = { label: string; tone: "ok" | "warn" | "neutral" };

/**
 * What each model costs us, as the operator reads it off the vendor's invoice or price page.
 *
 * A model is sold, and a call is costed, only on a price somebody confirmed here or one the
 * catalogue holds from the vendor itself (`reference_verified`): the vendors' price pages cannot
 * be read from this server (hard rule 7). A figure nobody confirmed is always marked so.
 *
 * Every price is the server's decimal string, or the string the operator typed, from end to end.
 * It is never a JavaScript number: rounding four decimals down would be in every minute billed.
 *
 * Four lists, because the vendors bill four ways: in dollars per million tokens, in rupees per
 * million tokens, in rupees per 1,000 spoken characters, and input tokens alone for the models
 * that index documents. The rupee list is its own read, so one failed read never hides the other.
 */
export function ModelPricingPanel({ access }: { access: Access }) {
  const query = useModelPrices();

  if (isForbidden(query.error)) {
    return (
      <WithheldPanel
        title="AI prices"
        reason={forbiddenReason(query.error) ?? "Your admin role cannot manage platform configuration."}
        subject="Every model, its company and the price per million tokens that billing uses."
      />
    );
  }

  return (
    <Section
      title="AI prices"
      description="What each model costs us for a million tokens."
      info={
        <>
          <p>
            In US dollars, or in rupees where the company bills in rupees. A model becomes
            available to clients only once its key is saved and its price is confirmed.
          </p>
          <p className="mt-2">
            Enter what your own invoice or the company&apos;s dashboard says: that figure is the
            only one that is true for your account.
          </p>
        </>
      }
    >
      <div className="space-y-6">
        {/* No rows from a failed read: made-up prices would be acted on. */}
        {query.error && !query.data && (
          <ProblemNotice
            error={query.error}
            what="The model prices did not load."
            onRetry={() => query.refetch()}
          />
        )}
        {!query.error && !query.data && <Skeleton rows={4} label="Reading the model prices" />}
        {!access.allowed && <LockedReason reason={access.reason} />}
        {query.data && (
          <PriceList>
            {needsPriceFirst(query.data.prices).map((price) => (
              <li key={price.model} className={ROW}>
                <ModelPriceRow price={price} access={access} />
              </li>
            ))}
          </PriceList>
        )}
        <InrLlmPricesSection access={access} />
        {query.data && <TtsPricesSection rows={query.data.tts_prices} access={access} />}
        {query.data && <EmbeddingPricesSection rows={query.data.embedding_prices} access={access} />}
      </div>
    </Section>
  );
}

/**
 * "Pip needs this price" — a model one of our own features runs on (`used_by`) that has no
 * billable price. Those features never call an unpriced model (hard rule 7), so until it is
 * recorded they run on another model or the backup. `null` when nothing is waiting on it.
 */
export function neededPriceLine(price: ModelPrice): string | null {
  if (price.price_attested || price.reference_verified) return null;
  const pip = price.used_by.includes("pip");
  const photos = price.used_by.includes("photo_reading");
  if (pip && photos) return "Pip and photo reading need this price";
  if (pip) return "Pip needs this price";
  if (photos) return "Photo reading needs this price";
  return null;
}

/** The rows, with every model a feature of ours is waiting on first; otherwise as served. */
export function needsPriceFirst(prices: readonly ModelPrice[]): ModelPrice[] {
  const waiting = prices.filter((price) => neededPriceLine(price) !== null);
  return [...waiting, ...prices.filter((price) => neededPriceLine(price) === null)];
}

const ROW = "py-3 last:pb-0";

function PriceList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line border-t border-line">{children}</ul>;
}

/** One headed list of prices inside the panel. */
function PriceGroup({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        <p className="max-w-prose text-meta text-ink-muted">{note}</p>
      </div>
      {children}
    </section>
  );
}

/** What every price row says: the name, one verdict under it, the price, what follows from it. */
function PriceFacts({
  name,
  verdict,
  price,
  confirmed,
  notes = [],
  details,
}: {
  name: string;
  verdict: Verdict;
  price: string;
  /** False marks the figure as one nobody has checked against an invoice. */
  confirmed: boolean;
  notes?: readonly (string | null)[];
  details: readonly (readonly [string, ReactNode])[];
}) {
  return (
    <div className="space-y-1">
      <p className="text-body font-emphasis text-ink">{name}</p>
      <StatusPill tone={verdict.tone}>{verdict.label}</StatusPill>
      <p className="text-meta break-words text-ink">
        {price}
        {!confirmed && <span className="text-ink-muted">, not confirmed</span>}
      </p>
      {notes.map(
        (note) =>
          note && (
            <p key={note} className="max-w-prose text-meta break-words text-ink-muted">
              {note}
            </p>
          ),
      )}
      <Why label="Details">
        <Facts rows={details} />
      </Why>
    </div>
  );
}

const confirmedBy = (row: { attested_at: string | null; attested_by: string | null }): string | null =>
  row.attested_at === null ? null : [formatIST(row.attested_at), row.attested_by].filter(Boolean).join(", ");

const usd = (figure: string): string => `US$${withoutPadding(figure)}`;
const inr = (figure: string): string => `₹${withoutPadding(figure)}`;

/**
 * The parts every price form ends with: where the figure was read, the word typed to confirm, and
 * the buttons, with a refusal directly over them. The boxes above are each form's own.
 */
function PriceForm<Input>({
  id,
  inline,
  save,
  dirty,
  sourceHint = "The invoice or price page, and its date.",
  onSend,
  children,
}: {
  id: string;
  inline: InlineForm;
  save: UseMutationResult<unknown, Error, Input>;
  /** Something is typed in the form's own boxes. */
  dirty: boolean;
  sourceHint?: string;
  onSend: (sourceNote: string) => void;
  children: (valid: ReturnType<typeof useFormValidation>) => ReactNode;
}) {
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const [source, setSource] = useState("");
  const [confirm, setConfirm] = useState("");
  useUnsavedGuard(dirty || source.trim() !== "" || confirm !== "");
  // A short word for the hand. The confirmation string the API checks is set inside each save
  // hook, so changing this word can never change what is sent.
  const ready = confirmationMatches(confirm, "CONFIRM", "exact");
  return (
    <form
      ref={inline.form}
      className="space-y-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (ready && !save.isPending) onSend(source.trim());
      })}
    >
      {children(valid)}
      <label className="block">
        <span className={FIELD_LABEL}>Read from</span>
        <input
          {...valid.field(`${id}-source`, "Say where you read this figure (at least 3 characters).")}
          required
          minLength={3}
          maxLength={500}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className={FIELD}
        />
        {valid.error(`${id}-source`)}
        <span className={FIELD_HINT}>{sourceHint}</span>
      </label>
      <TypedConfirmation
        match="exact"
        id={`confirm-${id}`}
        phrase="CONFIRM"
        value={confirm}
        onChange={setConfirm}
        hint="A correction is a new entry. Nothing is overwritten."
      />
      <FormFoot
        problem={save.error ? <WriteFailure error={save.error} actionLabel="Record the price" /> : null}
        note={ready ? null : "Type CONFIRM to go on."}
        onCancel={inline.cancel}
      >
        <ActionButton
          type="submit"
          disabled={!ready}
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          Record the price
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/** Above nought, six digits and six decimals at most: what the price store holds. */
const PRICE = "^(?:0*[1-9]\\d{0,5}(?:\\.\\d{1,6})?|0*\\.(?=\\d*[1-9])\\d{1,6})$";

const AMOUNTS = "grid grid-cols-1 items-start gap-4 sm:grid-cols-3";

/** One amount. A text box, not a number box: that would hand the server a rounded figure. */
function Amount({
  label,
  name,
  ask,
  value,
  onChange,
  hint,
  valid,
  optional = false,
}: {
  label: string;
  name: string;
  ask: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  valid: ReturnType<typeof useFormValidation>;
  optional?: boolean;
}) {
  return (
    <label className="block">
      <span className={FIELD_LABEL}>{label}</span>
      <input
        {...valid.field(name, ask)}
        required={!optional}
        pattern={PRICE}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        className={`${FIELD} font-mono`}
      />
      {valid.error(name)}
      {hint && <span className={FIELD_HINT}>{hint}</span>}
    </label>
  );
}

/* -- models billed in dollars ------------------------------------------------------- */

const priceKnown = (price: ModelPrice): boolean => price.price_attested || price.reference_verified;

function dollarLine(price: ModelPrice): string {
  const input = price.input_usd_per_mtok ?? price.reference_input_usd_per_mtok;
  const output = price.output_usd_per_mtok ?? price.reference_output_usd_per_mtok;
  return `${usd(input)} in and ${usd(output)} out for a million tokens`;
}

/** Whether a model can be used here, and what is missing when it cannot. */
function verdict(price: ModelPrice): Verdict {
  if (price.removed) return { label: "No longer used", tone: "neutral" };
  if (price.offerable) return { label: "Ready for use", tone: "ok" };
  // Refused on calls; Pip, photo reading and the dashboard assists use it once it has a key
  // and a price (D-786).
  if (price.off_call_only) {
    if (price.credential_installed && priceKnown(price))
      return { label: "Not for calls: key and price in place", tone: "ok" };
    return {
      label: price.credential_installed ? "Not for calls: needs a price" : "Not for calls: needs a vendor key",
      tone: "warn",
    };
  }
  // Before the list of what is missing: a model we refuse on merit is not two steps from being
  // sold, and nothing about it is waiting on anybody.
  if (price.withheld_reason != null) return { label: "Not offered", tone: "neutral" };
  const missing: string[] = [];
  if (!price.credential_installed) missing.push("a vendor key");
  if (!priceKnown(price)) missing.push("a price");
  if (missing.length === 0) return { label: "Not offered yet", tone: "warn" };
  return { label: `Needs ${missing.join(" and ")}`, tone: "warn" };
}

/** Why a model is not used, or what confirming its price would do. */
function modelNote(price: ModelPrice): string | null {
  // The API's own plain line (`ops/model_price_routes._withheld_line`).
  if (price.withheld_reason != null)
    return price.withheld_reason + (price.off_call_only || price.removed ? "" : " A price will not change that.");
  if (price.price_attested) return null;
  return price.reference_verified
    ? "The price is the company's own published one. Confirming it is optional."
    : "Not used until you confirm a price. Check your invoice first.";
}

function modelDetails(price: ModelPrice): readonly (readonly [string, ReactNode])[] {
  return [
    ["Company", providerLabel(price.provider)],
    ["Model id", <MonoValue key="id">{price.model}</MonoValue>],
    ["Input price", usd(price.input_usd_per_mtok ?? price.reference_input_usd_per_mtok)],
    ["Output price", usd(price.output_usd_per_mtok ?? price.reference_output_usd_per_mtok)],
    [
      "Cached input price",
      price.cached_input_usd_per_mtok
        ? usd(price.cached_input_usd_per_mtok)
        : price.price_attested
          ? "Not confirmed, so billed at the input price"
          : null,
    ],
    ["Confirmed", confirmedBy(price)],
    ["Read from", price.source_note],
  ];
}

function ModelPriceRow({ price, access }: { price: ModelPrice; access: Access }) {
  const name = modelName(price.model);
  return (
    <RecordRow
      name={`${name} price`}
      recorded={price.price_attested}
      access={access}
      form={price.removed ? undefined : (inline) => <ModelPriceForm price={price} inline={inline} />}
    >
      <PriceFacts
        name={name}
        verdict={verdict(price)}
        price={dollarLine(price)}
        confirmed={priceKnown(price)}
        notes={[neededPriceLine(price), modelNote(price)]}
        details={modelDetails(price)}
      />
    </RecordRow>
  );
}

/**
 * The price of the one model calls answer with, on an engine's set-up page (D-1097). Without the
 * list's verdict: that is about what clients may choose, and clients choose none of the models
 * that run on our own key.
 */
export function ModelPriceForCalls({ model, access }: { model: string; access: Access }) {
  const query = useModelPrices();
  // Once read, a later failed read keeps the row: its form may be open and half typed.
  if (!query.data) {
    return query.error === null ? (
      <Skeleton rows={2} label="Reading the price" />
    ) : (
      <ProblemNotice
        error={query.error}
        what="The model's price did not load."
        onRetry={() => void query.refetch()}
      />
    );
  }
  const price = query.data.prices.find((row) => row.model === model);
  if (price === undefined) return null;
  return (
    <section aria-labelledby="calls-model-price">
      <RecordRow
        name={`${modelName(price.model)} price`}
        recorded={priceKnown(price)}
        access={access}
        form={(inline) => <ModelPriceForm price={price} inline={inline} />}
      >
        <h3 id="calls-model-price" className="text-body font-semibold text-ink">
          What it costs us
        </h3>
        <p className="mt-0.5 max-w-prose text-body text-ink-muted">
          {priceKnown(price)
            ? `${dollarLine(price)}.`
            : "Not recorded. Type what your Google invoice or Google's price page says."}
        </p>
      </RecordRow>
    </section>
  );
}

function ModelPriceForm({ price, inline }: { price: ModelPrice; inline: InlineForm }) {
  const save = useAttestModelPrice();
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [cached, setCached] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const from = price.reference_verified ? "The company publishes" : "We noted, unchecked,";
  return (
    <PriceForm
      id={`price-${price.model}`}
      inline={inline}
      save={save}
      dirty={[input, output, cached, startsOn].some((text) => text.trim() !== "")}
      onSend={(sourceNote) =>
        save.mutate(
          {
            model: price.model,
            // The strings as typed: no Number(), no rounding (hard rule 7).
            inputUsdPerMtok: input.trim(),
            outputUsdPerMtok: output.trim(),
            cachedInputUsdPerMtok: cached.trim() || undefined,
            sourceNote,
            effectiveFrom: (startsOn ? istDateToInstant(startsOn) : null) ?? undefined,
          },
          { onSuccess: inline.saved },
        )
      }
    >
      {(valid) => (
        <>
          <fieldset>
            <legend className="mb-2 text-meta text-ink-muted">US dollars for a million tokens</legend>
            <div className={AMOUNTS}>
              <Amount
                label="Input price"
                name="inputUsd"
                ask="Enter the input price you were billed, in figures like 0.15."
                value={input}
                onChange={setInput}
                hint={`${from} ${withoutPadding(price.reference_input_usd_per_mtok)}. Check your invoice.`}
                valid={valid}
              />
              <Amount
                label="Output price"
                name="outputUsd"
                ask="Enter the output price you were billed, in figures like 0.60."
                value={output}
                onChange={setOutput}
                hint={`${from} ${withoutPadding(price.reference_output_usd_per_mtok)}.`}
                valid={valid}
              />
              <Amount
                label="Cached input price (optional)"
                name="cachedUsd"
                ask="Enter it in figures like 0.05, or leave it empty."
                value={cached}
                onChange={setCached}
                hint="The invoice's cached input line. Empty: billed at the input price."
                valid={valid}
                optional
              />
            </div>
          </fieldset>
          <StartsOn value={startsOn} onChange={setStartsOn} />
        </>
      )}
    </PriceForm>
  );
}

/** A price that changes on a known day is recorded ahead, so nobody has to remember the day. */
function StartsOn({ value, onChange }: { value: string; onChange: (day: string) => void }) {
  return (
    <DatePicker
      label="Starts on (India time, optional)"
      hint="Empty means from now. A later date starts at midnight that day."
      value={value || null}
      min={todayIST()}
      clearable
      onChange={(day) => onChange(day ?? "")}
    />
  );
}

/* -- models billed in rupees --------------------------------------------------------- */

/**
 * Sarvam 105B, the assistant's standby and the first reading of a call after it ends. Until its
 * price is confirmed those calls are recorded at no cost (hard rule 7). The cost is ours: it is
 * never charged to a client's AI allowance.
 */
function InrLlmPricesSection({ access }: { access: Access }) {
  const query = useInrLlmPrices();
  return (
    <PriceGroup
      title="Billed in rupees"
      note="Models whose company bills us in rupees. We pay this; it is never taken from a client's AI allowance."
    >
      {query.data ? (
        query.data.prices.length === 0 ? (
          <p className="text-meta text-ink-muted">No model is billed in rupees here.</p>
        ) : (
          <PriceList>
            {query.data.prices.map((row) => (
              <li key={row.model} className={ROW}>
                <InrLlmPriceRow price={row} access={access} />
              </li>
            ))}
          </PriceList>
        )
      ) : isForbidden(query.error) ? (
        <LockedReason reason={forbiddenReason(query.error) ?? "Your admin role cannot see these prices."} />
      ) : query.error ? (
        <ProblemNotice
          error={query.error}
          what="The rupee prices did not load."
          onRetry={() => query.refetch()}
        />
      ) : (
        <Skeleton rows={2} label="Reading the rupee prices" />
      )}
    </PriceGroup>
  );
}

export function inrLlmVerdict(price: InrLlmPrice): Verdict {
  return price.billable
    ? { label: "Price confirmed", tone: "ok" }
    : { label: "Recorded at no cost until confirmed", tone: "warn" };
}

function InrLlmPriceRow({ price, access }: { price: InrLlmPrice; access: Access }) {
  const name = modelName(price.model);
  const input = price.in_inr_per_mtok ?? price.reference_in_inr_per_mtok;
  const output = price.out_inr_per_mtok ?? price.reference_out_inr_per_mtok;
  // A confirmed price without a cached figure is a real answer: the company has none.
  const cached = price.billable ? price.cached_in_inr_per_mtok : price.reference_cached_in_inr_per_mtok;
  return (
    <RecordRow
      name={`${name} price`}
      recorded={price.billable}
      access={access}
      form={(inline) => <InrLlmPriceForm price={price} inline={inline} />}
    >
      <PriceFacts
        name={name}
        verdict={inrLlmVerdict(price)}
        price={`${inr(input)} in and ${inr(output)} out for a million tokens`}
        confirmed={price.billable}
        notes={[
          price.billable
            ? null
            : "Until then every standby answer and every first reading of a call counts as ₹0, so the spend board shows less than we pay.",
        ]}
        details={[
          ["Model id", <MonoValue key="id">{price.model}</MonoValue>],
          ["Input price", inr(input)],
          ["Cached input price", cached ? inr(cached) : "Billed at the input price"],
          ["Output price", inr(output)],
          [
            "Published at",
            `${price.reference_source}, read ${formatISTDate(price.reference_read_on)}`,
          ],
          ["Read from", price.source_note],
        ]}
      />
    </RecordRow>
  );
}

function InrLlmPriceForm({ price, inline }: { price: InrLlmPrice; inline: InlineForm }) {
  const save = useAttestInrLlmPrice();
  // Filled from what is in force, or the published price: three figures to check against the
  // invoice rather than to type again.
  const was = {
    input: price.in_inr_per_mtok ?? price.reference_in_inr_per_mtok,
    cached: price.billable ? (price.cached_in_inr_per_mtok ?? "") : price.reference_cached_in_inr_per_mtok,
    output: price.out_inr_per_mtok ?? price.reference_out_inr_per_mtok,
  };
  const [input, setInput] = useState(was.input);
  const [cached, setCached] = useState(was.cached);
  const [output, setOutput] = useState(was.output);
  const [startsOn, setStartsOn] = useState("");
  const id = `inr-${price.model}`;
  return (
    <PriceForm
      id={id}
      inline={inline}
      save={save}
      dirty={input !== was.input || cached !== was.cached || output !== was.output || startsOn !== ""}
      onSend={(sourceNote) =>
        save.mutate(
          {
            model: price.model,
            inInrPerMtok: input.trim(),
            cachedInInrPerMtok: cached.trim() || undefined,
            outInrPerMtok: output.trim(),
            sourceNote,
            effectiveFrom: (startsOn ? istDateToInstant(startsOn) : null) ?? undefined,
          },
          { onSuccess: inline.saved },
        )
      }
    >
      {(valid) => (
        <>
          <fieldset>
            <legend className="mb-2 max-w-prose text-meta text-ink-muted">
              Rupees for a million tokens, filled from{" "}
              {price.billable ? "the price in force" : price.reference_source}. Check each figure
              against your invoice.
            </legend>
            <div className={AMOUNTS}>
              <Amount
                label="Input price"
                name={`${id}-in`}
                ask="Enter the input price you were billed, in figures like 0.15."
                value={input}
                onChange={setInput}
                valid={valid}
              />
              <Amount
                label="Cached input price"
                name={`${id}-cached`}
                ask="Enter it in figures like 0.05, or leave it empty."
                value={cached}
                onChange={setCached}
                hint="Empty if the company has none."
                valid={valid}
                optional
              />
              <Amount
                label="Output price"
                name={`${id}-out`}
                ask="Enter the output price you were billed, in figures like 0.60."
                value={output}
                onChange={setOutput}
                valid={valid}
              />
            </div>
          </fieldset>
          <StartsOn value={startsOn} onChange={setStartsOn} />
        </>
      )}
    </PriceForm>
  );
}

/* -- voices -------------------------------------------------------------------------- */

/**
 * A voice with no confirmed price is a whole product a client cannot buy, and its minutes would
 * count as free: the company bills us directly, so no engine reports a cost for it.
 *
 * Both names stand on the row. Clients read only "Clear" and "Studio", but the operator types a
 * figure off an invoice headed with the company's name.
 */
function TtsPricesSection({ rows, access }: { rows: readonly TtsPrice[]; access: Access }) {
  return (
    <PriceGroup
      title="Voice prices"
      note="What 1,000 spoken characters cost us, in rupees. On a monthly plan: the plan's price divided by the thousands of characters it buys."
    >
      {rows.length === 0 ? (
        // An empty list is not "voices cost nothing"; it is a server that did not say.
        <NoticeBox tone="warn" title="The server did not send any voice prices">
          <p className="mt-1">Treat it as unknown, not free: a voice with no confirmed price cannot be sold.</p>
        </NoticeBox>
      ) : (
        <PriceList>
          {rows.map((row) => (
            <li key={row.provider} className={ROW}>
              <TtsPriceRow price={row} access={access} />
            </li>
          ))}
        </PriceList>
      )}
    </PriceGroup>
  );
}

export function ttsVerdict(price: TtsPrice): Verdict {
  if (price.offerable) return { label: "On sale to clients", tone: "ok" };
  const missing: string[] = [];
  if (!price.credential_installed) missing.push("a vendor key");
  if (!price.price_billable) missing.push("a confirmed price");
  if (missing.length === 0) return { label: "Not on sale", tone: "warn" };
  return { label: `Not on sale: needs ${missing.join(" and ")}`, tone: "warn" };
}

function TtsPriceRow({ price, access }: { price: TtsPrice; access: Access }) {
  const name = `${price.tier_label} (${providerLabel(price.provider)})`;
  return (
    <RecordRow
      name={`${name} voice price`}
      recorded={price.price_attested}
      access={access}
      form={(inline) => <TtsPriceForm price={price} inline={inline} />}
    >
      <PriceFacts
        name={name}
        verdict={ttsVerdict(price)}
        price={price.inr_per_1k_chars ? `${inr(price.inr_per_1k_chars)} for 1,000 characters` : "No price"}
        confirmed={price.inr_per_1k_chars === null || price.price_attested || price.price_billable}
        notes={[
          price.billable_without_attestation_reason ??
            (price.price_attested
              ? null
              : "This voice cannot be sold until its price is confirmed: its minutes would count as free."),
        ]}
        details={[
          ["Company", providerLabel(price.provider)],
          ["Model id", <MonoValue key="id">{price.tts_model}</MonoValue>],
          ["Confirmed", confirmedBy(price)],
          ["Read from", price.source_note],
        ]}
      />
    </RecordRow>
  );
}

function TtsPriceForm({ price, inline }: { price: TtsPrice; inline: InlineForm }) {
  const save = useAttestTtsPrice();
  const [amount, setAmount] = useState("");
  return (
    <PriceForm
      id={`tts-price-${price.provider}`}
      inline={inline}
      save={save}
      dirty={amount.trim() !== ""}
      sourceHint="The plan, the month and the invoice, like: Startup plan, Sep 2026 invoice."
      onSend={(sourceNote) =>
        save.mutate(
          { provider: price.provider, inrPer1kChars: amount.trim(), sourceNote },
          { onSuccess: inline.saved },
        )
      }
    >
      {(valid) => (
        <Amount
          label="Rupees for 1,000 characters"
          name="inrPer1k"
          ask="Enter the rate your plan works out to, in figures like 3.00."
          value={amount}
          onChange={setAmount}
          hint="On a monthly plan: what you pay divided by the thousands of characters it buys. Characters past the plan cost the company's extra rate, which we have not read anywhere, so name the plan and the month below."
          valid={valid}
        />
      )}
    </PriceForm>
  );
}

/* -- models that index documents ------------------------------------------------------ */

/**
 * An unpriced indexing model fails in silence: uploads still work and agents still answer, but
 * only by matching words, which mostly misses a question typed in another script. So the row says
 * what is off, not only that a price is missing (D-608).
 *
 * There is no output price, here or in the request: these models return numbers, not words.
 */
function EmbeddingPricesSection({ rows, access }: { rows: readonly EmbeddingPrice[]; access: Access }) {
  return (
    <PriceGroup
      title="Knowledge indexing prices"
      note="What it costs us to index clients' documents, in US dollars for a million tokens."
    >
      {rows.length === 0 ? (
        <NoticeBox tone="warn" title="The server did not send any indexing prices">
          <p className="mt-1">Treat this as unknown, not free.</p>
        </NoticeBox>
      ) : (
        <PriceList>
          {rows.map((row) => (
            <li key={row.model} className={ROW}>
              <EmbeddingPriceRow price={row} access={access} />
            </li>
          ))}
        </PriceList>
      )}
    </PriceGroup>
  );
}

/**
 * The same prices on their own, for the set-up step that needs them (D-1142). There, `missingOnly`
 * keeps to the ones still to be recorded, and stays with a row recorded while it is on screen.
 */
export function EmbeddingPrices({ access, missingOnly = false }: { access: Access; missingOnly?: boolean }) {
  const query = useModelPrices();
  const [wanted, setWanted] = useState<readonly string[] | null>(null);
  if (query.data) {
    const all = query.data.embedding_prices;
    if (missingOnly && wanted === null) {
      setWanted(all.filter((row) => !row.usable).map((row) => row.model));
    }
    const rows = missingOnly ? all.filter((row) => wanted?.includes(row.model)) : all;
    if (missingOnly && all.length > 0 && rows.length === 0) {
      return <p className="text-body text-ink-muted">Its price is recorded.</p>;
    }
    return <EmbeddingPricesSection rows={rows} access={access} />;
  }
  return query.error === null ? (
    <Skeleton rows={2} label="Reading the price" />
  ) : (
    <ProblemNotice
      error={query.error}
      what="The indexing prices did not load."
      onRetry={() => void query.refetch()}
    />
  );
}

export function embeddingVerdict(price: EmbeddingPrice): Verdict {
  if (price.usable) return { label: "Indexing uploads", tone: "ok" };
  const missing: string[] = [];
  if (!price.credential_installed) missing.push("a vendor key");
  if (!price.price_attested && !price.reference_verified) missing.push("a confirmed price");
  if (missing.length === 0) return { label: "Not indexing", tone: "warn" };
  return { label: `Off: needs ${missing.join(" and ")}`, tone: "warn" };
}

function EmbeddingPriceRow({ price, access }: { price: EmbeddingPrice; access: Access }) {
  const name = modelName(price.model);
  return (
    <RecordRow
      name={`${name} price`}
      recorded={price.price_attested}
      access={access}
      form={(inline) => <EmbeddingPriceForm price={price} inline={inline} />}
    >
      <PriceFacts
        name={name}
        verdict={embeddingVerdict(price)}
        price={`${usd(price.input_usd_per_mtok ?? price.reference_input_usd_per_mtok)} for a million tokens`}
        confirmed={price.price_attested || price.reference_verified}
        notes={[
          price.usable
            ? null
            : `Off until then: ${price.used_for}. Uploads are found only by matching words, so a search in another script usually misses.`,
        ]}
        details={[
          ["Company", providerLabel(price.provider)],
          ["Model id", <MonoValue key="id">{price.model}</MonoValue>],
          ["Used for", price.used_for],
          ["Vector size", `${price.dimensions} numbers`],
          ["Confirmed", confirmedBy(price)],
          ["Read from", price.source_note],
        ]}
      />
    </RecordRow>
  );
}

function EmbeddingPriceForm({ price, inline }: { price: EmbeddingPrice; inline: InlineForm }) {
  const save = useAttestEmbeddingPrice();
  const [input, setInput] = useState("");
  return (
    <PriceForm
      id={`embedding-price-${price.model}`}
      inline={inline}
      save={save}
      dirty={input.trim() !== ""}
      onSend={(sourceNote) =>
        save.mutate(
          { model: price.model, inputUsdPerMtok: input.trim(), sourceNote },
          { onSuccess: inline.saved },
        )
      }
    >
      {(valid) => (
        <Amount
          label="US dollars for a million tokens"
          name="embeddingInputUsd"
          ask="Enter the input price you were billed, in figures like 0.15."
          value={input}
          onChange={setInput}
          hint={`${
            price.reference_verified ? "The company publishes" : "We noted, unchecked,"
          } ${withoutPadding(price.reference_input_usd_per_mtok)}. There is no output price: this model returns numbers, not words.`}
          valid={valid}
        />
      )}
    </PriceForm>
  );
}
