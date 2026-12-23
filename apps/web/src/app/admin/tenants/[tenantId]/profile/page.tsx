"use client";

import { use, useState } from "react";
import { Lock } from "lucide-react";

import { SavedNote } from "@/components/admin/kit";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  FIELD_INLINE,
  MonoValue,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
} from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  EDIT_FIELD_COPY,
  useEditTenant,
  useTenantProfile,
  type EditTenantIn,
  type EditTenantOut,
} from "@/lib/api/tenantProfile";
import { useBusinessTypeLabel } from "@/lib/businessTypes";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { useAdminAccess } from "@/app/admin/access";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { BusinessProfileSummary } from "./BusinessProfileSummary";
import { BusinessTypeMoved } from "./BusinessTypeMoved";

/**
 * Correcting a client's business record — everything about it except the slug (D-546).
 *
 * `PATCH /v1/admin/tenants/{id}` shipped with D-538 and had no caller: an operator who
 * mistyped a client's name at signup, or whose client changed their contact address, had
 * no way to fix either. The route, its per-field audit rows and its notice to the replaced
 * address were all reachable by curl and by nothing on a screen.
 *
 * ## WHAT IS EDITABLE, AND WHY IT IS THREE FIELDS AND NOT FIVE
 *
 * The founder's decision was "everything except the slug", taken to the COLUMN LIST rather
 * than to a wish-list: `service.EDITABLE_TENANT_FIELDS` records what walking
 * `Organization` found. There is no `phone` and no `language` column on `organizations` —
 * the business's facts live in its business profile (shown below) and its numbers in
 * `campaign_numbers`, and
 * the language a client is served in is per-AGENT (`agents.language_primary`), because a
 * clinic may answer in Telugu and call out in English. Everything else on the row already
 * has its own screen and its own permission.
 *
 * ## THE SLUG IS SHOWN AND CANNOT BE CHANGED
 *
 * Rendered, greyed, with the reason beside it. A field an operator cannot find is a field
 * they will ring somebody about; "it is in every URL your client has bookmarked" is the
 * answer, and a database trigger enforces it regardless of what this screen offers.
 *
 * ## THE ADDRESS TAKES A CONFIRMATION AND THE OTHER TWO DO NOT
 *
 * `billing_email` is not a sign-in identity — nobody gains access by moving it — but it IS
 * the channel every notice this account is owed is addressed from, and an unattended
 * console redirecting a business's mail is what the ceremony is for. A name or a vertical
 * redirects nothing and is corrected by typing the right value again.
 */
