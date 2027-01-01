"use client";

import { useId, useState } from "react";
import { Megaphone, PhoneCall } from "lucide-react";
import Link from "next/link";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { IconTile } from "@/components/console/iconTile";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { FieldMessage, useFormValidation } from "@/components/formValidation";
import { PasswordInput } from "@/components/passwordInput";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
} from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import { useCampaigns } from "@/lib/api/campaigns";
import type { useCreateLeadSource } from "@/lib/api/leadSources";

import { ChoiceCards } from "@/components/console/choiceCards";
import { useOwnWords } from "@/lib/api/ownWords";
import { PickTiles } from "../campaigns/PickTiles";
import { PlaceMark } from "../campaigns/formParts";
import { IssuedSecretNotice, SecretNeverSeen, useIssuedClose, type IssuedSecret } from "./IssuedSecretNotice";
import {
  META_SOURCE,
  PUSH_SOURCES,
  WEBHOOK_KINDS,
  sourceIcon,
  sourceLabel,
  sourceLogo,
  type PushSource,
  type WebhookKind,
} from "./sourceKinds";

const KINDS = [
  { value: "webhook", label: "Website or app form", hint: "Your website, Zoho, Sheets or any app." },
  { value: "meta", label: "Meta Lead Ads", hint: "Facebook and Instagram lead forms." },
  {
    value: "push",
    label: "Portal or CRM",
    // Neutral (G2-9): the portals themselves are the choices inside, so no business is shown
    // another trade's portals as the example.
    hint: "A portal or CRM that sends you enquiries.",
  },
] as const;
type Kind = (typeof KINDS)[number]["value"];

/** Campaigns that may still call somebody who comes now; the server refuses the rest in words. */
const MAY_TAKE_PEOPLE = new Set(["draft", "scheduled", "running", "paused"]);

const FORM_NAMES = { phone: "phone", name: "name" };
/** What Meta calls the two in the answers it hands over (`ingest/recorded.py`). A source told to
 *  read "phone" finds no number in any of them, and every lead is refused. */
const META_NAMES = { phone: "phone_number", name: "full_name" };

/**
 * ADD A LEAD SOURCE: which kind, who calls its people (the "Call new leads" Follow-up, or one
 * campaign), and (rarely) the form's own field names. The success step is the one
 * moment the minted secret exists in plaintext.
 *
 * Every control sits in one `fieldset disabled` for a viewer without `org:manage`, so the
 * form cannot be filled in and discovered inert at the last click.
 */
