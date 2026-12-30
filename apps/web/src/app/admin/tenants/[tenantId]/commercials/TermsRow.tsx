"use client";

import { useState } from "react";
import { FileSignature } from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import {
  Fact,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
  formatCount,
} from "@/components/ui";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Drawer } from "@/components/console/drawer";
import { useAdminAccess } from "@/app/admin/access";
import { useRowSurface } from "@/app/c/[slug]/agents/rowSurface";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { adminSession } from "@/lib/api/admin";
import {
  termsStateCopy,
  useCommercialTerms,
  useRecordTerms,
  type PlanRow,
} from "@/lib/api/commercials";
import { noFill } from "@/lib/copilot/types";

import { InfoTip } from "@/components/console/infoTip";
import { formatISTDayShort } from "@/lib/istTime";

import { ClientRow, RowParts } from "../clientRows";
import { FoldedPanel } from "../FoldedPanel";
import { ROW } from "../tenantSections";
import { TermsForm } from "./TermsForm";
import { money, rate, secondOverageRate } from "./termsFormat";

/**
 * COMMERCIALS — how this client is billed, and on what terms.
 *
 * THE ONE RULE THIS SCREEN KEEPS: **a price change is a NEW DATED ROW.** An invoice is a
 * derived statement — re-rendering July reads `plans` again — so editing the row that priced
 * July would silently rewrite a bill already paid. There is no edit control anywhere: the
 * drawer always records a new agreement and the API refuses a row dated into a closed month.
 *
 * §52 on every branch: loading is a skeleton, failure is a refusal, and neither is a number,
 * a state or an empty state. A failed read must never render as "no terms" — that is also a
 * real, actionable state — and it withholds the write.
 */
export function TermsRow({ tenantId, clientName, prepaid }: { tenantId: string; clientName: string; prepaid: boolean }) {
  const terms = useCommercialTerms(adminSession(), tenantId);
  // Hoisted: a successful write invalidates the read, and a mutation held in a form that
  // the re-read remounts would lose its own receipt.
  const save = useRecordTerms(adminSession(), tenantId);
  // `WriteFailure` in the form owns the refusal, which may be a step-up answer.
  const saveFeedback = useActionFeedback(save, {
    errorDisplay: "inline",
    // An unchanged write is answered in the form, which stays open for it.
    successToast: (result) => (result.changed ? "New terms recorded" : null),
    successDescription: "Nothing already billed was altered.",
  });
  const write = useAdminAccess("admin:tenants", "record commercial terms");
  const [open, setOpen] = useState(false);
  const inEffect = terms.data?.in_effect ?? null;

  const agree = () => {
    // The last agreement's answer is not about the one about to be typed.
    resetIfSettled(save);
    setOpen(true);
  };
  const said = terms.data ? termsStateCopy(terms.data.state, prepaid) : null;

  return (
    <>
      <ClientRow
        id={ROW.terms}
        title="Terms"
        tone="materials"
        icon={FileSignature}
        failed={terms.isError && !terms.data}
        value={
          terms.data
            ? inEffect
              ? inEffect.effective_from
                ? `Since ${formatISTDayShort(inEffect.effective_from)}`
                : "Always in effect"
              : prepaid
                ? "Standard"
                : "None recorded"
            : null
        }
        chip={said && said.tone !== "ok" ? said.label : undefined}
        chipTone={said?.tone}
        action={
          terms.data && write.reason === null ? (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={agree}>
              New terms
            </button>
          ) : undefined
        }
        hint="Limits and model surcharge. Each change is a new dated agreement."
      >
        <RowParts>
          {terms.error && (
            <div>
              <ProblemNotice what="The client's terms did not load." error={terms.error} onRetry={() => terms.refetch()} />
            </div>
          )}
          {terms.isLoading ? (
            <Skeleton rows={5} />
          ) : !terms.data ? (
            /* WITHHELD, not merely unpopulated: recording terms while the current agreement is
               unreadable writes a ceiling and a rate without knowing what they supersede. */
            <div>
              <NoticeBox
                tone="warn"
                title="Cannot record terms while the current agreement is unreadable"
              >
                <p className="mt-1 text-meta opacity-90">
                  New terms would replace an agreement nobody can see. Try again above.
                </p>
              </NoticeBox>
            </div>
          ) : (
            <div className="space-y-4">
              <TermsFacts inEffect={inEffect} />
              <InEffect row={inEffect} state={terms.data.state} prepaid={prepaid} />
              <button
                type="button"
                className={`${SECONDARY_BUTTON_SM} ${write.reason === null ? "sm:hidden" : ""}`}
                disabled={write.reason !== null}
                onClick={agree}
              >
                Agree new terms
              </button>
              <RestrictionNote reason={write.reason} />
            </div>
          )}
          {terms.data && terms.data.history.length > 0 && (
            <History rows={terms.data.history} inEffectId={inEffect?.id ?? null} />
          )}
        </RowParts>
      </ClientRow>
      {terms.data && (
        <Drawer
          open={open}
          onClose={() => setOpen(false)}
          title="Agree new terms"
          description={clientName}
          width="lg"
        >
          <TermsForm
            key={inEffect?.id ?? "none"}
            save={save}
            onRecorded={() => setOpen(false)}
            status={saveFeedback.status}
            inEffect={inEffect}
            confirmation={terms.data.loosening_confirmation}
            write={write}
          />
        </Drawer>
      )}
    </>
  );
}

