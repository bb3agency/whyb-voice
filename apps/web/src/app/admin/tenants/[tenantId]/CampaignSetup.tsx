"use client";

import Link from "next/link";
import { useState } from "react";
import { Megaphone } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCountOf,
  formatPhone,
} from "@/components/ui";
import { useFormValidation } from "@/components/formValidation";
import { useAdminAccess } from "@/app/admin/access";
import {
  useRegisterTemplate,
  useSetNumberDltStatus,
  useSetTemplateStatus,
  useTenantNumbers,
  useTenantTemplates,
} from "@/lib/api/admin";
import { Term } from "@/lib/glossary";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ClientRow, RowParts } from "./clientRows";
import { DltRegistrationPanel } from "./DltRegistrationPanel";
import { ROW } from "./tenantSections";
import { StatusPill, sentenceCase } from "@/components/admin/kit";

const LINK =
  "rounded-sm font-emphasis text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";

/** Hairlines between rows only: the panel's own edges close the list. */
const ROWS = "divide-y divide-line *:first:pt-0 *:last:pb-0";

/** A registration state as words: "pending_registration" → "Pending registration". */
const state = (value: string) => sentenceCase(value);

/**
 * The client's DLT records (numbers' registrar status, voice templates, the entity
 * registration), as the Campaign setup row. Since D-692 no launch gate asks for
 * any of them: outbound needs verified KYC and the no-cold-calls pledge. The records stay
 * writable for clients who registered anyway, and the tables are kept (hard rule 8).
 *
 * None of them is a thing we obtain. **We do not buy the number**: the client takes the
 * connection in their own name and stays the subscriber of record (Model B,
 * `docs/legal/LEGAL-OPS-PLAYBOOK.md` §9), and recording it is the Numbers page's job. **We
 * cannot file a template under their PE**: they hold that DLT login, so we draft the
 * content and record the registrar's verdict. They live in the ADMIN console because the
 * launch gate reads them — a client who could mark their own template approved would be
 * launching under a registration that does not exist.
 */
export function CampaignSetupRow({ tenantId, slug }: { tenantId: string; slug: string }) {
  const numbers = useTenantNumbers(slug);
  const templates = useTenantTemplates(slug);
  const open = [
    numbers.data && [numbers.data.filter((number) => number.dlt_status !== "registered").length, "number"] as const,
    templates.data && [templates.data.filter((template) => template.status !== "approved").length, "template"] as const,
  ].flatMap((each) => (each && each[0] > 0 ? [formatCountOf(each[0], each[1])] : []));
  const read = numbers.data !== undefined && templates.data !== undefined;
  return (
    <ClientRow
      id={ROW.setup}
      title="Campaign setup"
      tone="test"
      icon={Megaphone}
      failed={(numbers.isError && !numbers.data) || (templates.isError && !templates.data)}
      value={read ? (open.length > 0 ? `${open.join(", ")} not registered` : "Nothing waits") : null}
      done={read && open.length === 0}
      hint="DLT records, for clients who registered. Not needed to call out."
    >
      <CampaignSetup tenantId={tenantId} slug={slug} />
    </ClientRow>
  );
}

