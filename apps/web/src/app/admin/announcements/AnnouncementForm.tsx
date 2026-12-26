"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";

import { NoticePill, announcementNotice } from "@/components/noticePill";
import { Combobox } from "@/components/arc/combobox";
import { Field } from "@/components/arc/field";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { todayIST } from "@/components/arc/ist-dates";
import { IstDateTimeField } from "@/components/admin/istDateTimeField";
import { FIELD, FIELD_HINT, FIELD_LABEL } from "@/components/ui";
import { useTenants } from "@/lib/api/admin";

import {
  AUDIENCE_OPTIONS,
  MAX_HEADLINE_CHARS,
  MAX_LINK_LABEL_CHARS,
  MAX_MESSAGE_CHARS,
  TONE_OPTIONS,
  messageLength,
  normaliseMessage,
  type AnnouncementDraft,
  type Audience,
  type DraftErrors,
  type Tone,
} from "./announcementDraft";

/**
 * The composer's fields and its live preview. The preview is the client's own
 * `NoticePill` fed through `announcementNotice`, the mapping the client shell
 * uses, so what is previewed is what is shown. It is `inert`: its link would otherwise take
 * the operator to a client page inside the admin console.
 */
export function AnnouncementForm({
  id,
  draft,
  onChange,
  errors,
  attempts,
  started,
  disabled,
  onSubmit,
}: {
  id: string;
  draft: AnnouncementDraft;
  onChange: (next: AnnouncementDraft) => void;
  errors: DraftErrors;
  /** How many times it was sent with something wrong. Errors are said from the first, never per keystroke. */
  attempts: number;
  /** Clients see it already, so its start is past choosing. */
  started: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  const set = <K extends keyof AnnouncementDraft>(key: K, value: AnnouncementDraft[K]) =>
    onChange({ ...draft, [key]: value });
  const shown = (key: keyof DraftErrors) => (attempts > 0 ? (errors[key] ?? null) : null);
  const length = messageLength(draft.message);
  const over = length > MAX_MESSAGE_CHARS;
  const form = useRef<HTMLFormElement>(null);
  // The button is in the drawer's foot, so the wrong field may be scrolled out of sight.
  useEffect(() => {
    if (attempts > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);
  const near = !over && length >= MAX_MESSAGE_CHARS - 20;

  return (
    <form
      ref={form}
      id={id}
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {/* It stays in view, so the colour is chosen looking at it. */}
      <section
        aria-labelledby={`${id}-preview`}
        className="sticky -top-4 z-sticky -mx-4 -mt-4 space-y-2 border-b border-line bg-surface px-4 py-4 sm:-mx-5 sm:px-5"
      >
        <h3 id={`${id}-preview`} className={`${FIELD_LABEL} font-normal`}>
          How clients will see it
        </h3>
        <div inert className="rounded-card bg-app p-3">
          {normaliseMessage(draft.message) ? (
            <NoticePill
              {...announcementNotice({
                headline: normaliseMessage(draft.headline) || null,
                message: normaliseMessage(draft.message),
                tone: draft.tone,
                link_url: draft.linkUrl.trim() || null,
                link_label: draft.linkLabel.trim() || null,
              })}
              role="region"
              label="Preview of the announcement"
              onDismiss={() => undefined}
            />
          ) : (
            <p className="text-body text-ink-faint">It appears here as you type.</p>
          )}
        </div>
        <p className="text-meta text-ink-muted">
          Shows on every client page until it ends or is closed. Pressed, it opens the whole message.
        </p>
      </section>

      <Field label="What it is" error={shown("headline")} hint={`A few words, up to ${MAX_HEADLINE_CHARS} characters.`}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={draft.headline}
            disabled={disabled}
            placeholder="Slower calls"
            maxLength={MAX_HEADLINE_CHARS}
            onChange={(event) => set("headline", event.target.value)}
            className={FIELD}
          />
        )}
      </Field>

      <Field label="Message" error={shown("message")} hint="Start with when, or how much: the line shows that much. No formatting.">
        {(control) => (
          <div>
            <textarea
              {...control}
              rows={3}
              value={draft.message}
              disabled={disabled}
              aria-describedby={clsx(control["aria-describedby"], `${id}-count`)}
              onChange={(event) => set("message", event.target.value)}
              className={clsx(FIELD, "resize-y")}
            />
            <p
              id={`${id}-count`}
              className={clsx(
                "mt-1 text-right text-xs tabular-nums",
                over ? "font-semibold text-danger" : near ? "text-warn" : "text-ink-muted",
              )}
            >
              {`${length} of ${MAX_MESSAGE_CHARS} characters`}
            </p>
          </div>
        )}
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
        <Field
          label="Link (optional)"
          hint="An https:// address, or a console page such as /billing."
          error={shown("linkUrl")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={draft.linkUrl}
              disabled={disabled}
              placeholder="/billing"
              onChange={(event) => set("linkUrl", event.target.value)}
              className={FIELD}
            />
          )}
        </Field>
        <Field label="Link label (optional)" hint={`Up to ${MAX_LINK_LABEL_CHARS} characters.`} error={shown("linkLabel")}>
          {(control) => (
            <input
              {...control}
              type="text"
              value={draft.linkLabel}
              disabled={disabled}
              placeholder="Learn more"
              maxLength={MAX_LINK_LABEL_CHARS + 10}
              onChange={(event) => set("linkLabel", event.target.value)}
              className={FIELD}
            />
          )}
        </Field>
      </div>

      <Choice
        label="Tone"
        options={TONE_OPTIONS}
        value={draft.tone}
        disabled={disabled}
        onChange={(value) => set("tone", value as Tone)}
      />

      <div className="space-y-3">
        <Choice
          label="Who sees it"
          options={AUDIENCE_OPTIONS}
          value={draft.audience}
          disabled={disabled}
          onChange={(value) => set("audience", value as Audience)}
        />
        {draft.audience === "tenant" ? (
          <TenantPicker
            value={draft.targetTenantId}
            name={draft.targetTenantName}
            error={shown("target")}
            disabled={disabled}
            onChange={(tenantId, name) => onChange({ ...draft, targetTenantId: tenantId, targetTenantName: name })}
          />
        ) : null}
      </div>

      <div className="grid gap-5">
        <IstDateTimeField
          label="Starts"
          hint={started ? "It is showing already." : "Leave empty to show it at once."}
          value={draft.startsAt}
          min={todayIST()}
          clearable={!started}
          disabled={disabled}
          error={shown("startsAt")}
          onChange={(value) => set("startsAt", value)}
        />
        <IstDateTimeField
          label="Ends"
          hint="Leave empty to keep it up until you end it."
          value={draft.endsAt}
          min={todayIST()}
          clearable
          defaultTime="18:00"
          disabled={disabled}
          error={shown("endsAt")}
          onChange={(value) => set("endsAt", value)}
        />
      </div>

    </form>
  );
}

