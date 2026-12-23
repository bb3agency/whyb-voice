"use client";

/**
 * The business details on a WhatsApp profile, as one set of fields: typed before Meta's window
 * opens, and edited afterwards. The limits are Meta's, sent by the server, so a person is stopped
 * at the box and not by a refusal; what Meta refuses for its own reasons comes back in its words.
 */

import { useId, useRef, type ReactNode } from "react";

import { ActionButton, useAsyncAction } from "@/components/arc/feedback";
import type { FormValidation } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL } from "@/components/ui";
import type { WhatsAppProfileForm } from "@/lib/api/whatsapp";
import { squarePicture } from "@/lib/squarePicture";

import { roomLabel } from "../../agents/panels/openingLineFix";

export type Draft = {
  business_name: string;
  category: string;
  about: string;
  description: string;
  email: string;
  address: string;
  website: string;
  second_website: string;
};

export const EMPTY_DRAFT: Draft = {
  business_name: "",
  category: "",
  about: "",
  description: "",
  email: "",
  address: "",
  website: "",
  second_website: "",
};

/** The web addresses of a draft, in order, without the empty ones. */
export function draftWebsites(draft: Draft): string[] {
  return [draft.website, draft.second_website].map((site) => site.trim()).filter(Boolean);
}

/** "www.shop.in" typed as people type it; Meta wants the https:// in front. */
export function withScheme(site: string): string {
  const typed = site.trim();
  return typed === "" || /^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`;
}

function Labelled({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      {children}
      {hint}
    </div>
  );
}

export function ProfileFields({
  draft,
  onChange,
  form,
  valid,
  before = false,
}: {
  draft: Draft;
  onChange: (next: Draft) => void;
  form: WhatsAppProfileForm;
  valid: FormValidation;
  /** Before connecting the name is asked for too; afterwards only Meta can change it. */
  before?: boolean;
}) {
  const hintId = useId();
  const { limits, categories } = form;
  const set = (key: keyof Draft) => (event: { target: { value: string } }) =>
    onChange({ ...draft, [key]: event.target.value });
  const room = roomLabel(draft.description, limits.description);
  const category = valid.field("category", "Pick a category.");
  const description = valid.field("description", "Write a line about your business.", hintId);
  const email = valid.field("email", "Enter an email address.");
  const address = valid.field("address", "Enter your address.");
  const website = valid.field("website", "Enter a web address.");
  const name = valid.field("business_name", "Enter your business name.");
  const about = valid.field("about", "Write a few words.");
  const second = valid.field("second_website", "Enter a web address.");

  return (
    <div className="space-y-4">
      {before && (
        <Labelled id={name.id} label="Business name">
          <input
            {...name}
            type="text"
            autoComplete="organization"
            className={FIELD}
            value={draft.business_name}
            maxLength={limits.business_name}
            onChange={set("business_name")}
          />
          {valid.error("business_name")}
        </Labelled>
      )}
      <Labelled id={category.id} label="Category">
        <select {...category} className={FIELD} value={draft.category} onChange={set("category")}>
          <option value="">{before ? "Choose one" : "Not set"}</option>
          {categories.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        {valid.error("category")}
      </Labelled>
      <Labelled
        id={description.id}
        label="What you do"
        hint={
          // What we filled in for them can be longer than Meta takes.
          <span id={hintId} className={room.over ? "mt-1 block text-meta text-danger" : FIELD_HINT}>
            {room.label}
          </span>
        }
      >
        <textarea
          {...description}
          rows={3}
          className={FIELD}
          value={draft.description}
          maxLength={limits.description}
          onChange={set("description")}
        />
        {valid.error("description")}
      </Labelled>
      <Labelled id={website.id} label="Website">
        <input
          {...website}
          type="url"
          inputMode="url"
          autoComplete="url"
          placeholder="https://"
          className={FIELD}
          value={draft.website}
          maxLength={limits.website}
          onChange={set("website")}
          onBlur={() => onChange({ ...draft, website: withScheme(draft.website) })}
        />
        {valid.error("website")}
      </Labelled>
      {!before && (draft.website || draft.second_website) && (
        <Labelled id={second.id} label="Another web page">
          <input
            {...second}
            type="url"
            inputMode="url"
            placeholder="https://"
            className={FIELD}
            value={draft.second_website}
            maxLength={limits.website}
            onChange={set("second_website")}
            onBlur={() => onChange({ ...draft, second_website: withScheme(draft.second_website) })}
          />
          {valid.error("second_website")}
        </Labelled>
      )}
      <Labelled id={email.id} label="Email">
        <input
          {...email}
          type="email"
          autoComplete="email"
          className={FIELD}
          value={draft.email}
          maxLength={limits.email}
          onChange={set("email")}
        />
        {valid.error("email")}
      </Labelled>
      <Labelled id={address.id} label="Address">
        <textarea
          {...address}
          rows={2}
          autoComplete="street-address"
          className={FIELD}
          value={draft.address}
          maxLength={limits.address}
          onChange={set("address")}
        />
        {valid.error("address")}
      </Labelled>
      {!before && (
        <Labelled id={about.id} label="Short line under your name">
          <input
            {...about}
            type="text"
            className={FIELD}
            value={draft.about}
            maxLength={limits.about}
            onChange={set("about")}
          />
          {valid.error("about")}
        </Labelled>
      )}
    </div>
  );
}

/** The button that picks a picture. The file is made square here, so what is previewed is what
 *  is sent. */
export function PictureButton({
  label,
  disabled,
  onPicture,
}: {
  label: string;
  disabled?: boolean;
  onPicture: (picture: Blob) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const made = useAsyncAction<File>(async (file) => onPicture(await squarePicture(file)), {
    errorDisplay: "inline",
  });
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <ActionButton
        variant="secondary-sm"
        // The picture itself is the success, and its own words the failure.
        status={made.status === "pending" ? "pending" : "idle"}
        pendingLabel="Opening…"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {label}
      </ActionButton>
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label={label}
        // The button is the control; this only holds the browser's file dialog.
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared, so choosing the same file again is a change the browser reports.
          event.target.value = "";
          if (file) made.run(file);
        }}
      />
      {made.error != null && (
        <span role="alert" className="text-meta text-danger">
          {made.error instanceof Error ? made.error.message : "We could not open that picture."}
        </span>
      )}
    </span>
  );
}
