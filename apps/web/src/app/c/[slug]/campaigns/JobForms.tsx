"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { LightBand, LightTile } from "@/components/console/lightCards";
import { FIELD, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import type { CampaignProgress } from "@/lib/api/campaigns";
import { useCampaigns } from "@/lib/api/campaigns";
import { useOwnAccess } from "@/lib/api/hooks";
import { useLeadCalling } from "@/lib/api/leadCalling";
import { useLinkSource, useLinkedForms, useUnlinkSource, type LinkedForm } from "@/lib/api/linkedForms";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { serverNow } from "@/lib/serverClock";

import { sinceWords } from "../agents/rosterWords";
import { FormFieldsDrawer, NewAddressDrawer } from "./FormDrawers";
import { LinkFormDrawer } from "./LinkFormDrawer";
import { FormMark, formName } from "./formParts";

/**
 * THE FORMS LINKED TO THIS CAMPAIGN (D-1416): whoever fills one in joins it and is called. Not shown
 * on a campaign that can take none and has none.
 */
export function JobForms({ campaignId, status }: { campaignId: string; status: CampaignProgress["status"] }) {
  const { session } = useClientRealm();
  const held = useLinkedForms(session, campaignId);
  const change = useOwnAccess(session, "org:manage", "link a form");
  const [adding, setAdding] = useState(false);
  if (held.isPending) return <Skeleton rows={1} label="Loading your linked forms" />;
  if (held.isError) return <ProblemNotice what="Your linked forms did not load." error={held.error} onRetry={() => void held.refetch()} />;
  const { forms, refusal } = held.data;
  if (refusal && forms.length === 0) return null;
  return (
    <LightBand light="sea">
      <LightTile className="gap-1 pb-1.5!">
        <section aria-labelledby="job-forms">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id="job-forms" className="text-body font-semibold text-ink">
                Linked forms
              </h3>
              <p className="text-meta text-ink-muted">{refusal ?? "Fill one in, get a call."}</p>
            </div>
            <button
              type="button"
              className={`${SECONDARY_BUTTON_SM} shrink-0`}
              disabled={!change.allowed || refusal !== null}
              title={refusal ?? change.reason ?? undefined}
              onClick={() => setAdding(true)}
            >
              <Plus aria-hidden className="size-3.5" />
              Link a form
            </button>
          </div>
          {forms.length > 0 ? (
            <ul aria-label="Linked forms" className="mt-1 divide-y divide-line">
              {forms.map((form) => (
                <FormRow key={form.id} form={form} campaignId={campaignId} status={status} canChange={change.allowed} refusal={change.reason ?? undefined} />
              ))}
            </ul>
          ) : (
            <div className="pb-2" />
          )}
        </section>
      </LightTile>
      {adding ? <LinkFormDrawer campaignId={campaignId} onClose={() => setAdding(false)} /> : null}
    </LightBand>
  );
}

const people = (count: number) => (count === 1 ? "1 person" : `${formatCount(count)} people`);

/** What is worth saying of a form beyond its counts, each only while it is so. */
export function formNotes(form: LinkedForm, status: CampaignProgress["status"]): string[] {
  const calling = status === "running";
  return [
    form.waiting_for_a_day > 0
      ? `${people(form.waiting_for_a_day)} ${form.waiting_for_a_day === 1 ? "waits" : "wait"} for the next days: it has had its ${formatCount(form.daily_limit)} new people for today.`
      : null,
    !calling && form.waiting > 0 ? `${people(form.waiting)} ${form.waiting === 1 ? "waits" : "wait"} until it calls.` : null,
  ].filter((note) => note !== null);
}

type Doing = "fields" | "address" | "move" | "unlink";

function FormRow({
  form,
  campaignId,
  status,
  canChange,
  refusal,
}: {
  form: LinkedForm;
  campaignId: string;
  status: CampaignProgress["status"];
  canChange: boolean;
  refusal: string | undefined;
}) {
  const { session, href } = useClientRealm();
  const [doing, setDoing] = useState<Doing | null>(null);
  const name = formName(form);
  const closed = { disabled: !canChange, hint: canChange ? undefined : refusal };
  const items: RowMenuItem[] = [
    ...(form.fields.length > 0 ? [{ id: "fields", label: "Change what it reads", onSelect: () => setDoing("fields"), ...closed }] : []),
    ...(form.kind === "website" ? [{ id: "address", label: "Get a new address", onSelect: () => setDoing("address"), ...closed }] : []),
    { id: "move", label: "Move to another campaign", onSelect: () => setDoing("move"), ...closed },
    { id: "unlink", label: "Unlink", tone: "danger" as const, separated: true, onSelect: () => setDoing("unlink"), ...closed },
  ];
  const close = () => setDoing(null);
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <FormMark kind={form.kind} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-semibold text-ink">{name}</p>
          <FormState form={form} />
        </div>
        <div className="shrink-0 text-right">
          <p className="text-heading leading-tight tabular-nums text-ink">{formatCount(form.entries)}</p>
          <p className="text-meta tabular-nums text-ink-muted">{formatCount(form.entries_today)} today</p>
        </div>
        <RowMenu label={name} items={items} />
      </div>
      {form.problem ? (
        <p role="alert" className="mt-1.5 text-meta text-danger sm:pl-13">
          {form.problem}
        </p>
      ) : null}
      {formNotes(form, status).map((note) => (
        <p key={note} className="mt-1.5 text-meta text-ink-muted sm:pl-13">
          {note}
        </p>
      ))}
      {form.late > 0 ? (
        <p className="mt-1.5 text-meta text-ink-muted sm:pl-13">
          Too late to call {people(form.late)}.{" "}
          <Link href={href(`/c/${session.orgSlug}/attention`)} className="font-emphasis text-brand-strong hover:underline">
            See who
          </Link>
        </p>
      ) : null}
      {doing === "fields" ? <FormFieldsDrawer form={form} onClose={close} /> : null}
      {doing === "address" ? <NewAddressDrawer form={form} onClose={close} /> : null}
      {doing === "move" ? <MoveForm campaignId={campaignId} form={form} onClose={close} /> : null}
      {doing === "unlink" ? <UnlinkForm campaignId={campaignId} form={form} onClose={close} /> : null}
    </li>
  );
}