function CampaignSetup({ tenantId, slug }: { tenantId: string; slug: string }) {
  const numbers = useTenantNumbers(slug);
  const templates = useTenantTemplates(slug);
  const setDlt = useSetNumberDltStatus(tenantId);
  const register = useRegisterTemplate(tenantId);
  const setStatus = useSetTemplateStatus(tenantId);
  const setDltFeedback = useActionFeedback(setDlt, { errorDisplay: "inline" });
  const registerFeedback = useActionFeedback(register, { errorDisplay: "inline" });
  const setStatusFeedback = useActionFeedback(setStatus, { errorDisplay: "inline" });
  // Every write here is `admin:tenants` on `/v1/admin/tenants/{id}/...`.
  const write = useAdminAccess("admin:tenants", "change this client's telecom setup");

  const [classification, setClassification] = useState<
    "promotional" | "transactional" | "service"
  >("service");
  const [body, setBody] = useState("");
  const templateValid = useFormValidation();
  const [dltRef, setDltRef] = useState("");
  useUnsavedGuard(`${body}${dltRef}`.trim() !== "");
  const bodyField = templateValid.field("body", "Type the wording registered with the registrar.");

  return (
    <RowParts>
      {/* THE FOURTH PREREQUISITE, NOT RECORDED HERE: a promotional campaign is also held by
          `national_dnd_blocker`, per CAMPAIGN rather than per client, so it cannot be a
          field on this page — and three green prerequisites here would otherwise read as
          an open launch gate. */}
      <div className="space-y-3 text-body text-ink-muted">
        <p>
          DLT records, for clients who registered. Not needed to call out. A <b>promotional</b> campaign
          also needs a{" "}
          <Link href={`/admin/tenants/${tenantId}/dnd-scrub`} className={LINK}>
            current DND scrub
          </Link>
          ; without one it stays held.
        </p>
        <RestrictionNote reason={write.reason} />
      </div>

      <Section
        headingLevel={3}
        title="Numbers"
        description="Record what the registrar decided for each number."
        action={
          <Link href={`/admin/tenants/${tenantId}/numbers`} className={TEXT_ACTION}>
            Open numbers
          </Link>
        }
      >
        {setDlt.error && <ProblemNotice error={setDlt.error} />}
        {/* A failed read never prints "No numbers on file": that sentence has an operator
            ask a client who already has a number to go and get another. */}
        {numbers.error ? (
          <ProblemNotice what="The numbers did not load." error={numbers.error} onRetry={() => numbers.refetch()} />
        ) : numbers.isLoading || !numbers.data ? (
          <Skeleton rows={2} />
        ) : numbers.data.length === 0 ? (
          <EmptyState message="No numbers on file." />
        ) : (
          <ul className={ROWS}>
            {numbers.data.map((number) => (
              <li key={number.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-body">
                {/* The client's OWN published business number — not a called party's,
                    which is the number hard rule 6 is about. */}
                <span className="font-mono text-ink">{formatPhone(number.e164)}</span>
                <StatusPill tone="neutral">{sentenceCase(number.series)}</StatusPill>
                <span className="text-meta text-ink-muted">{state(number.dlt_status)}</span>
                {number.dlt_status !== "registered" && (
                  <ActionButton
                    variant="secondary-sm"
                    className="ml-auto"
                    status={setDlt.variables?.numberId === number.id ? setDltFeedback.status : "idle"}
                    pendingLabel="Saving…"
                    successLabel="Marked"
                    disabled={!write.allowed}
                    waitingFor={
                      setDlt.isPending && setDlt.variables?.numberId !== number.id
                        ? "Waiting for the other number to save."
                        : null
                    }
                    onClick={() => setDltFeedback.run({ numberId: number.id, dltStatus: "registered" })}
                  >
                    Mark registered
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        headingLevel={3}
        title="Voice templates"
        description={
          <>
            Templates registered with the <Term id="dlt" /> registrar, and the registrar&apos;s
            verdict on each.
          </>
        }
      >
        {setStatus.error && <ProblemNotice error={setStatus.error} />}
        {templates.error ? (
          <ProblemNotice what="The voice templates did not load." error={templates.error} onRetry={() => templates.refetch()} />
        ) : templates.isLoading || !templates.data ? (
          <Skeleton rows={2} />
        ) : templates.data.length === 0 ? (
          <EmptyState message="No templates registered." />
        ) : (
          <ul className={ROWS}>
            {templates.data.map((template) => (
              <li key={template.id} className="py-3 text-body">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusPill tone="neutral">{sentenceCase(template.classification)}</StatusPill>
                    <span className="text-meta text-ink-muted">{state(template.status)}</span>
                  </div>
                  {template.status !== "approved" && (
                    <ActionButton
                      variant="secondary-sm"
                      className="shrink-0"
                      status={
                        setStatus.variables?.templateId === template.id ? setStatusFeedback.status : "idle"
                      }
                      pendingLabel="Saving…"
                      successLabel="Recorded"
                      disabled={!write.allowed}
                      waitingFor={
                        setStatus.isPending && setStatus.variables?.templateId !== template.id
                          ? "Waiting for the other template to save."
                          : null
                      }
                      onClick={() => setStatusFeedback.run({ templateId: template.id, status: "approved" })}
                    >
                      Registrar approved
                    </ActionButton>
                  )}
                </div>
                <p className="mt-1.5 max-w-prose text-ink">{template.body}</p>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 border-t border-line pt-5">
          <form
            className="max-w-xl space-y-4"
            noValidate
            onSubmit={templateValid.onSubmit(() => {
              register.mutate(
                { classification, body, dlt_ref: dltRef || null },
                {
                  onSuccess: () => {
                    setBody("");
                    setDltRef("");
                  },
                },
              );
            })}
          >
            <h4 className="text-body font-semibold text-ink">Register a template</h4>
            <div className="space-y-4">
              <div>
                <label htmlFor="template-classification" className={FIELD_LABEL}>
                  Template classification
                </label>
                <select
                  id="template-classification"
                  value={classification}
                  disabled={!write.allowed}
                  onChange={(ev) => setClassification(ev.target.value as typeof classification)}
                  className={FIELD}
                >
                  <option value="promotional">Promotional</option>
                  <option value="service">Service</option>
                  <option value="transactional">Transactional</option>
                </select>
              </div>
              <div>
                <label htmlFor="template-dlt-ref" className={FIELD_LABEL}>
                  Registrar template id (optional)
                </label>
                <input
                  id="template-dlt-ref"
                  value={dltRef}
                  disabled={!write.allowed}
                  onChange={(ev) => setDltRef(ev.target.value)}
                  className={`${FIELD} font-mono`}
                />
              </div>
            </div>
            <div>
              <label htmlFor={bodyField.id} className={FIELD_LABEL}>
                Template wording
              </label>
              <textarea
                {...bodyField}
                required
                minLength={10}
                rows={3}
                value={body}
                disabled={!write.allowed}
                onChange={(ev) => setBody(ev.target.value)}
                className={FIELD}
              />
              {/* The error says the same as the hint, so it stands in its place. */}
              {templateValid.error("body") ?? (
                <span className={FIELD_HINT}>The exact wording registered with the registrar.</span>
              )}
            </div>
            <div className="flex justify-end">
              <ActionButton
                type="submit"
                status={registerFeedback.status}
                pendingLabel="Registering…"
                successLabel="Registered"
                disabled={!write.allowed}
              >
                Register template
              </ActionButton>
            </div>
            {register.error && <ProblemNotice error={register.error} />}
          </form>
        </div>
      </Section>

      <DltRegistrationPanel tenantId={tenantId} write={write} />
    </RowParts>
  );
}
