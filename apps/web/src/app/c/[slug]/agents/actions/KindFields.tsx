"use client";

/**
 * The kind-specific half of an action — what this kind needs that the others do not — and
 * the `config` it becomes on the wire.
 *
 * One flat draft of strings for every kind rather than seven state shapes: the form keeps
 * one object, each block below edits the keys it owns, and `buildConfig` is the one place a
 * draft turns into the server's shape (validated again there, which is the real rule).
 */

import { CalendarClock } from "lucide-react";

import { ServiceLogo } from "@/components/console/serviceLogo";
import type { FormValidation } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL, ProblemNotice, Skeleton } from "@/components/ui";
import { SpreadsheetField } from "@/components/spreadsheetField";
import { Why } from "@/components/why";
import { useCredentials, type ActionTool } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { PURPOSE_LABELS, templateLanguageLabel, useWhatsApp, useWhatsAppTemplates } from "@/lib/api/whatsapp";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { placesInUse } from "@/lib/whatsappMessage";

import { spreadsheetId, type DraftParam, type Kind, type Provider } from "./params";

export type KindDraft = Record<string, string>;

/** Boxes side by side where each keeps room for its words, and one to a line on a phone. */
const BOXES = "grid grid-cols-1 items-start gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]";

/** What a form reads back: a shared set-up's settings, or one campaign's or line's own. */
type StoredSettings = Pick<ActionTool, "config" | "credential_id">;

