"use client";

/** How the signed-in admin hears that a service is running out, and our WhatsApp's state at Meta. */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BellRing, MessageCircle } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { lookup } from "@/lib/lookup";
import { configHref } from "@/app/admin/ops/config/configTopics";
import { FoldGroup, FoldSection, NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { FormEnd } from "@/components/admin/writeEnd";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { StatusPill } from "@/components/console/statusPill";
import { Why } from "@/components/why";
import {
  FIELD_INLINE,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatCount,
  formatCountOf,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import {
  useMyWarnings,
  useRemoveNumber,
  useSaveNumber,
  useSendTest,
  useSetWarnings,
  useSubmitMessages,
  type AdminWarnings,
  type OwnWhatsApp,
  type WarningMessage,
  type WarningTest,
} from "@/lib/api/adminWarnings";

/** Our WhatsApp at Meta, in the words an admin reads beside their own switch. */
const WHATSAPP_STATE: Record<OwnWhatsApp["state"], { tone: NoticeTone; word: string }> = {
  ready: { tone: "ok", word: "Ready" },
  waiting: { tone: "info", word: "Waiting for Meta" },
  number_waiting: { tone: "info", word: "Waiting for Meta" },
  not_sent: { tone: "warn", word: "Not sent to Meta" },
  refused: { tone: "stop", word: "Refused by Meta" },
  not_set_up: { tone: "warn", word: "Not set up" },
};

/** A switch whose name is for a screen reader only: no gap is left where its words would stand. */
const BARE_SWITCH = "[&>label]:gap-0";

export function WarningsRows({ lowDays }: { lowDays: number | null }) {
  const warnings = useMyWarnings();
  const manage = useAdminAccess("ops:manage", "send messages to Meta");
  const data = warnings.data;
  const own = data?.whatsapp;
  const meta = own ? lookup(WHATSAPP_STATE, own.state) : undefined;
  return (
    <div className={OPEN_ALL_UNDER}>
      <FoldGroup rows className={EVEN_ROWS}>
        <FoldSection
          id="who-is-warned"
          title="Who is warned"
          tone="details"
          icon={BellRing}
          hint="You hear once when a service is low, very low, out, and fine again. Very low and out repeat daily."
          info="If nobody has a way on and calls stop, every admin is emailed."
          value={data ? <WarnedNow data={data} lowDays={lowDays} /> : warnings.isPending ? undefined : NOT_LOADED()}
        >
          <RowBody>
            {data ? (
              <MyWarnings data={data} />
            ) : warnings.isPending ? (
              <Skeleton rows={3} />
            ) : (
              <ProblemNotice error={warnings.error} what="Your warnings did not load." onRetry={() => void warnings.refetch()} />
            )}
          </RowBody>
        </FoldSection>
        {own && (own.state !== "ready" || own.messages.some((m) => m.status !== "approved")) ? (
          <FoldSection
            id="whatsapp-set-up"
            title="WhatsApp set-up"
            tone="settings"
            icon={MessageCircle}
            hint="Meta approves each message first. Sending starts by itself once it has. Email goes out meanwhile."
            value={
              <RowValue chip={meta?.word ?? "Not known"} tone={meta?.tone ?? "neutral"}>
                {own.missing.length > 0 ? `${formatCountOf(own.missing.length, "setting")} missing` : "Warnings by WhatsApp"}
              </RowValue>
            }
          >
            <RowBody>
              <AtMeta own={own} maySend={manage.allowed} refusal={manage.refused ? manage.reason : null} />
            </RowBody>
          </FoldSection>
        ) : null}
      </FoldGroup>
    </div>
  );
}

/** "You, by email, at 7 days", and whether the last warning ever got there. */
function WarnedNow({ data, lowDays }: { data: AdminWarnings; lowDays: number | null }) {
  const ways = [data.email_on ? "email" : null, data.whatsapp_on && data.number_masked ? "WhatsApp" : null].filter(Boolean);
  const lost = data.last_email?.state === "failed" || data.last_whatsapp?.state === "failed";
  if (ways.length === 0) return <RowValue chip="You are not warned" />;
  return (
    <RowValue chip={lost ? "The last one did not arrive" : null} tone="stop">
      {`You, by ${ways.join(" and ")}${lowDays === null ? "" : `, at ${formatCountOf(lowDays, "day")}`}`}
    </RowValue>
  );
}

function MyWarnings({ data }: { data: AdminWarnings }) {
  const write = useAdminAccess("admin:tenants", "change your warnings");
  const setting = useSetWarnings();
  const set = useActionFeedback(setting, { errorTitle: "Could not change your warnings" });
  const testing = useSendTest();
  const test = useActionFeedback(testing, { errorTitle: "Could not send the test" });
  // One save covers both switches, so while it is out the other waits; the pressed one says it.
  const [pressed, setPressed] = useState<"email" | "whatsapp">("email");
  const saving = setting.isPending;
  return (
    <>
      <SettingRows className="[&>*:first-child]:pt-0">
        <SettingRow
          label="Email"
          hint={<Reached to={data.email ?? "No address"} last={data.last_email} />}
          action={
            <ToggleSwitch
              className={BARE_SWITCH}
              label={<span className="sr-only">Warn me by email</span>}
              checked={data.email_on}
              disabled={!write.allowed}
              held={saving}
              status={pressed === "email" ? set.status : "idle"}
              onChange={(next) => {
                setPressed("email");
                set.run({ email_on: next, whatsapp_on: data.whatsapp_on });
              }}
            />
          }
        />
        <SettingRow
          label="WhatsApp"
          hint={<Reached to={data.number_masked ?? "No number yet"} last={data.last_whatsapp} />}
          // At the right at every width, where Email has its switch.
          action={
            data.whatsapp.state === "ready" && !data.number_masked ? undefined : (
              <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {data.whatsapp.state === "ready" ? null : (
                  <StatusPill tone={lookup(WHATSAPP_STATE, data.whatsapp.state)?.tone ?? "neutral"}>
                    {lookup(WHATSAPP_STATE, data.whatsapp.state)?.word ?? "Not known"}
                  </StatusPill>
                )}
                {data.number_masked ? (
                  <ToggleSwitch
                    className={BARE_SWITCH}
                    label={<span className="sr-only">Warn me by WhatsApp</span>}
                    checked={data.whatsapp_on}
                    disabled={!write.allowed}
                    held={saving}
                    status={pressed === "whatsapp" ? set.status : "idle"}
                    onChange={(next) => {
                      setPressed("whatsapp");
                      set.run({ email_on: data.email_on, whatsapp_on: next });
                    }}
                  />
                ) : null}
              </span>
            )
          }
        />
        {write.allowed ? <Number data={data} /> : null}
      </SettingRows>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ActionButton
          variant="secondary"
          // The line beside it says what was sent and what was not, so the button adds no tick.
          status={test.status === "success" ? "idle" : test.status}
          disabled={!write.allowed}
          pendingLabel="Sending…"
          onClick={() => test.run(undefined)}
        >
          Send me a test
        </ActionButton>
        <p role="status" className="min-w-0 text-meta text-ink-muted">
          {testing.data ? testWords(testing.data) : told(data)}
        </p>
      </div>
    </>
  );
}

/** What became of the last warning this way: taken is not the same as arrived. */
const LAST_TOLD = { sending: "being sent", sent: "sent", arrived: "arrived", failed: "did not arrive" } as const;

function Reached({ to, last }: { to: string; last: AdminWarnings["last_email"] }) {
  return (
    <>
      <span className="block [overflow-wrap:anywhere]">{to}</span>
      {last ? (
        <span className={`block ${last.state === "failed" ? "text-danger" : ""}`}>
          Last warning {lookup(LAST_TOLD, last.state) ?? "sent"}, {formatIST(last.at)}
        </span>
      ) : null}
    </>
  );
}

function told(data: AdminWarnings): string {
  return `${formatCountOf(data.told_by_email, "admin")} told by email, ${formatCount(data.told_by_whatsapp)} by WhatsApp.`;
}

function testWords(sent: WarningTest): string {
  const email = { sent: "Email sent.", failed: "Email failed.", off: "Email is off." }[sent.email];
  const whatsapp = {
    sent: "WhatsApp sent.",
    failed: "WhatsApp failed.",
    off: "WhatsApp is off.",
    waiting_for_meta: "WhatsApp is waiting for Meta.",
  }[sent.whatsapp];
  return `${email} ${whatsapp}`;
}

/** Add, change or forget the number. Saved is done: no code is asked for. */
function Number({ data }: { data: AdminWarnings }) {
  const saving = useSaveNumber();
  const save = useActionFeedback(saving, { errorDisplay: "inline", successToast: "Number saved" });
  const removing = useRemoveNumber();
  const remove = useActionFeedback(removing, { errorDisplay: "inline", successToast: "Number removed" });
  const [asking, setAsking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [number, setNumber] = useState("");
  const numberBox = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  // Each step replaces the one before, with the control that was pressed. Focus goes on to the
  // next thing to do, and never on the first look at the page.
  const step = changing || !data.number_masked ? "number" : "done";
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    (step === "number" ? numberBox : changeButton).current?.focus();
  }, [step]);

  if (step === "number") {
    return (
      <form
        noValidate
        className="space-y-3 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          saving.mutate(number, {
            onSuccess: () => {
              setChanging(false);
              setNumber("");
            },
          });
        }}
      >
        <Field label="Your WhatsApp number">
          {(control) => (
            <input
              {...control}
              ref={numberBox}
              type="tel"
              autoComplete="tel"
              className={`${FIELD_INLINE} mt-1 block w-full sm:w-64`}
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          )}
        </Field>
        <FormEnd error={save.error}>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              type="submit"
              variant="secondary"
              status={save.status}
              disabled={number.replace(/\D/g, "").length < 10}
              pendingLabel="Saving…"
              successLabel="Saved"
              retryable={save.retryable}
            >
              Save
            </ActionButton>
            {changing ? (
              <button type="button" className={TEXT_ACTION} onClick={() => setChanging(false)}>
                Cancel
              </button>
            ) : null}
          </div>
        </FormEnd>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
      <button ref={changeButton} type="button" className={TEXT_ACTION} onClick={() => setChanging(true)}>
        Change number
      </button>
      <button type="button" className={TEXT_ACTION} onClick={() => setAsking(true)}>
        Remove number
      </button>
      {asking ? (
        <ConfirmDialog
          title="Remove your number?"
          confirmLabel="Remove number"
          pendingLabel="Removing…"
          successLabel="Removed"
          status={remove.status}
          error={removing.error}
          onCancel={() => {
            resetIfSettled(removing);
            setAsking(false);
          }}
          onConfirm={() => removing.mutate(undefined, { onSuccess: () => setAsking(false) })}
        >
          <p>WhatsApp warnings stop. To have them again, add the number.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

const MESSAGE_NAME: Record<WarningMessage["key"], string> = {
  service_low: "A service is running out",
  service_fine: "A service is fine again",
  admin_code: "The code for a client's phone",
  client_paid: "A client has paid",
  payment_received: "Payment received, to the client",
  campaign_round: "Everyone called once, to the client",
  system_alarm: "An urgent alarm, while our email is down",
  check_passed: "Business approved, to the client",
  check_failed: "Business not approved yet, to the client",
  client_kyc_failed: "A client's KYC needs you",
};

const MESSAGE_STATE: Record<WarningMessage["status"], { tone: NoticeTone; word: string }> = {
  approved: { tone: "ok", word: "Approved" },
  waiting: { tone: "info", word: "In review" },
  refused: { tone: "stop", word: "Refused" },
  not_sent: { tone: "neutral", word: "Not sent" },
  unknown: { tone: "neutral", word: "Not known" },
};

/** Each console setting our WhatsApp needs, by the name its own screen gives it. */
const SETTING_NAME: Record<string, { name: string; href: string }> = {
  whatsapp_provider: {
    name: "How our WhatsApp messages are sent",
    href: configHref({ setting: "whatsapp_provider" }),
  },
  whatsapp_cloud_access_token: {
    name: "WhatsApp access token",
    href: configHref({ credential: "whatsapp_cloud_access_token" }),
  },
  whatsapp_cloud_phone_number_id: {
    name: "ID of our sending number",
    href: configHref({ setting: "whatsapp_cloud_phone_number_id" }),
  },
  whatsapp_cloud_account_id: {
    name: "ID of our WhatsApp account",
    href: configHref({ setting: "whatsapp_cloud_account_id" }),
  },
};

/** What still stands between our WhatsApp and a message. Gone once Meta has approved everything. */
function AtMeta({ own, maySend, refusal }: { own: OwnWhatsApp; maySend: boolean; refusal: string | null }) {
  const submitting = useSubmitMessages();
  const submit = useActionFeedback(submitting, { errorDisplay: "inline" });
  const unsent = own.messages.some((m) => m.status === "not_sent");
  return (
    <>
      <ActionRows label="What our WhatsApp still needs">
        {own.missing.map((key) => {
          const setting = lookup(SETTING_NAME, key);
          return (
            <ActionRow
              key={key}
              title={setting?.name ?? key}
              status={<StatusPill tone="warn">Missing</StatusPill>}
              action={
                setting ? (
                  <Link href={setting.href} className={SECONDARY_BUTTON_SM} aria-label={`Fill in ${setting.name}`}>
                    Fill in
                  </Link>
                ) : undefined
              }
            />
          );
        })}
        {own.missing.length === 0 && !own.unread && !own.number_connected ? (
          <ActionRow title="Our number" status={<StatusPill tone="info">Waiting for Meta</StatusPill>} />
        ) : null}
        {own.messages.map((message) => (
          <ActionRow
            key={message.key}
            title={lookup(MESSAGE_NAME, message.key) ?? message.key}
            status={<StatusPill tone={(lookup(MESSAGE_STATE, message.status) ?? MESSAGE_STATE.unknown).tone}>{(lookup(MESSAGE_STATE, message.status) ?? MESSAGE_STATE.unknown).word}</StatusPill>}
            detail={<Preview message={message} />}
          />
        ))}
      </ActionRows>
      {own.unread ? <p className="mt-3 text-meta text-ink-muted">Meta did not answer just now.</p> : null}
      {unsent && own.missing.length === 0 && refusal ? <p className="mt-4 text-meta text-ink-muted">{refusal}</p> : null}
      {unsent && own.missing.length === 0 && !refusal ? (
        <div className="mt-4">
          <FormEnd error={submit.error}>
          <ActionButton
            variant="secondary"
            status={submit.status}
            disabled={!maySend}
            pendingLabel="Sending…"
            successLabel="Sent"
            retryable={submit.retryable}
            onClick={() => submit.run()}
          >
            Send to Meta
          </ActionButton>
          </FormEnd>
        </div>
      ) : null}
    </>
  );
}

function Preview({ message }: { message: WarningMessage }) {
  if (!message.body) return <>Meta writes the words.</>;
  return (
    <Why label="See the message" about={lookup(MESSAGE_NAME, message.key) ?? message.key}>
      <div className="mt-2 max-w-prose space-y-2 whitespace-pre-line rounded-md bg-surface-muted p-3 text-ink">
        {message.header ? <p className="font-semibold">{message.header}</p> : null}
        <p>{message.body.replace(/\*/g, "")}</p>
        {message.footer ? <p className="text-ink-muted">{message.footer}</p> : null}
        {message.button ? <p className="font-semibold">{message.button}</p> : null}
      </div>
    </Why>
  );
}