/** One of a few, as one row of short names; what the chosen one means stands under it. */
function Choice({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: { value: string; label: string; hint: string; dot?: string }[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <span className={FIELD_LABEL}>{label}</span>
      <SegmentedControl
        label={label}
        labels
        options={options.map((option) => ({ value: option.value, label: option.label, dot: option.dot, disabled }))}
        value={value}
        onValueChange={onChange}
      />
      <p className={FIELD_HINT}>{options.find((option) => option.value === value)?.hint}</p>
    </div>
  );
}

/** One client, found by typing; the directory search is the server's. */
function TenantPicker({
  value,
  name,
  error,
  disabled,
  onChange,
}: {
  value: string | null;
  name: string | null;
  error: string | null;
  disabled: boolean;
  onChange: (tenantId: string | null, name: string | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  // One directory read per pause in typing, not per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typed), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const tenants = useTenants({ q: query, sort: "name" });
  const rows = tenants.data?.rows;
  const options = (rows ?? []).map((row) => ({ value: row.id, label: row.name, hint: `/c/${row.slug}` }));
  // The chosen client stays an option while a search that does not match it is on screen,
  // so the box keeps showing who was picked.
  if (value && name && !options.some((option) => option.value === value)) {
    options.unshift({ value, label: name, hint: "" });
  }
  return (
    <Combobox
      label="Client"
      hint="Type part of the business name or its address."
      error={error ?? (tenants.error ? "Client search failed. Try again." : null)}
      options={options}
      value={value}
      disabled={disabled}
      placeholder="Search clients"
      onQueryChange={setTyped}
      loading={tenants.isFetching}
      loadingText="Searching clients…"
      emptyText={(typed) => (typed ? `No client matches “${typed}”` : "No clients yet")}
      onChange={(tenantId) =>
        onChange(tenantId, options.find((option) => option.value === tenantId)?.label ?? null)
      }
    />
  );
}
