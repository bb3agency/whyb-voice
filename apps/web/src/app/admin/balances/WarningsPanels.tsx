"use client";

/** How the signed-in admin hears that a service is running out, and our WhatsApp's state at Meta. */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { lookup } from "@/lib/lookup";
import { configHref } from "@/app/admin/ops/config/configSections";
import { FormEnd } from "@/components/admin/writeEnd";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { StatusPill } from "@/components/console/statusPill";
import { Why } from "@/components/why";
import { OtpInput } from "@/components/interior/otp-input";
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
  useAddNumber,
  useConfirmNumber,
  useMyWarnings,
  useRemoveNumber,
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

export function WarningsPanels() {
  const warnings = useMyWarnings();
  const manage = useAdminAccess("ops:manage", "send messages to Meta");
  if (warnings.isPending) {
    return (
      <Panel>
        <Skeleton rows={3} />
      </Panel>
    );
  }
  if (!warnings.data) {
    return (
      <Panel>
        <ProblemNotice
          error={warnings.error}
          what="Your warnings did not load."
          onRetry={() => void warnings.refetch()}
        />
      </Panel>
    );
  }
  if (warnings.data.whatsapp.state === "ready") return <MyWarnings data={warnings.data} />;
  return (
    <div className="grid grid-cols-1 gap-(--panel-gap) xl:grid-cols-2">
      <MyWarnings data={warnings.data} />
      <AtMeta own={warnings.data.whatsapp} maySend={manage.allowed} refusal={manage.refused ? manage.reason : null} />
    </div>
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
  const codeReady = data.whatsapp.messages.some((m) => m.key === "admin_code" && m.status === "approved") && data.whatsapp.number_connected;
  return (
    <Section
      panel
      title="Warn me"
      info={
        <>
          <p>You hear once when a service is low, very low, out, and fine again. Very low and out repeat daily.</p>
          <p>If nobody has a way on and calls stop, every admin is emailed.</p>
        </>
      }
    >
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
          hint={
            <Reached
              to={
                data.number_confirmed && data.number_masked
                  ? data.number_masked
                  : data.number_masked
                    ? `${data.number_masked}, not confirmed`
                    : "No number yet"
              }
              last={data.last_whatsapp}
            />
          }
          // At the right at every width, where Email has its switch.
          action={
            data.whatsapp.state === "ready" && !data.number_confirmed ? undefined : (
              <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {data.whatsapp.state === "ready" ? null : (
                  <StatusPill tone={lookup(WHATSAPP_STATE, data.whatsapp.state)?.tone ?? "neutral"}>
                    {lookup(WHATSAPP_STATE, data.whatsapp.state)?.word ?? "Not known"}
                  </StatusPill>
                )}
                {data.number_confirmed ? (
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
        {write.allowed && codeReady ? <Number data={data} /> : null}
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
    </Section>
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

/** Add, prove, change or forget the number. One step is on screen at a time. */
function Number({ data }: { data: AdminWarnings }) {
  const adding = useAddNumber();
  const add = useActionFeedback(adding, { errorDisplay: "inline" });
  const confirming = useConfirmNumber();
  const confirm = useActionFeedback(confirming, { errorDisplay: "inline" });
  const removing = useRemoveNumber();
  const remove = useActionFeedback(removing, { errorDisplay: "inline", successToast: "Number removed" });
  const [asking, setAsking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [number, setNumber] = useState("");
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState(0);
  const codeBox = useRef<HTMLInputElement>(null);
  const numberBox = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  // Each step replaces the one before, with the control that was pressed. Focus goes on to the
  // next thing to do, and never on the first look at the page.
  const step = changing || (!data.number_confirmed && !data.code_waiting) ? "number" : data.number_confirmed ? "done" : "code";
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    (step === "number" ? numberBox : step === "code" ? codeBox : changeButton).current?.focus();
  }, [step]);

  if (step === "number") {
    return (
      <form
        noValidate
        className="space-y-3 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          adding.mutate(number, {
            onSuccess: () => {
              setChanging(false);
              setNumber("");
              setCode("");
            },
          });
        }}
      >
        <Field label="Your WhatsApp number" hint="We send it a code.">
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
        <FormEnd error={add.error}>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            type="submit"
            variant="secondary"
            status={add.status}
            disabled={number.replace(/\D/g, "").length < 10}
            pendingLabel="Sending…"
            successLabel="Sent"
            retryable={add.retryable}
          >
            Send code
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

  if (!data.number_confirmed) {
    const send = (full: string) =>
      confirming.mutate(full, {
        onSuccess: () => setCode(""),
        onError: () => {
          setCode("");
          setWrong((was) => was + 1);
          codeBox.current?.focus();
        },
      });
    return (
      <div className="space-y-3 py-3.5">
        <OtpInput
          label="Code from WhatsApp"
          value={code}
          onChange={setCode}
          onComplete={send}
          readOnly={confirming.isPending}
          status={confirm.error ? "error" : "idle"}
          shakeKey={wrong}
          inputRef={codeBox}
        />
        {confirm.error ? <ProblemNotice error={confirm.error} /> : null}
        <button type="button" className={TEXT_ACTION} onClick={() => setChanging(true)}>
          Change number or send again
        </button>
      </div>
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
          <p>WhatsApp warnings stop. To have them again you add the number and type a new code.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

const MESSAGE_NAME: Record<WarningMessage["key"], string> = {
  service_low: "A service is running out",
  service_fine: "A service is fine again",
  admin_code: "The code for your number",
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
    name: "WhatsApp provider",
    href: configHref("notifications", { setting: "whatsapp_provider" }),
  },
  whatsapp_cloud_access_token: {
    name: "WhatsApp access token",
    href: configHref("credentials", { credential: "whatsapp_cloud_access_token" }),
  },
  whatsapp_cloud_phone_number_id: {
    name: "WhatsApp sending number ID",
    href: configHref("notifications", { setting: "whatsapp_cloud_phone_number_id" }),
  },
  whatsapp_cloud_account_id: {
    name: "WhatsApp business account ID",
    href: configHref("notifications", { setting: "whatsapp_cloud_account_id" }),
  },
};

/** What still stands between our WhatsApp and a message. Gone once Meta has approved everything. */
function AtMeta({ own, maySend, refusal }: { own: OwnWhatsApp; maySend: boolean; refusal: string | null }) {
  const submitting = useSubmitMessages();
  const submit = useActionFeedback(submitting, { errorDisplay: "inline" });
  const unsent = own.messages.some((m) => m.status === "not_sent");
  return (
    <Section
      panel
      title="WhatsApp set-up"
      info={<p>Meta approves each message first. Sending starts by itself once it has. Email goes out meanwhile.</p>}
    >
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
    </Section>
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