/**
 * THE TERMS IN EFFECT, DECLARED TO THE ASSISTANT once the agreement has been read, whether
 * or not the form is open. `?? 0` on the allowance would assert a term nobody agreed: an
 * absent allowance and an allowance of zero are different terms.
 */
function TermsFacts({ inEffect }: { inEffect: PlanRow | null }) {
  useRowSurface({
    route: "/admin/tenants/{id}/commercials",
    title: "Commercial terms",
    realm: "admin",
    fields: [],
    facts: [
      {
        key: "in_effect",
        label: "Terms in effect now",
        value:
          inEffect === null
            ? "none recorded"
            : `AI model surcharge ${rate(inEffect.llm_model_surcharge_inr) ?? "none"}/min, ` +
              (inEffect.hard_cap_minutes === null
                ? "no minute limit"
                : `minute limit ${inEffect.hard_cap_minutes}`),
      },
    ],
    apply: noFill,
  });
  return null;
}

function StateBanner({ state, prepaid }: { state: string; prepaid: boolean }) {
  const copy = termsStateCopy(state, prepaid);
  return (
    <NoticeBox tone={copy.tone} title={copy.label}>
      <p className="mt-1 text-meta opacity-90">{copy.detail}</p>
    </NoticeBox>
  );
}

function InEffect({ row, state, prepaid }: { row: PlanRow | null; state: string; prepaid: boolean }) {
  if (!row)
    return (
      <StateBanner state={state} prepaid={prepaid} />
    );
  // Unset terms are ABSENT, never zero: a rate of ₹0 is free minutes, an unset rate is a
  // plan that quotes none.
  const rows: { label: string; value: string | null }[] = [
    { label: "Included minutes", value: row.included_minutes === null ? null : formatCount(row.included_minutes) },
    // Named for the COLUMN, not a tier: `overage_rate_second` is a founder pricing lever,
    // "independent of the single voice quality" (`billing/service.py::OverageRung`).
    { label: "Base overage rate / min", value: rate(row.overage_rate_inr) },
    { label: "Second overage rate / min", value: rate(secondOverageRate(row)) },
    // D-455: added for the minutes this client's OWN model choice upgraded.
    { label: "AI model surcharge / min", value: rate(row.llm_model_surcharge_inr) },
    { label: "Spending limit (ours)", value: money(row.hard_cap_spend_inr) },
    { label: "Minute limit (ours)", value: row.hard_cap_minutes === null ? null : formatCount(row.hard_cap_minutes) },
    { label: "Client's own spending limit", value: money(row.client_cap_spend_inr) },
    { label: "Most campaign calls at once", value: formatCount(row.concurrency_ceiling) },
    { label: "In effect from", value: row.effective_from ? formatIST(row.effective_from, { year: true }) : "always" },
    { label: "Until", value: row.effective_to ? formatIST(row.effective_to, { year: true }) : "further notice" },
    // Retainer terms ended with D-707; a row written before then still shows them, last.
    { label: "Setup fee (retired)", value: money(row.setup_fee_inr) },
    { label: "Monthly retainer (retired)", value: money(row.monthly_fee_inr) },
  ].filter((entry) => entry.value !== null);

  return (
    <Section
      headingLevel={3}
      title="In effect now"
      info="Unset is not zero: ₹0 means free minutes, unset means no rate quoted."
    >
      {/* "Terms in effect" is what the title says already; any other state is news. */}
      {state !== "set" && (
        <div className="mb-5">
          <StateBanner state={state} prepaid={prepaid} />
        </div>
      )}
      {/* On a phone the labels are longer than half a line, so a fact is a row, not a cell. */}
      <dl className="space-y-2 sm:hidden">
        {rows.map((entry) => (
          <div key={entry.label} className="flex justify-between gap-4 text-body">
            <dt className="text-ink-muted">{entry.label}</dt>
            <dd className="text-right tabular-nums text-ink">{entry.value}</dd>
          </div>
        ))}
      </dl>
      <dl className="hidden grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4 sm:grid">
        {rows.map((entry) => (
          <Fact key={entry.label} label={entry.label}>
            <span className="tabular-nums">{entry.value}</span>
          </Fact>
        ))}
      </dl>
    </Section>
  );
}

