"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type Ref } from "react";
import { Building2 } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { CHOICE_CARD, CHOICE_OFF, CHOICE_ON } from "@/components/console/choiceCard";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { FieldMessage, useFormValidation } from "@/components/formValidation";
import { sentenceCase } from "@/components/admin/kit";
import { Section } from "@/components/console/section";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  MonoValue,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
} from "@/components/ui";
import { Refused } from "@/components/admin/readFailure";
import { FormEnd } from "@/components/admin/writeEnd";
import { useAdminAccess } from "@/app/admin/access";
import { useCreateTenant, useTenant, useTenants, type CreateOrgIn } from "@/lib/api/admin";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";
import { previewSlug, slugIsDerivable } from "@/lib/api/signup";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useBusinessTypes } from "@/lib/businessTypes";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { NextSteps } from "./NextSteps";
import { ownerPhone, ownerPhoneProblem, refusalReason, type OwnerDetails } from "./shared";

const SLUG_REFUSAL_ID = "new-client-slug-refusal";
const PHONE_PROBLEM_ID = "new-client-owner-phone-problem";

/**
 * Whether the client whose answer was lost was made: looked up by the address it was sent with. A
 * second press would be refused as "taken", and another address would make the business twice.
 */
function WentThrough({ slug, sentAt }: { slug: string; sentAt: number }) {
  const found = useTenants({ q: slug });
  if (found.isError && !found.data) {
    return <ProblemNotice what="We could not check whether it was made." error={found.error} onRetry={() => void found.refetch()} />;
  }
  if (!found.data || found.isPlaceholderData) return null;
  // The two clocks may differ by a little; a client of that address from another day is not this one.
  const made = found.data.rows.find(
    (row) => row.slug === slug.toLowerCase() && (!row.created_at || Date.parse(row.created_at) > sentAt - 10 * 60_000),
  );
  return made ? (
    <NoticeBox
      tone="ok"
      role="status"
      title={`It went through. ${made.name} is made and its owner invited.`}
      action={
        <Link href={`/admin/tenants/${made.id}`} className={SECONDARY_BUTTON}>
          Open client
        </Link>
      }
    />
  ) : (
    <p role="status" className="text-meta text-ink-muted">
      No client has this address yet, so you can create it again.
    </p>
  );
}

/** The client the steps are for, in the address: Back from any of the steps comes to them again. */
const MADE = "made";
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const showMade = (id: string | null) =>
  window.history.replaceState(null, "", `${window.location.pathname}${id ? `?${MADE}=${id}` : ""}`);

export function NewClientScreen() {
  const asked = useSearchParams()?.get(MADE) ?? null;
  const [arrivedFor, setArrivedFor] = useState(asked && ID.test(asked) ? asked : null);
  // The menu's own "New client" leads here without it, for the next one.
  if (arrivedFor !== null && asked === arrivedFor) {
    return (
      <MadeClient
        id={arrivedFor}
        onAnother={() => {
          setArrivedFor(null);
          showMade(null);
        }}
      />
    );
  }
  return <NewClientForm asked={asked} />;
}

function MadeActions({ id, onAnother, open }: { id: string; onAnother: () => void; open?: Ref<HTMLAnchorElement> }) {
  return (
    <>
      <button type="button" className={SECONDARY_BUTTON} onClick={onAnother}>
        Add another client
      </button>
      <Link ref={open} href={`/admin/tenants/${id}`} className={PRIMARY_BUTTON}>
        Open client
      </Link>
    </>
  );
}

const BACK_TO_CLIENTS = { href: "/admin", label: "All clients" };

/** The steps for a client made a moment ago, on the way back from one of them or after a reload. */
function MadeClient({ id, onAnother }: { id: string; onAnother: () => void }) {
  const client = useTenant(id);
  return (
    <PageStack>
      <PageTop
        summary={client.data ? <b>{client.data.name} is ready.</b> : null}
        back={BACK_TO_CLIENTS}
        actions={<MadeActions id={id} onAnother={onAnother} />}
      />
      {client.data ? (
        <NextSteps created={client.data} />
      ) : (
        <Panel>
          {client.error ? (
            <ProblemNotice what="This client did not load." error={client.error} onRetry={() => void client.refetch()} />
          ) : (
            <Skeleton rows={6} />
          )}
        </Panel>
      )}
    </PageStack>
  );
}

/**
 * New client: the operator enters the minimum (D-695) — the business's name and web
 * address, its type, and who the owner is — then sends the owner their invite. The owner
 * fills in the business itself (hours, address, services, people) in their own guided
 * setup after they join; an operator can help through view-as.
 *
 * Primary job: create the account and get the owner in.
 */