function text(existing: StoredSettings | undefined, key: string, fallback = ""): string {
  const value = existing?.config[key];
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function list(existing: StoredSettings | undefined, key: string): string {
  const value = existing?.config[key];
  return Array.isArray(value) ? value.filter((v) => typeof v === "string").join(", ") : "";
}

function message(existing: StoredSettings | undefined, key: string, fallback = ""): string {
  const msg = existing?.config.message;
  if (msg && typeof msg === "object" && !Array.isArray(msg)) {
    const value = (msg as Record<string, unknown>)[key];
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.join(", ");
  }
  return fallback;
}

/** The draft a form starts from: a stored action's config, or each kind's defaults. */
export function initialDraft(kind: Kind, existing?: StoredSettings): KindDraft {
  return {
    method: text(existing, "method", "POST"),
    url: text(existing, "url"),
    template: text(existing, "template"),
    language: text(existing, "language", "en"),
    phone_number_id: text(existing, "phone_number_id"),
    operation: text(existing, "operation", kind === "sheets" ? "record" : "check"),
    calendar_id: text(existing, "calendar_id", "primary"),
    duration_min: text(existing, "duration_min", "30"),
    spreadsheet: text(existing, "spreadsheet_id"),
    spreadsheet_name: text(existing, "spreadsheet_name"),
    sheet_credential: existing?.credential_id ?? "",
    worksheet: text(existing, "worksheet", "Sheet1"),
    match_header: text(existing, "match_header", "Phone"),
    return_headers: list(existing, "return_headers"),
    module: text(existing, "module", "Leads"),
    amount_mode: existing?.config.fixed_amount_inr ? "fixed" : "asked",
    fixed_amount_inr: text(existing, "fixed_amount_inr"),
    min_amount_inr: text(existing, "min_amount_inr", "1"),
    max_amount_inr: text(existing, "max_amount_inr"),
    pay_description: text(existing, "description"),
    expire_minutes: text(existing, "expire_minutes", "1440"),
    msg_provider: message(existing, "provider", "aisensy"),
    msg_credential_id: message(existing, "credential_id"),
    msg_template: message(existing, "template"),
    msg_language: message(existing, "language", "en"),
    msg_phone_number_id: message(existing, "phone_number_id"),
    msg_body_values: message(existing, "body_values", "link"),
  };
}

const splitList = (raw: string): string[] =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Draft → the server's `config` for this kind. */
export function buildConfig(
  kind: Kind,
  provider: Provider,
  d: KindDraft,
  params: DraftParam[],
): Record<string, unknown> {
  const named = params.map((p) => p.name).filter(Boolean);
  if (kind === "custom_api") {
    const fields = named.map((n) => ({ key: n, param: n }));
    return {
      method: d.method === "GET" ? "GET" : "POST",
      url: d.url,
      body: d.method === "GET" ? [] : fields,
      query: d.method === "GET" ? fields : [],
    };
  }
  if (kind === "whatsapp") {
    const recipient = params.find((p) => p.source === "lead_var")?.name ?? named[0] ?? "recipient";
    return {
      recipient_param: recipient,
      template: d.template,
      language: provider === "aisensy" ? null : d.language || "en",
      phone_number_id: provider === "meta_cloud" ? d.phone_number_id : null,
      body_params: named.filter((n) => n !== recipient),
    };
  }
  if (kind === "calendar") {
    const start = named.find((n) => n.includes("start")) ?? named[0];
    const end = named.find((n) => n.includes("end")) ?? null;
    return {
      operation: d.operation === "book" ? "book" : "check",
      calendar_id: d.calendar_id || "primary",
      start_param: start,
      end_param: end,
      duration_min: Number(d.duration_min) || 30,
      summary_param: named.find((n) => n.includes("summary") || n.includes("reason")) ?? null,
    };
  }
  if (kind === "sheets") {
    const base = {
      spreadsheet_id: spreadsheetId(d.spreadsheet),
      spreadsheet_name: d.spreadsheet_name || null,
      worksheet: d.worksheet,
    };
    return d.operation === "lookup"
      ? {
          ...base,
          operation: "lookup",
          match_header: d.match_header,
          return_headers: splitList(d.return_headers),
        }
      : { ...base, operation: "record", columns: named.map((n) => ({ header: n, param: n })) };
  }
  if (kind === "payment_link") {
    const amount = params.find((p) => p.source === "ai" && p.name.includes("amount"))?.name;
    return {
      ...(d.amount_mode === "fixed"
        ? { fixed_amount_inr: d.fixed_amount_inr }
        : { amount_param: amount ?? "amount" }),
      min_amount_inr: d.min_amount_inr || "1",
      max_amount_inr: d.max_amount_inr,
      description: d.pay_description,
      expire_minutes: Number(d.expire_minutes) || 1440,
      message: {
        provider: d.msg_provider,
        credential_id: d.msg_credential_id,
        template: d.msg_template,
        language: d.msg_provider === "aisensy" ? null : d.msg_language || "en",
        phone_number_id: d.msg_provider === "meta_cloud" ? d.msg_phone_number_id : null,
        body_values: splitList(d.msg_body_values),
      },
    };
  }
  if (kind === "crm") {
    return {
      module: provider === "hubspot" ? "contacts" : d.module === "Contacts" ? "Contacts" : "Leads",
      fields: params
        .filter((p) => p.source === "ai" && p.name)
        .map((p) => ({ crm_field: p.name, param: p.name })),
    };
  }
  // caller_lookup
  if (provider === "sheet") {
    return {
      spreadsheet_id: spreadsheetId(d.spreadsheet),
      spreadsheet_name: d.spreadsheet_name || null,
      worksheet: d.worksheet,
      match_header: d.match_header,
      return_headers: splitList(d.return_headers),
    };
  }
  if (provider === "api") return { url: d.url };
  return { module: d.module === "Contacts" ? "Contacts" : "Leads" };
}

function Field({
  label,
  value,
  onChange,
  hint,
  placeholder,
  inputMode,
  needed,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  hint?: string;
  placeholder?: string;
  inputMode?: "decimal" | "numeric" | "url";
  /** A box the save cannot do without: what it says when left empty, under its name in the form. */
  needed?: { valid: FormValidation; name: string; ask: string };
}) {
  return (
    <div>
      <label className="block">
        <span className={FIELD_LABEL}>{label}</span>
        <input
          {...needed?.valid.field(needed.name, needed.ask)}
          required={needed !== undefined}
          className={FIELD}
          value={value}
          inputMode={inputMode}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {needed?.valid.error(needed.name)}
      {hint ? <span className={FIELD_HINT}>{hint}</span> : null}
    </div>
  );
}

/** How long a payment link can be paid, as an owner says it. The server takes 20 minutes to 7 days. */
const LINK_LIFE = [
  { minutes: "60", label: "1 hour" },
  { minutes: "1440", label: "1 day" },
  { minutes: "4320", label: "3 days" },
  { minutes: "10080", label: "7 days" },
] as const;

export function KindFields({
  kind,
  provider,
  draft,
  onChange,
  session,
  valid,
  onlyWhenChoice = false,
}: {
  kind: Kind;
  provider: Provider;
  draft: KindDraft;
  onChange: (next: KindDraft) => void;
  session: Session;
  valid: FormValidation;
  /** Name an account only where there is more than one. */
  onlyWhenChoice?: boolean;
}) {
  const creds = useCredentials(session);
  const signedIn =
    useWhatsApp(session, kind === "payment_link").data?.accounts.some((a) => a.status === "connected") === true;
  // A column this business would keep: its own name for what callers want.
  const sheetColumnExample = useVerticalExamples().extractionLabel;
  const set = (key: string) => (value: string) => onChange({ ...draft, [key]: value });

  const sheetFields = (
    <>
      <SpreadsheetField
        session={session}
        onlyWhenChoice={onlyWhenChoice}
        valid={valid}
        value={{
          mode: "existing",
          title: "",
          credentialId: draft.sheet_credential ?? "",
          spreadsheetId: draft.spreadsheet ?? "",
          name: draft.spreadsheet_name ?? "",
          worksheet: draft.worksheet ?? "",
        }}
        onChange={(next) =>
          onChange({
            ...draft,
            spreadsheet: next.spreadsheetId,
            spreadsheet_name: next.name,
            sheet_credential: next.credentialId,
            worksheet: next.worksheet,
          })
        }
      />
    </>
  );

  if (kind === "custom_api" || (kind === "caller_lookup" && provider === "api")) {
    return (
      <div className={`grid grid-cols-1 items-start gap-3 ${kind === "custom_api" ? "sm:grid-cols-[6.5rem_minmax(0,1fr)]" : ""}`}>
        {kind === "custom_api" ? (
          <div className="max-sm:w-28">
            <label className="block">
              <span className={FIELD_LABEL}>Method</span>
              <select className={FIELD} value={draft.method} onChange={(e) => set("method")(e.target.value)}>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
              </select>
            </label>
          </div>
        ) : null}
        <div className="min-w-0">
          <label className="block">
            <span className={FIELD_LABEL}>Secure address (https)</span>
            <input
              {...valid.field("url", "Enter the https:// address to call.")}
              className={FIELD}
              value={draft.url}
              inputMode="url"
              onChange={(e) => set("url")(e.target.value)}
              placeholder="https://api.yourbusiness.in/lookup"
              required
            />
          </label>
          {valid.error("url")}
          {kind === "caller_lookup" ? (
            <span className={FIELD_HINT}>
              <span className="block">
                We send the caller&rsquo;s number as <code>?phone=</code>.
              </span>
              <span className="block">Return only what the agent needs.</span>
            </span>
          ) : (
            <span className={FIELD_HINT}>
              Must answer in a few seconds.{" "}
              <Why inline label="What it sees">
                Phone numbers, emails and card numbers are hidden from it.
              </Why>
            </span>
          )}
        </div>
      </div>
    );
  }

  // A pasted key only: we cannot read that account's messages, so its names are typed. A
  // WhatsApp connected through our own sign-in is `WhatsAppMessage`.
  if (kind === "whatsapp") {
    return (
      <div className={BOXES}>
        <Field
          label={provider === "aisensy" ? "Campaign name" : "Template name"}
          value={draft.template}
          onChange={set("template")}
          hint="Must be an approved template."
          needed={{
            valid,
            name: "template",
            ask: provider === "aisensy" ? "Enter the campaign's name." : "Enter the template's name.",
          }}
        />
        {provider !== "aisensy" ? (
          <Field label="Template language" value={draft.language} onChange={set("language")} />
        ) : null}
        {provider === "meta_cloud" ? (
          <Field
            label="Phone number ID"
            value={draft.phone_number_id}
            onChange={set("phone_number_id")}
            hint="From WhatsApp Manager → API Setup."
            needed={{ valid, name: "phone_number_id", ask: "Paste the phone number ID." }}
          />
        ) : null}
      </div>
    );
  }

  if (kind === "calendar") {
    return (
      <div className={BOXES}>
        <div>
          <label className="block">
            <span className={FIELD_LABEL}>
              <CalendarClock className="mr-1 inline h-3.5 w-3.5" />
              What it does
            </span>
            <select className={FIELD} value={draft.operation} onChange={(e) => set("operation")(e.target.value)}>
              <option value="check">Find free times</option>
              <option value="book">Book a time</option>
            </select>
          </label>
        </div>
        <Field
          label="Booking length (minutes)"
          value={draft.duration_min}
          onChange={set("duration_min")}
          inputMode="numeric"
        />
        <Field
          label="Calendar"
          value={draft.calendar_id}
          onChange={set("calendar_id")}
          hint="“primary” is your main calendar. Times are in India time."
        />
      </div>
    );
  }

  if (kind === "sheets") {
    return (
      <div className="space-y-2">
        <label className="block">
          <span className={FIELD_LABEL}>What it does</span>
          <select className={FIELD} value={draft.operation} onChange={(e) => set("operation")(e.target.value)}>
            <option value="record">Write the caller&rsquo;s answers into a row</option>
            <option value="lookup">Look the caller up by phone number</option>
          </select>
        </label>
        {sheetFields}
        {draft.operation === "lookup" ? (
          <div className={BOXES}>
            <Field label="Phone number column" value={draft.match_header} onChange={set("match_header")} />
            <Field
              label="Columns the agent may read"
              value={draft.return_headers}
              onChange={set("return_headers")}
              hint="Column headings, separated by commas."
            />
          </div>
        ) : (
          <p className={FIELD_HINT}>
            Each value below is a column. One row per call.{" "}
            <Why inline>Later answers on the same call update that row.</Why>
          </p>
        )}
      </div>
    );
  }

  if (kind === "payment_link") {
    if (!creds.data) {
      return (
        <ProblemNotice
          what="Your connected accounts did not load."
          error={creds.error ?? new Error("Your connected accounts did not load.")}
          onRetry={() => void creds.refetch()}
        />
      );
    }
    const whatsappCreds = creds.data.filter((c) => c.kind === draft.msg_provider);
    return (
      <div className="space-y-2">
        <label className="block">
          <span className={FIELD_LABEL}>Amount</span>
          <select className={FIELD} value={draft.amount_mode} onChange={(e) => set("amount_mode")(e.target.value)}>
            <option value="asked">The agent says how much</option>
            <option value="fixed">Always the same amount</option>
          </select>
          {draft.amount_mode === "asked" ? (
            <span className={FIELD_HINT}>Always between the smallest and the largest below.</span>
          ) : null}
        </label>
        <div className={BOXES}>
          {draft.amount_mode === "fixed" ? (
            <Field label="Amount (₹)" value={draft.fixed_amount_inr} onChange={set("fixed_amount_inr")} inputMode="decimal" />
          ) : null}
          <Field label="Smallest (₹)" value={draft.min_amount_inr} onChange={set("min_amount_inr")} inputMode="decimal" />
          <Field label="Largest (₹)" value={draft.max_amount_inr} onChange={set("max_amount_inr")} inputMode="decimal" />
          <label className="block">
            <span className={FIELD_LABEL}>Link works for</span>
            <select
              className={FIELD}
              value={draft.expire_minutes}
              onChange={(e) => set("expire_minutes")(e.target.value)}
            >
              {LINK_LIFE.some((life) => life.minutes === draft.expire_minutes) ? null : (
                <option value={draft.expire_minutes}>{draft.expire_minutes} minutes</option>
              )}
              {LINK_LIFE.map((life) => (
                <option key={life.minutes} value={life.minutes}>
                  {life.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Field
          label="What the payment is for"
          value={draft.pay_description}
          onChange={set("pay_description")}
          hint="Shown to the caller on the payment page."
        />
        <p className="pt-1 text-body font-semibold text-ink">The WhatsApp message that carries the link</p>
        <div className={BOXES}>
          <label className="block">
            <span className={FIELD_LABEL}>Sent with</span>
            {/* The logo sits inside the field, so this box lines up with its neighbours. */}
            <span className="relative mt-1 block">
              <ServiceLogo
                service={signedIn && draft.msg_provider === "meta_cloud" ? "whatsapp" : draft.msg_provider}
                className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2"
              />
              <select
                className={`${FIELD} mt-0 pl-11`}
                value={draft.msg_provider}
                onChange={(e) => onChange({ ...draft, msg_provider: e.target.value, msg_credential_id: "" })}
              >
                <option value="meta_cloud">{signedIn ? "Your own number" : "My own key from Meta"}</option>
                <option value="aisensy">AiSensy</option>
                <option value="interakt">Interakt</option>
              </select>
            </span>
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>WhatsApp account</span>
            <select
              className={FIELD}
              value={draft.msg_credential_id}
              onChange={(e) => set("msg_credential_id")(e.target.value)}
            >
              <option value="">Choose an account</option>
              {whatsappCreds.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} (····{c.last_four})
                </option>
              ))}
            </select>
          </label>
        </div>
        <PaymentMessage session={session} draft={draft} onChange={onChange} connected={signedIn} />
        <p className={FIELD_HINT}>
          <span className="block">Paid into your own Razorpay account.</span>
          <span className="block">Not available on a free trial.</span>
        </p>
      </div>
    );
  }

  if (kind === "crm") {
    return (
      <div className="space-y-2">
        {provider === "zoho" ? (
          <label className="block">
            <span className={FIELD_LABEL}>Save as</span>
            <select className={FIELD} value={draft.module} onChange={(e) => set("module")(e.target.value)}>
              <option value="Leads">A lead</option>
              <option value="Contacts">A contact</option>
            </select>
          </label>
        ) : null}
        <p className={FIELD_HINT}>
          <span className="block">The caller&rsquo;s number finds their record.</span>
          <span className="block">
            What else it saves is under Advanced.{" "}
            <Why inline>
              Each value there is named after the {provider === "zoho" ? "Zoho" : "HubSpot"} field it goes in, like{" "}
              {provider === "zoho" ? "Last_Name" : "firstname"}. The caller is{" "}
found with or without +91 or a 0 in front. A record we find is updated, so no
              duplicates. After the call, its summary is added as a note. Saved in the
              background, so the call carries on.
            </Why>
          </span>
        </p>
      </div>
    );
  }

  // caller_lookup: zoho, hubspot or sheet
  if (provider === "sheet") {
    return (
      <div className="space-y-2">
        {sheetFields}
        <div className={BOXES}>
          <Field label="Phone number column" value={draft.match_header} onChange={set("match_header")} />
          <Field
            label="Columns the agent may read"
            value={draft.return_headers}
            onChange={set("return_headers")}
            hint={`Column headings, comma-separated. For example: Name, ${sheetColumnExample}`}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {provider === "zoho" ? (
        <label className="block">
          <span className={FIELD_LABEL}>Look in</span>
          <select className={FIELD} value={draft.module} onChange={(e) => set("module")(e.target.value)}>
            <option value="Leads">Leads</option>
            <option value="Contacts">Contacts</option>
          </select>
        </label>
      ) : null}
      <p className={FIELD_HINT}>
        Found by their number, so the agent can greet them.{" "}
        <Why inline>
          It never reads anyone else&rsquo;s record. Looked up before the phone rings on outgoing
          calls, and just after the greeting on incoming ones. If several records share the
          number under different names, the agent greets no one by name.
        </Why>
      </p>
    </div>
  );
}

/** What can stand in the message, by the server's names (`actions/schema.py`), and the most it takes. */
const LINK_VALUES = [
  { value: "link", label: "The payment link" },
  { value: "amount", label: "The amount" },
  { value: "description", label: "What the payment is for" },
] as const;
const MOST_BLANKS = 3;
const ORDINAL = ["First", "Second", "Third"] as const;

/**
 * The blanks of WHYB Voice's own payment-link template, in its order (`whatsapp/templates.
 * STANDARD`, purpose `payment_link`: what it is for, the amount, the link).
 */
const PAYMENT_TEMPLATE_BLANKS = "description, amount, link";

/** What a blank most likely holds, from the name its owner gave it. */
function guessValue(label: string): string {
  if (/link|url/i.test(label)) return "link";
  return /amount|rupee|price|₹/i.test(label) ? "amount" : "description";
}

/**
 * The payment link's WhatsApp message and what fills its blanks. A WhatsApp connected through
 * Meta (D-784) lists its APPROVED messages, whose blanks have names. An account we cannot read (a
 * pasted key, another company) keeps the typed name, and its blanks are filled in order.
 */
function PaymentMessage({
  session,
  draft,
  onChange,
  connected,
}: {
  session: Session;
  draft: KindDraft;
  onChange: (next: KindDraft) => void;
  connected: boolean;
}) {
  const set = (key: string) => (value: string) => onChange({ ...draft, [key]: value });
  const listed = connected && draft.msg_provider === "meta_cloud";
  const templates = useWhatsAppTemplates(session, listed);
  const values = splitList(draft.msg_body_values ?? "");

  if (listed && templates.isPending) return <Skeleton rows={2} label="Loading your messages…" />;
  if (listed && !templates.data) {
    return (
      <ProblemNotice what="Your messages did not load." error={templates.error} onRetry={() => void templates.refetch()} />
    );
  }
  if (!listed || !templates.data) {
    const aisensy = draft.msg_provider === "aisensy";
    const byKey = draft.msg_provider === "meta_cloud";
    return (
      <>
        <div className={BOXES}>
          <Field
            label={aisensy ? "Campaign name" : "Template name"}
            value={draft.msg_template}
            onChange={set("msg_template")}
            hint="Must be an approved template."
          />
          {aisensy ? null : (
            <Field label="Template language" value={draft.msg_language} onChange={set("msg_language")} />
          )}
          {byKey ? (
            <Field
              label="Phone number ID"
              value={draft.msg_phone_number_id}
              onChange={set("msg_phone_number_id")}
              hint="From WhatsApp Manager → API Setup."
            />
          ) : null}
        </div>
        <Blanks
          labels={ORDINAL.slice(0, Math.min(values.length + 1, MOST_BLANKS)).map((nth) => `${nth} blank`)}
          values={values}
          onChange={(next) => set("msg_body_values")(next.join(", "))}
          mayStop
        />
      </>
    );
  }
  const approved = templates.data.filter((t) => t.status === "approved");
  // WHYB Voice's payment-link message first: it is the one written for this.
  approved.sort((a, b) => Number(b.purpose === "payment_link") - Number(a.purpose === "payment_link"));
  const key = (t: { name: string; language: string }) => `${t.name}|${t.language}`;
  const chosen = approved.find((t) => t.name === draft.msg_template && t.language === draft.msg_language);
  const labels = chosen ? blankLabels(chosen) : [];
  return (
    <>
      <label className="block">
        <span className={FIELD_LABEL}>Which message?</span>
        <select
          className={FIELD}
          value={chosen ? key(chosen) : ""}
          onChange={(e) => {
            const picked = approved.find((t) => key(t) === e.target.value);
            onChange({
              ...draft,
              msg_template: picked?.name ?? "",
              msg_language: picked?.language ?? "en",
              msg_phone_number_id: "",
              msg_body_values:
                !picked || picked.purpose === "payment_link"
                  ? PAYMENT_TEMPLATE_BLANKS
                  : blankLabels(picked).slice(0, MOST_BLANKS).map(guessValue).join(", "),
            });
          }}
        >
          <option value="">{approved.length ? "Choose a message" : "No approved messages yet"}</option>
          {approved.map((t) => (
            <option key={t.id} value={key(t)}>
              {lookup(PURPOSE_LABELS, t.purpose) ?? plainWords(t.name)} · {templateLanguageLabel(t.language)}
            </option>
          ))}
        </select>
      </label>
      {draft.msg_template && !chosen ? (
        <p className="text-meta text-warn">The message it used is not approved now. Choose another.</p>
      ) : null}
      {labels.length > MOST_BLANKS ? (
        <p className="text-meta text-warn">It has too many blanks for a payment link. Choose another.</p>
      ) : chosen ? (
        <Blanks labels={labels} values={values} onChange={(next) => set("msg_body_values")(next.join(", "))} />
      ) : null}
    </>
  );
}

function blankLabels(t: { body: string; variables: readonly { label?: string | null }[] }): string[] {
  return placesInUse(t.body, t.variables.length).map((place, i) => t.variables[place]?.label || `Blank ${i + 1}`);
}

/** One plain choice for each blank, in the order the message has them. */
function Blanks({
  labels,
  values,
  onChange,
  mayStop = false,
}: {
  labels: readonly string[];
  values: readonly string[];
  onChange: (next: string[]) => void;
  /** We cannot see how many blanks the message has, so the last ones may be left out. */
  mayStop?: boolean;
}) {
  if (labels.length === 0) return null;
  const filled = labels.map((_, i) => values[i] ?? "");
  return (
    <fieldset className="space-y-2">
      <legend className={FIELD_LABEL}>What goes in the message</legend>
      <div className={BOXES}>
        {labels.map((label, i) => (
          <label key={`${label}-${i}`} className="block">
            <span className={FIELD_LABEL}>{label}</span>
            <select
              className={FIELD}
              value={filled[i]}
              onChange={(e) => onChange(filled.map((v, at) => (at === i ? e.target.value : v)).filter(Boolean))}
            >
              {mayStop || !filled[i] ? <option value="">{mayStop ? "No more blanks" : "Choose"}</option> : null}
              {LINK_VALUES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {filled.includes("link") ? null : (
        <p className="text-meta text-warn">One of them must be the payment link.</p>
      )}
    </fieldset>
  );
}