export function AddSourceDrawer({
  open,
  onClose,
  create,
  createStatus,
  canWrite,
  onFinishMeta,
}: {
  open: boolean;
  /** `addedId`: the source this visit to the drawer made, if it made one. */
  onClose: (addedId?: string) => void;
  create: ReturnType<typeof useCreateLeadSource>;
  /** The add's state from the screen's `useActionFeedback`. */
  createStatus: FeedbackStatus;
  canWrite: boolean;
  /** Opens the new Meta source's set-up: its address is only the first of the things to paste. */
  onFinishMeta: (sourceId: string) => void;
}) {
  const own = useOwnWords();
  const formId = useId();
  const { session, href } = useClientRealm();
  const [kind, setKind] = useState<Kind>("webhook");
  const [webhookKind, setWebhookKind] = useState<WebhookKind>("website_form");
  const [pushKind, setPushKind] = useState<PushSource>("indiamart");
  // Null until typed over: what the form sends is then the kind's own usual names.
  const [phoneTyped, setPhoneField] = useState<string | null>(null);
  const [nameTyped, setNameField] = useState<string | null>(null);
  const [consentField, setConsentField] = useState("");
  const [appSecret, setAppSecret] = useState("");
  // Who calls them: the account's own "Call new …", or one campaign and nobody else (D-1416).
  const [caller, setCaller] = useState<"account" | "campaign">("account");
  const [campaignId, setCampaignId] = useState("");
  const campaigns = useCampaigns(session, open && caller === "campaign");
  const [issued, setIssued] = useState<IssuedSecret | null>(null);
  const [addedId, setAddedId] = useState<string | undefined>(undefined);
  const valid = useFormValidation();
  const appSecretTrack = valid.track("appSecret", "Paste your Meta App Secret.");
  const appSecretErrorId = `${useId()}-app-secret-error`;
  const isMeta = kind === "meta";
  const isPush = kind === "push";
  const usual = isMeta ? META_NAMES : FORM_NAMES;
  const phoneField = phoneTyped ?? usual.phone;
  const nameField = nameTyped ?? usual.name;

  // Its set-up opens over the list next, so the new row does not take the focus.
  const close = (toMetaSetup = false) => {
    setIssued(null);
    // The next source is another form, with its own names for its fields.
    setKind("webhook");
    setPhoneField(null);
    setNameField(null);
    setConsentField("");
    setAppSecret("");
    setCaller("account");
    setCampaignId("");
    create.reset();
    setAddedId(undefined);
    onClose(toMetaSetup ? undefined : addedId);
  };
  const issuedClose = useIssuedClose(issued, () => close(), (sourceId) => {
    close(true);
    onFinishMeta(sourceId);
  });

  const submit = () => {
    // A pushed sender's body is not ours to shape: an empty mapping takes its preset.
    const mapping: Record<string, string> = {};
    if (!isPush) {
      if (phoneField.trim()) mapping.phone = phoneField.trim();
      if (nameField.trim()) mapping.name = nameField.trim();
      if (consentField.trim()) mapping.consent_field = consentField.trim();
    }
    create.mutate(
      {
        source: isMeta ? META_SOURCE : isPush ? pushKind : webhookKind,
        mapping,
        ...(isMeta && appSecret.trim() ? { app_secret: appSecret.trim() } : {}),
        ...(caller === "campaign" ? { campaign_id: campaignId } : {}),
      },
      {
        onSuccess: (made) => {
          setAddedId(made.id);
          setIssued({
            secret: made.secret,
            header: made.secret_header,
            path: made.ingest_path,
            expiresAt: null,
            pushPath: made.push_path ?? null,
            source: made.source,
            metaId: made.source === META_SOURCE ? made.id : undefined,
          });
          setAppSecret("");
        },
      },
    );
  };

  return (
    <Drawer
      open={open}
      onClose={issuedClose.close}
      // The secret is in the answer and is shown once, so this waits for it.
      busy={create.isPending}
      title={issued ? "Source added" : "Add a source"}
      footer={
        issued ? (
          issuedClose.footer
        ) : (
          <>
            {/* By the button just pressed: at the top of the drawer it was a screen away. */}
            {create.error != null && (
              <div className="basis-full">
                <ProblemNotice error={create.error} />
                <SecretNeverSeen error={create.error}>
                  <span className="block">In your list now? Issue it a new {isPush ? "address" : "secret"} there.</span>
                  <span className="block">Adding it again makes a second one.</span>
                </SecretNeverSeen>
              </div>
            )}
            <ActionButton variant="secondary" onClick={() => close()} disabled={create.isPending}>
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              form={formId}
              status={createStatus}
              successLabel="Added"
              // A refusal for who they are is not cured by pressing again.
              disabled={!canWrite || (caller === "campaign" && campaignId === "") || (create.error instanceof ApiProblem && create.error.status === 403)}
            >
              Save source
            </ActionButton>
          </>
        )
      }
    >
      {issued ? (
        <IssuedSecretNotice issued={issued} onCopied={issuedClose.onCopied} />
      ) : (
        <form id={formId} noValidate onSubmit={valid.onSubmit(submit)}>
          <fieldset disabled={!canWrite} className="m-0 space-y-5 border-0 p-0">
            <ChoiceCards
              legend={`Where ${own.people} come from`}
              legendClassName={FIELD_LABEL}
              name={`${formId}-kind`}
              value={kind}
              options={KINDS.map((option) => ({
                ...option,
                label: (
                  <span className="flex items-center gap-3">
                    <IconTile service={sourceLogo(option.value)} icon={sourceIcon(option.value)} />
                    {option.label}
                  </span>
                ),
              }))}
              onChange={setKind}
            />

            {isPush && (
              <label className="block">
                <span className={FIELD_LABEL}>Which one</span>
                <select
                  aria-label="Portal or CRM"
                  value={pushKind}
                  onChange={(e) => setPushKind(e.target.value as PushSource)}
                  className={`${FIELD} block`}
                >
                  {PUSH_SOURCES.map((option) => (
                    <option key={option} value={option}>
                      {sourceLabel(option)}
                    </option>
                  ))}
                </select>
                <span className={FIELD_HINT}>You get one address to paste. Fields are read for you.</span>
              </label>
            )}

            {!isMeta && !isPush && (
              <label className="block">
                <span className={FIELD_LABEL}>What sends them</span>
                <span className="mt-1 flex items-center gap-2">
                  {sourceLogo(webhookKind) ? <ServiceLogo service={sourceLogo(webhookKind)} className="h-5 w-5" /> : null}
                  <select
                    aria-label="Kind of source"
                    value={webhookKind}
                    onChange={(e) => setWebhookKind(e.target.value as WebhookKind)}
                    className={`${FIELD} mt-0 block`}
                  >
                    {WEBHOOK_KINDS.map((option) => (
                      <option key={option} value={option}>
                        {sourceLabel(option)}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
            )}

            {isMeta && (
              <div className="text-meta text-ink-muted">
                <span className={FIELD_LABEL}>Your Meta app&apos;s App Secret</span>
                <PasswordInput
                  inputRef={appSecretTrack.ref}
                  onInput={appSecretTrack.onInput}
                  required
                  aria-label="Meta App Secret"
                  aria-invalid={valid.message("appSecret") ? true : undefined}
                  aria-describedby={valid.message("appSecret") ? appSecretErrorId : undefined}
                  reveals="app secret"
                  value={appSecret}
                  onChange={(e) => setAppSecret(e.target.value)}
                  wrapperClassName="mt-1 block w-full"
                  className={`${FIELD} mt-0 font-mono`}
                />
                {valid.message("appSecret") ? (
                  <FieldMessage id={appSecretErrorId}>{valid.message("appSecret")}</FieldMessage>
                ) : null}
                <span className={FIELD_HINT}>
                  In Meta: App settings → Basic.
                </span>
              </div>
            )}

            {isMeta && (
              /* Not in the fold with the other names: with no such question every lead of the ad is
                 saved and none is called, and nothing on the way there would have said so. */
              <label className="block">
                <span className={FIELD_LABEL}>Consent question&rsquo;s name in your form</span>
                <input
                  value={consentField}
                  onChange={(e) => setConsentField(e.target.value)}
                  placeholder="consent_to_call"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${FIELD} block font-mono`}
                />
                <span className={FIELD_HINT}>Without it, people are saved but never called.</span>
              </label>
            )}

            <PickTiles
              legend="Who calls them?"
              name={`${formId}-caller`}
              value={caller}
              onChange={setCaller}
              options={[
                {
                  value: "account",
                  label: `Call new ${own.people}`,
                  mark: <PlaceMark place="green" icon={PhoneCall} />,
                  hint: "For a form about your whole business.",
                },
                {
                  value: "campaign",
                  label: "One campaign",
                  mark: <PlaceMark place="rose" icon={Megaphone} />,
                  hint: "For a form about one offer. Nobody else calls them.",
                },
              ]}
            />
            {caller === "campaign" ? (
              campaigns.isError ? (
                <ProblemNotice what="Your campaigns did not load." error={campaigns.error} onRetry={() => void campaigns.refetch()} />
              ) : (
                <label className="block">
                  <span className={FIELD_LABEL}>Campaign</span>
                  <select className={FIELD} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                    {campaigns.isPending ? (
                      <option value="">Loading</option>
                    ) : (
                      <>
                        <option value="">
                          {campaigns.data.some((each) => MAY_TAKE_PEOPLE.has(each.status)) ? "Choose one" : "You have no campaign for this yet"}
                        </option>
                        {campaigns.data
                          .filter((each) => MAY_TAKE_PEOPLE.has(each.status))
                          .map((each) => (
                            <option key={each.id} value={each.id}>
                              {each.name}
                            </option>
                          ))}
                      </>
                    )}
                  </select>
                  <span className={FIELD_HINT}>Paused: they wait. Ended: “Call new {own.people}” takes them.</span>
                </label>
              )
            ) : null}

            {/* Consent is not a formality on this path: a lead that does not affirm it is
                saved and never dialled (FLOWS §4). The sentence stays visible. */}
            <div className="text-meta text-ink-muted">
              <p hidden={caller === "campaign"}>
                Your{" "}
                <Link href={href(`/c/${session.orgSlug}/follow-ups`)} className="font-emphasis text-brand-strong hover:underline">
                  Call new {own.people}
                </Link>{" "}
                Follow-up calls them.
              </p>
              {isPush ? (
                <>
                  <p>Enquiries sent to you are called within seven days.</p>
                  <p>People from a bought list are saved, not called.</p>
                </>
              ) : (
                <p>People who don&apos;t agree to calls are never called.</p>
              )}
            </div>
            {isPush ? null : (
            <Disclosure
              variant="inline"
              headingLevel={3}
              title="Your form's field names"
              subtitle={`Phone: ${phoneField || "as sent"} · Name: ${nameField || "as sent"}${isMeta ? "" : ` · Consent: ${consentField || "none"}`}`}
            >
              <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <legend className="sr-only">What your form calls each field (leave blank to send ours)</legend>
                <label className="block min-w-0">
                  <span className={FIELD_LABEL}>Phone</span>
                  <input
                    value={phoneField}
                    onChange={(e) => setPhoneField(e.target.value)}
                    aria-label="Your form's phone field name"
                    placeholder="phone_number"
                    className={`${FIELD} font-mono`}
                  />
                </label>
                <label className="block min-w-0">
                  <span className={FIELD_LABEL}>Name</span>
                  <input
                    value={nameField}
                    onChange={(e) => setNameField(e.target.value)}
                    aria-label="Your form's name field name"
                    placeholder="full_name"
                    className={`${FIELD} font-mono`}
                  />
                </label>
                {isMeta ? null : (
                  <label className="block min-w-0">
                    <span className={FIELD_LABEL}>Consent (optional)</span>
                    <input
                      value={consentField}
                      onChange={(e) => setConsentField(e.target.value)}
                      aria-label="Your form's consent field name"
                      placeholder="consent_to_call"
                      className={`${FIELD} font-mono`}
                    />
                  </label>
                )}
              </fieldset>
            </Disclosure>
            )}
          </fieldset>
        </form>
      )}
    </Drawer>
  );
}