/**
 * The effective-dated history an invoice is re-derived from. BOTH overage columns, because a
 * plan can quote either alone, and the model surcharge (D-455), because it is part of the
 * price: a column missing here is a rate change invisible on the one screen that exists to
 * show rates changing. `—` for NULL — "₹0.0000" would read as a decided price of zero.
 */
function History({ rows, inEffectId }: { rows: PlanRow[]; inEffectId: string | null }) {
  if (rows.length === 0) return null;
  const columns: DataColumn<PlanRow>[] = [
    {
      id: "from",
      header: "From, until",
      cell: (row) => (
        // One under the other: with a column each, this table was cut at the panel's edge at 1440px.
        <span className="flex flex-col items-start gap-1 whitespace-nowrap">
          {row.effective_from ? formatIST(row.effective_from, { year: true }) : "always"}
          <span className="text-meta text-ink-muted">
            {row.effective_to ? `until ${formatIST(row.effective_to, { year: true })}` : "no end date"}
          </span>
          {row.id === inEffectId && <StatusPill tone="ok">In effect</StatusPill>}
        </span>
      ),
    },
    { id: "retainer", className: "whitespace-nowrap", header: "Retainer (retired)", align: "right", cell: (row) => money(row.monthly_fee_inr) ?? "—" },
    {
      id: "included",
      header: "Included",
      align: "right",
      cell: (row) => (row.included_minutes === null ? "—" : formatCount(row.included_minutes)),
    },
    { id: "base", className: "whitespace-nowrap", header: "Base overage / min", align: "right", cell: (row) => rate(row.overage_rate_inr) ?? "—" },
    { id: "second", className: "whitespace-nowrap", header: "Second overage / min", align: "right", cell: (row) => rate(secondOverageRate(row)) ?? "—" },
    { id: "surcharge", className: "whitespace-nowrap", header: "Model surcharge / min", align: "right", cell: (row) => rate(row.llm_model_surcharge_inr) ?? "—" },
    { id: "recorded", header: "Recorded", cell: (row) => <span className="whitespace-nowrap">{formatIST(row.created_at, { year: true })}</span> },
  ];
  return (
    <FoldedPanel
      title="Every agreement, newest first"
      subtitle={rows.length === 1 ? "1 agreement" : `${rows.length} agreements, with the rates each one set`}
    >
      <p className="mb-2 text-meta text-ink-muted">
        Read-only.{" "}
        <InfoTip label="Every agreement, newest first">
          Read-only. Invoices are rebuilt from these rows, so editing one would rewrite a paid statement.
        </InfoTip>
      </p>
      <DataTable
        rows={rows}
        columns={columns}
        getRowId={(row) => row.id}
        label="Dated agreements, newest first"
      />
    </FoldedPanel>
  );
}