/** When it last brought somebody, or why it does not. */
function FormState({ form }: { form: LinkedForm }) {
  const [dot, words] = !form.active
    ? ["bg-ink-faint", "Switched off"]
    : form.problem
      ? ["bg-danger", "Not reading"]
      : form.last_entry_at
        ? ["bg-brand", sinceWords(form.last_entry_at, serverNow())]
        : ["bg-ink-faint", "Nobody yet"];
  return (
    <p className="flex items-center gap-1.5 text-meta text-ink-muted">
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot}`} />
      <span className="truncate">{words}</span>
    </p>
  );
}

/** Who calls the people a form brings once this campaign does not. */
export function CalledInstead() {
  const { session } = useClientRealm();
  const own = useOwnWords();
  const followUp = useLeadCalling(session).data?.new_leads_follow_up;
  const taker = `“${followUp?.name ?? `Call new ${own.people}`}”`;
  return (
    <span className="block">
      {followUp && followUp.status !== "live"
        ? `${taker} is ${followUp.status === "paused" ? "paused" : "off"}, so whoever fills it in from now on is saved and not called.`
        : `${taker} calls whoever fills it in from now on.`}
    </span>
  );
}

function UnlinkForm({ campaignId, form, onClose }: { campaignId: string; form: LinkedForm; onClose: () => void }) {
  const { session } = useClientRealm();
  const unlink = useUnlinkSource(session, campaignId);
  const unlinking = useActionFeedback(unlink, { errorDisplay: "inline", successToast: "Form unlinked" });
  return (
    <ConfirmDialog
      title={`Unlink ${formName(form)}?`}
      confirmLabel="Unlink"
      pendingLabel="Unlinking"
      status={unlinking.status}
      error={unlink.error}
      onCancel={onClose}
      onConfirm={() => unlink.mutate(form.id, { onSuccess: onClose })}
    >
      <CalledInstead />
      {form.waiting > 0 ? (
        <span className="block">
          {people(form.waiting)} it brought {form.waiting === 1 ? "stays" : "stay"} on this campaign.
        </span>
      ) : null}
    </ConfirmDialog>
  );
}

/** Campaigns that may be calling somebody who comes now. The server refuses the rest in words. */
const MAY_TAKE = new Set(["draft", "scheduled", "running", "paused"]);

function MoveForm({ campaignId, form, onClose }: { campaignId: string; form: LinkedForm; onClose: () => void }) {
  const { session } = useClientRealm();
  const campaigns = useCampaigns(session);
  const link = useLinkSource(session, campaignId);
  const moving = useActionFeedback(link, { errorDisplay: "inline", successToast: "Form moved" });
  const [to, setTo] = useState("");
  return (
    <ConfirmDialog
      title={`Move ${formName(form)}`}
      confirmLabel="Move it"
      pendingLabel="Moving"
      tone="primary"
      status={moving.status}
      error={link.error}
      confirmDisabled={to === ""}
      onCancel={onClose}
      onConfirm={() => link.mutate({ sourceId: form.id, to }, { onSuccess: onClose })}
    >
      {campaigns.isPending ? (
        <Skeleton rows={1} label="Loading your campaigns" />
      ) : campaigns.isError ? (
        <ProblemNotice what="Your campaigns did not load." error={campaigns.error} onRetry={() => void campaigns.refetch()} />
      ) : campaigns.data.every((each) => each.id === campaignId || !MAY_TAKE.has(each.status)) ? (
        <p>You have no other campaign to move it to.</p>
      ) : (
        <label className="block">
          <span className={FIELD_LABEL}>To which campaign</span>
          <select className={FIELD} value={to} onChange={(event) => setTo(event.target.value)}>
            <option value="">Choose one</option>
            {campaigns.data
              .filter((each) => each.id !== campaignId && MAY_TAKE.has(each.status))
              .map((each) => (
                <option key={each.id} value={each.id}>
                  {each.name}
                </option>
              ))}
          </select>
        </label>
      )}
    </ConfirmDialog>
  );
}