export default function TenantProfilePage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = use(params);
  const profile = useTenantProfile(tenantId);
  const edit = useEditTenant(tenantId);
  const write = useAdminAccess("admin:tenants", "correct a client's business record");

  /*
   * ONE CLIENT'S OWN RECORD, DECLARED TO THE SCREEN ASSISTANT.
   *
   * NO FIELDS AND NO ADDRESS. The assistant can say what the vertical decides and why the
   * slug is frozen; it may not put a value into a form whose Save re-points where a
   * business's invoices and closure notice are delivered. The billing address is not
   * declared as a FACT either — it is this client's own contact detail, it is redacted out
   * of the audit summary for the same reason, and the operator is looking straight at it.
   */
  useCopilotSurface({
    route: "/admin/tenants/{id}/profile",
    title: "Business details",
    realm: "admin",
    fields: [],
    facts: profile.data
      ? [
          { key: "tenant_id", label: "Tenant id", value: tenantId },
          { key: "client", label: "Client", value: profile.data.name },
          { key: "slug", label: "Slug (frozen — it is in the client's URLs)", value: profile.data.slug },
          { key: "status", label: "Account status", value: profile.data.status },
          {
            key: "vertical_template",
            label: "Vertical template",
            value: profile.data.vertical_template ?? "none",
          },
          {
            key: "has_notice_address",
            label: "Is a notice address on file (the address itself is not sent)",
            value: profile.data.billing_email ? "yes" : "no",
          },
          {
            key: "may_edit",
            label: "May this operator correct the record",
            value: write.allowed ? "yes" : "no",
          },
        ]
      : [
          {
            key: "client",
            label: "This client",
            value: profile.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  if (profile.isLoading)
    return (
      <Panel>
        <Skeleton rows={5} />
      </Panel>
    );
  // §52: a form pre-filled from a read that failed is a form that saves a guess over a
  // real value. A refusal, never a blank field that looks like an empty one.
  // A re-read that failed over an answer we have keeps the form and what is typed in it.
  if (profile.error && !profile.data)
    return (
      <Panel>
        <ProblemNotice what="The business details did not load." error={profile.error} onRetry={() => profile.refetch()} />
      </Panel>
    );
  if (!profile.data)
    return (
      <Panel>
        <EmptyState message="Client not found" />
      </Panel>
    );

  return (
    <PageStack>
      <PageTop summary="The client's own record." />
      {profile.error ? (
        <Panel>
          <ProblemNotice what="The business details did not refresh." error={profile.error} onRetry={() => profile.refetch()} />
        </Panel>
      ) : null}

      <PageColumns side={<BusinessProfileSummary tenantId={tenantId} slug={profile.data.slug} />}>
      <EditForm
        key={`${profile.data.name}|${profile.data.billing_email ?? ""}|${profile.data.vertical_template ?? ""}`}
        profile={profile.data}
        edit={edit}
        write={write}
      />
      </PageColumns>
    </PageStack>
  );
}

/**
 * Is this dropdown value one the server said it would accept?
 *
 * A type predicate rather than a cast: the empty string is the "Not set" sentinel for an
 * account that has no vertical yet, and every other value has to be a member of
 * `profile.verticals` — which `TenantProfileOut` derives from the PATCH's own `Literal`.
 */
function isOfferedVertical(
  value: string,
  offered: string[],
): value is NonNullable<EditTenantIn["vertical_template"]> {
  return value !== "" && offered.includes(value);
}

function EditForm({
  profile,
  edit,
  write,
}: {
  profile: NonNullable<ReturnType<typeof useTenantProfile>["data"]>;
  edit: ReturnType<typeof useEditTenant>;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const editFeedback = useActionFeedback(edit, { errorDisplay: "inline" });
  const businessTypeLabel = useBusinessTypeLabel();
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.billing_email ?? "");
  const [vertical, setVertical] = useState(profile.vertical_template ?? "");
  const [typed, setTyped] = useState("");

  const nameChanged = name.trim() !== profile.name;
  // Compared TRIMMED against the stored value, so re-saving the same address with a stray
  // space is not treated as a channel change and does not demand a confirmation.
  const emailChanged = email.trim() !== (profile.billing_email ?? "");
  const verticalChanged = vertical !== (profile.vertical_template ?? "");
  const changed = nameChanged || emailChanged || verticalChanged;
  useUnsavedGuard(changed);

  // The API refuses these before it writes; the screen refuses first so an operator is told
  // before the click rather than after. The server is still the enforcement in both cases.
  const nameTooShort = nameChanged && name.trim().length < 2;
  // Deliberately the loosest possible shape check rather than a re-implementation of
  // RFC 5322: `EmailStr` on the server is the authority, and a browser-side regex that is
  // stricter than the server's parser refuses addresses that are perfectly valid.
  const emailMalformed = emailChanged && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  // An address can be CORRECTED but not REMOVED here: clearing it would leave the account
  // with no channel of record, and `notify_account_closed` then alerts
  // `account_notice_no_channel` when it has a closure notice to deliver and nowhere to
  // send it. Removing the last channel is not a correction and has no screen.
  const emailCleared = emailChanged && email.trim() === "";
  const confirmMissing = emailChanged && !confirmationMatches(typed, "CHANGE ADDRESS");
  const blocked =
    !changed || nameTooShort || emailMalformed || emailCleared || confirmMissing;

  const refusal = nameTooShort
    ? "A business name needs at least two characters."
    : emailCleared
      ? "It would have nowhere to send its notices. Correct the address instead of clearing it."
      : emailMalformed
        ? "That does not look like an email address."
        : confirmMissing
          ? "Type CHANGE ADDRESS above to confirm before this can be applied."
          : null;

  return (
    <Section panel headingLevel={3} title="The client's record">
      <div className="space-y-4">
      <form
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // ONLY the fields that MOVED. The server compares again and returns what it
          // actually changed, but sending an unchanged address would demand a confirmation
          // header for a change nobody made.
          const body: EditTenantIn = {};
          if (nameChanged) body.name = name.trim();
          if (emailChanged) body.billing_email = email.trim();
          // NARROWED BY A PREDICATE, never asserted. `isOfferedVertical` checks the value
          // against the list the SERVER sent, which the API derives from the same `Literal`
          // the PATCH validates against — so the type and the check are the same fact. An
          // `as` here would be an instruction to stop checking exactly that.
          if (verticalChanged && isOfferedVertical(vertical, profile.verticals)) {
            body.vertical_template = vertical;
          }
          edit.mutate(body);
        }}
      >
        <RestrictionNote reason={write.reason} />

        <SettingRows className="border-b border-line">
          <SettingRow
            label={EDIT_FIELD_COPY.name.label}
            htmlFor="tenant-name"
            hint={EDIT_FIELD_COPY.name.hint}
            info={EDIT_FIELD_COPY.name.more}
            control={
              <input
                id="tenant-name"
                value={name}
                maxLength={200}
                disabled={!write.allowed}
                onChange={(event) => {
                  setName(event.target.value);
                  resetIfSettled(edit);
                }}
                className={`${FIELD_INLINE} w-full sm:w-72`}
              />
            }
          />
          {/* Rendered, greyed, with the reason: a field an operator cannot find is a field
              they ring somebody about. A database trigger enforces it regardless. */}
          <SettingRow
            label="Web address"
            hint="Fixed: it is in every saved link."
            info="A new one needs a new account."
            // In the fields' column: a value on its own stands beside its name instead.
            control={
              <span className="inline-flex w-full items-center gap-2 sm:w-72">
                <Lock className="h-3.5 w-3.5 text-ink-muted" aria-hidden />
                <MonoValue>{`/c/${profile.slug}`}</MonoValue>
              </span>
            }
          />
          <SettingRow
            label={EDIT_FIELD_COPY.billing_email.label}
            htmlFor="tenant-billing-email"
            hint={EDIT_FIELD_COPY.billing_email.hint}
            info={EDIT_FIELD_COPY.billing_email.more}
            control={
              <input
                id="tenant-billing-email"
                type="email"
                value={email}
                maxLength={254}
                disabled={!write.allowed}
                onChange={(event) => {
                  setEmail(event.target.value);
                  // The phrase was typed for the address that stood here then.
                  setTyped("");
                  resetIfSettled(edit);
                }}
                className={`${FIELD_INLINE} w-full sm:w-72`}
              />
            }
          />
          {/* Under the address it is about, not after the rows that follow it. */}
          {emailChanged && (
            <div className="py-3.5">
              <TypedConfirmation
                phrase="CHANGE ADDRESS"
                placeholder=""
                hint={`For ${profile.name}. Invoices, alerts and closure notices go here; the old address is told.`}
                value={typed}
                onChange={(value) => {
                  setTyped(value);
                  resetIfSettled(edit);
                }}
                disabled={!write.allowed}
              />
            </div>
          )}
          <SettingRow
            label={EDIT_FIELD_COPY.vertical_template.label}
            htmlFor="tenant-vertical"
            hint={EDIT_FIELD_COPY.vertical_template.hint}
            info={EDIT_FIELD_COPY.vertical_template.more}
            control={
              <select
                id="tenant-vertical"
                value={vertical}
                disabled={!write.allowed}
                onChange={(event) => {
                  setVertical(event.target.value);
                  resetIfSettled(edit);
                }}
                className={`${FIELD_INLINE} w-full sm:w-72`}
              >
                {/* The options come from the API, not from a list retyped here: a vertical
                    added to the server's list appears without an edit. */}
                {profile.vertical_template == null && <option value="">Not set</option>}
                {profile.verticals.map((choice) => (
                  <option key={choice} value={choice}>
                    {businessTypeLabel(choice) || choice}
                  </option>
                ))}
              </select>
            }
          />
        </SettingRows>

        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            type="submit"
            status={editFeedback.status}
            pendingLabel="Saving…"
            successLabel="Saved"
            disabled={blocked || !write.allowed}
          >
            Save changes
          </ActionButton>
          {refusal != null && (
            <span className="text-meta text-warn">{refusal}</span>
          )}
        </div>
      </form>

      {edit.error != null && <ProblemNotice error={edit.error} />}
      {edit.data != null && <Receipt saved={edit.data} />}
      {/* Still to do, so it stands outside the receipt, under its own heading. */}
      {edit.data?.changed.includes("vertical_template") && edit.variables?.vertical_template && (
        <div className="border-t border-line pt-4 text-body text-ink">
          <h4 className="font-semibold text-ink">Its campaigns and lines</h4>
          <BusinessTypeMoved tenantId={profile.tenant_id} vertical={edit.variables.vertical_template} />
        </div>
      )}
      </div>
    </Section>
  );
}

/** A saved field inside a sentence; the address's own label is a sentence of its own. */
function savedName(field: string): string {
  if (field === "billing_email") return "address for notices";
  const label = EDIT_FIELD_COPY[field as keyof EditTenantIn]?.label ?? field;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** What was saved, and what a new notice address did to the old one. */
function Receipt({ saved }: { saved: EditTenantOut }) {
  if (saved.changed.length === 0)
    return <p className="text-meta text-ink-muted">Nothing changed. These values were already on file.</p>;
  const moved = saved.changed.includes("billing_email");
  const waiting = saved.pending_notices_retargeted;
  const names = saved.changed.map(savedName);
  return (
    <div className="space-y-1">
      <SavedNote>Saved: {names.join(", ")}.</SavedNote>
      {moved && (
        <p className="text-body text-ink">The previous address has been told, and can object.</p>
      )}
      {/* Notices already queued follow the address, because the worker reads it when it delivers:
          kept on purpose, and never silently. */}
      {waiting > 0 && (
        <p className="text-body text-ink">
          {waiting} {waiting === 1 ? "notice was" : "notices were"} already queued. {waiting === 1 ? "It" : "They"} will
          be delivered to the new address.
        </p>
      )}
    </div>
  );
}