function NewClientForm({ asked }: { asked: string | null }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [vertical, setVertical] = useState<CreateOrgIn["vertical_template"] | null>(null);
  const businessTypes = useBusinessTypes();
  const typeChoices = businessTypes.data?.choices;
  const [owner, setOwner] = useState<OwnerDetails>({ name: "", email: "", phone: "" });
  const [created, setCreated] = useState<{ id: string; name: string; slug: string; status: string; email: string } | null>(null);
  const write = useAdminAccess("admin:tenants", "add a client");
  const firstType = useRef<HTMLInputElement>(null);
  const openClient = useRef<HTMLAnchorElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const phoneBox = useRef<HTMLInputElement>(null);
  const draft = vertical !== null || [name, slug, owner.name, owner.email, owner.phone].some((typed) => typed.trim() !== "");
  useUnsavedGuard(created === null && draft);
  // The form it replaces was longer, so the page is left scrolled past its own title and button.
  useEffect(() => {
    if (created === null) return;
    openClient.current?.scrollIntoView?.({ block: "center" });
    result.current?.focus({ preventScroll: true });
  }, [created]);

  const chosenType = typeChoices?.find((option) => option.value === vertical);
  const [typeMissing, setTypeMissing] = useState(false);
  // Said once they have left the box or pressed the button, not while the number is being typed.
  const [phoneJudged, setPhoneJudged] = useState(false);
  const phoneProblem = phoneJudged ? ownerPhoneProblem(owner.phone) : null;
  const createTenant = useCreateTenant();
  const createTenantFeedback = useActionFeedback(createTenant, { errorDisplay: "inline" });
  const refusal = refusalReason(createTenant.error);
  const valid = useFormValidation();
  const derivedSlug = slug || previewSlug(name);
  // A name with no ASCII cannot become a web address: ask for one before the POST.
  const mustChooseSlug = name.trim().length > 0 && !slugIsDerivable(derivedSlug);
  // The server's refusal of the web address (taken, reserved), drawn at the field while the
  // address it refused is still the one on screen. Ours first: it is about the current text.
  const slugRefusal =
    createTenant.error instanceof ApiProblem && createTenant.variables?.slug === (derivedSlug || null)
      ? createTenant.error.fields?.find((f) => f.field === "slug")?.message
      : undefined;
  const slugRefusalShown = slugRefusal !== undefined && !valid.message("slug");
  const ownerField = (key: keyof OwnerDetails) => (value: string) =>
    setOwner((was) => ({ ...was, [key]: value }));

  /** An empty form for the next client; the menu's own entry leads to the page already open. */
  const addAnother = () => {
    setCreated(null);
    setName("");
    setSlug("");
    setVertical(null);
    setOwner({ name: "", email: "", phone: "" });
    setTypeMissing(false);
    setPhoneJudged(false);
    valid.reset();
    createTenant.reset();
    showMade(null);
  };
  // The menu's "New client", pressed under the steps: the address loses the client, so the form
  // is the next one's.
  const was = useRef(asked);
  useEffect(() => {
    if (was.current !== null && asked === null && created !== null) addAnother();
    was.current = asked;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of the address counts
  }, [asked]);

  useCopilotSurface(
    created !== null || write.refused
      ? null
      : {
          route: "/admin/new",
          title: "New client",
          realm: "admin",
          fields: [
            { id: "new-client-name", label: "Business name", type: "text", value: name },
            { id: "new-client-slug", label: "Web address", type: "text", value: slug },
            {
              id: "new-client-vertical",
              label: "Business type",
              type: "select",
              value: vertical ?? "",
              options: typeChoices?.map((option) => ({ value: option.value, label: option.label })) ?? null,
            },
            { id: "new-client-owner-name", label: "Owner's name", type: "text", value: owner.name, personal: "name" },
            { id: "new-client-email", label: "Owner's email", type: "text", value: owner.email, personal: "email" },
            { id: "new-client-owner-phone", label: "Owner's mobile", type: "text", value: owner.phone, personal: "phone" },
          ],
          apply: (items) => {
            for (const item of items) {
              const value = asText(item.value);
              if (item.field_id === "new-client-name") setName(value);
              else if (item.field_id === "new-client-slug") setSlug(value);
              else if (item.field_id === "new-client-owner-name") ownerField("name")(value);
              else if (item.field_id === "new-client-email") ownerField("email")(value);
              else if (item.field_id === "new-client-owner-phone") ownerField("phone")(value);
              else if (item.field_id === "new-client-vertical") {
                const option = typeChoices?.find((row) => row.value === item.value);
                if (option) {
                  setVertical(option.value);
                  setTypeMissing(false);
                }
              }
            }
          },
        },
  );

  // Boxes that look open to fill, under a line saying this account may not, are only in the way.
  if (write.refused) {
    return (
      <PageStack>
        <Panel>
          <Refused reason={write.reason} />
        </Panel>
      </PageStack>
    );
  }

  // Ends the form, so the button that sends the invitation stands under who it goes to.
  const ownerPanel = (
            <Section panel title="The owner">
            <fieldset className="space-y-5">
              <legend className="sr-only">The owner — their invite is sent when you create the account</legend>
              <label className="block min-w-0">
                <span className={FIELD_LABEL}>Name (optional)</span>
                <input
                  id="new-client-owner-name"
                  value={owner.name}
                  maxLength={200}
                  onChange={(e) => ownerField("name")(e.target.value)}
                  autoComplete="off"
                  className={FIELD}
                />
              </label>
              <label className="block min-w-0">
                <span className={FIELD_LABEL}>Email</span>
                <input
                  {...valid.field("email", "Enter the owner's email address.")}
                  id="new-client-email"
                  type="email"
                  required
                  value={owner.email}
                  onChange={(e) => ownerField("email")(e.target.value)}
                  autoComplete="off"
                  className={FIELD}
                />
                {/* The message takes the hint's line, so the button under it does not move from the pointer. */}
                {valid.error("email") ?? <span className={FIELD_HINT}>Their invite goes here.</span>}
              </label>
              <label className="block min-w-0">
                <span className={FIELD_LABEL}>Mobile (optional)</span>
                <input
                  ref={phoneBox}
                  id="new-client-owner-phone"
                  value={owner.phone}
                  inputMode="tel"
                  autoComplete="off"
                  onChange={(e) => ownerField("phone")(e.target.value)}
                  onBlur={() => setPhoneJudged(true)}
                  aria-invalid={phoneProblem !== null}
                  aria-describedby={phoneProblem !== null ? PHONE_PROBLEM_ID : undefined}
                  className={FIELD}
                />
                {phoneProblem !== null && <FieldMessage id={PHONE_PROBLEM_ID}>{phoneProblem}</FieldMessage>}
              </label>
            </fieldset>
            <div className="mt-5 border-t border-line pt-4">
              <FormEnd
                error={createTenant.error}
                failure={
                  <>
                    <ProblemNotice error={createTenant.error} shownAtField={slugRefusalShown ? ["slug"] : []} />
                    {outcomeUnknown(createTenant.error) && createTenant.variables?.slug ? (
                      <WentThrough slug={createTenant.variables.slug} sentAt={createTenant.submittedAt} />
                    ) : null}
                  </>
                }
              >
                <ActionButton
                  type="submit"
                  title={refusal ?? undefined}
                  status={createTenantFeedback.status}
                  pendingLabel="Creating…"
                  successLabel="Created"
                  disabled={Boolean(refusal) || write.reason !== null || !typeChoices}
                  waitingFor={businessTypes.error ? "Waiting for the business types to load." : null}
                >
                  <Building2 aria-hidden className="h-4 w-4" />
                  Create and invite
                </ActionButton>
                {refusal && <p className="text-meta text-ink-muted">{refusal}</p>}
              </FormEnd>
            </div>
            </Section>
  );

  return (
    <PageStack>
      <PageTop
        summary={
          created ? (
            <b>{created.name} is ready.</b>
          ) : (
            "Creates the account and invites the owner."
          )
        }
        back={created ? BACK_TO_CLIENTS : undefined}
        actions={created ? <MadeActions id={created.id} onAnother={addAnother} open={openClient} /> : undefined}
      />

      {!created && write.reason && (
        <Panel>
          <RestrictionNote reason={write.reason} />
        </Panel>
      )}

      {created ? (
        <div ref={result} tabIndex={-1} className="flex flex-col gap-(--panel-gap,1.25rem) outline-none">
          <Panel>
          <NoticeBox
            tone="ok"
            title="Account created and owner invited"
          >
            <p>
              Live at <MonoValue className="font-semibold">/c/{created.slug}</MonoValue>, status{" "}
              <span className="font-semibold">{sentenceCase(created.status)}</span>. Invite sent to{" "}
              <span className="font-semibold [overflow-wrap:anywhere]">{created.email}</span>.
            </p>
          </NoticeBox>
          </Panel>
          <NextSteps created={created} />
        </div>
      ) : (
          <form
            noValidate
            onSubmit={(event) => {
              // Said together with the other fields' messages, not one press later.
              if (vertical === null) setTypeMissing(true);
              setPhoneJudged(true);
              valid.onSubmit(() => {
              if (vertical === null) {
                firstType.current?.focus();
                firstType.current?.closest("fieldset")?.scrollIntoView?.({ block: "nearest" });
                return;
              }
              if (ownerPhoneProblem(owner.phone) !== null) {
                phoneBox.current?.focus();
                return;
              }
              createTenant.mutate(
                {
                  name: name.trim(),
                  slug: derivedSlug || null,
                  vertical_template: vertical,
                  owner: {
                    email: owner.email.trim(),
                    name: owner.name.trim() || null,
                    phone_e164: ownerPhone(owner.phone),
                  },
                },
                {
                  onSuccess: (account) => {
                    setCreated({
                      id: account.id,
                      name: name.trim(),
                      slug: account.slug,
                      status: account.status,
                      email: owner.email.trim(),
                    });
                    showMade(account.id);
                  },
                },
              );
              })(event);
            }}
          >
            <PageColumns
              side={ownerPanel}
            >
            <Section panel title="The business">
            <div className="space-y-5">
            <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
            <label className="block min-w-0">
              <span className={FIELD_LABEL}>Business name</span>
              <input
                {...valid.field("name", "Give this client its business name.")}
                id="new-client-name"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={FIELD}
              />
              {valid.error("name")}
            </label>

            <label className="block min-w-0">
              <span className={FIELD_LABEL}>Web address</span>
              <input
                {...valid.field(
                  "slug",
                  "Choose the web address for this client.",
                  slugRefusalShown ? SLUG_REFUSAL_ID : undefined,
                )}
                {...(slugRefusalShown ? { "aria-invalid": true as const } : {})}
                id="new-client-slug"
                required={mustChooseSlug}
                minLength={mustChooseSlug ? 3 : undefined}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={FIELD}
              />
              {valid.error("slug") ??
                (slugRefusalShown && <FieldMessage id={SLUG_REFUSAL_ID}>{slugRefusal}</FieldMessage>)}
              <span className={FIELD_HINT}>
                {mustChooseSlug ? (
                  <span className="text-ink">Type an address in English letters, like ravi-traders. </span>
                ) : slug === "" && derivedSlug ? (
                  <>
                    We will use <MonoValue className="text-ink">{derivedSlug}</MonoValue>.{" "}
                  </>
                ) : null}
                It is in every link the client uses and cannot be changed later.
              </span>
            </label>
            </div>

            <fieldset>
              <legend className={`${FIELD_LABEL} flex items-center gap-1`}>
                Business type
                <InfoTip label="business type" align="start">
                  Sets which lead details the agent collects.
                </InfoTip>
              </legend>
              {typeMissing && (
                <FieldMessage id="new-client-vertical-error">Choose the business type.</FieldMessage>
              )}
              {businessTypes.error || !typeChoices ? (
                businessTypes.error ? (
                  <ProblemNotice
                    what="The business types did not load."
                    error={businessTypes.error}
                    onRetry={() => void businessTypes.refetch()}
                  />
                ) : (
                  <Skeleton rows={2} label="Loading the business types" />
                )
              ) : (
                <>
                  {/* Names alone: a line of help on each of fourteen made the list the longest thing
                      on the page. The chosen one says what it asks for, under the list. */}
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 max-[18rem]:grid-cols-1 xl:grid-cols-3">
                    {typeChoices.map((option, at) => (
                      <label
                        key={option.value}
                        className={`${CHOICE_CARD} flex items-center !px-3 !py-2 touch:min-h-11 ${vertical === option.value ? CHOICE_ON : CHOICE_OFF}`}
                      >
                        <input
                          ref={at === 0 ? firstType : undefined}
                          type="radio"
                          name="vertical"
                          aria-describedby={typeMissing ? "new-client-vertical-error" : undefined}
                          className="sr-only"
                          checked={vertical === option.value}
                          onChange={() => {
                            setVertical(option.value);
                            setTypeMissing(false);
                          }}
                        />
                        <span
                          className={`min-w-0 text-body [overflow-wrap:anywhere] ${vertical === option.value ? "font-semibold text-brand-strong" : "text-ink"}`}
                        >
                          {option.label}
                        </span>
                      </label>
                    ))}
                  </div>
                  {chosenType && (
                    <p className="mt-2 text-meta text-ink-muted" aria-live="polite">
                      {chosenType.label}: {chosenType.hint}
                    </p>
                  )}
                </>
              )}
            </fieldset>

            </div>
            </Section>

            </PageColumns>
          </form>
      )}
    </PageStack>
  );
}
