"use client";

/**
 * The business on WhatsApp, asked for on OUR screen before Meta's window opens. Everything is
 * optional: what is given fills Meta's window in and goes on the profile afterwards, and what is
 * left out can be added later. The card beside the form shows what customers will see as it is
 * typed.
 */

import { useState } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useWhatsAppProfileForm, type WhatsAppDetails, type WhatsAppProfileForm } from "@/lib/api/whatsapp";

import { ChatProfile, usePictureUrl } from "./ChatProfile";
import { EMPTY_DRAFT, PictureButton, ProfileFields, draftWebsites, type Draft } from "./ProfileFields";

export type BusinessOnWhatsApp = { draft: Draft; picture: Blob | null };

/** The draft as the server takes it: only what was typed. */
export function detailsOf(draft: Draft): WhatsAppDetails {
  const text = (value: string) => value.trim() || undefined;
  const websites = draftWebsites(draft);
  return {
    business_name: text(draft.business_name),
    category: draft.category || undefined,
    description: text(draft.description),
    email: text(draft.email),
    address: text(draft.address),
    websites: websites.length ? websites : undefined,
  };
}

function suggestedDraft(form: WhatsAppProfileForm): Draft {
  const { suggested } = form;
  return {
    ...EMPTY_DRAFT,
    business_name: suggested.business_name ?? "",
    category: suggested.category ?? "",
    description: suggested.description ?? "",
    email: suggested.email ?? "",
    address: suggested.address ?? "",
    website: suggested.websites?.[0] ?? "",
  };
}

type Props = {
  session: Session;
  /** What was typed before, when the owner comes back to it. */
  value: BusinessOnWhatsApp | null;
  /** Handed what is typed so far, so leaving and coming back loses nothing. */
  onBack: (value: BusinessOnWhatsApp) => void;
  onDone: (value: BusinessOnWhatsApp) => void;
};

export function BusinessDetails(props: Props) {
  const form = useWhatsAppProfileForm(props.session);
  if (form.isPending) return <Skeleton rows={6} />;
  // Only with nothing to show: a repeat that fails must not take away what is being typed.
  if (!form.data) {
    return <ProblemNotice what="Your details did not load." error={form.error} onRetry={() => void form.refetch()} />;
  }
  return <DetailsForm {...props} form={form.data} />;
}

function DetailsForm({ value, form, onBack, onDone }: Props & { form: WhatsAppProfileForm }) {
  const [draft, setDraft] = useState<Draft>(() => value?.draft ?? suggestedDraft(form));
  const [picture, setPicture] = useState<Blob | null>(value?.picture ?? null);
  const pictureUrl = usePictureUrl(picture);
  const valid = useFormValidation();
  const category = form.categories.find((c) => c.id === draft.category)?.label ?? null;

  return (
    <form
      noValidate
      onSubmit={valid.onSubmit(() => onDone({ draft, picture }))}
      className="space-y-5"
      aria-labelledby="whatsapp-details"
    >
      <button type="button" className={TEXT_ACTION} onClick={() => onBack({ draft, picture })}>
        ← Other ways to connect
      </button>
      <div>
        <h3 id="whatsapp-details" className="text-body font-semibold text-ink">
          Your business on WhatsApp
        </h3>
        <p className="mt-1 text-body text-ink-muted">Customers see this. You can change it any time.</p>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <ProfileFields before draft={draft} onChange={setDraft} form={form} valid={valid} />
        <div className="space-y-3 max-lg:order-first">
          <ChatProfile
            pictureUrl={pictureUrl}
            details={{
              name: draft.business_name.trim() || null,
              number: null,
              category,
              about: null,
              description: draft.description.trim() || null,
              address: draft.address.trim() || null,
              email: draft.email.trim() || null,
              websites: draftWebsites(draft),
            }}
          />
          <PictureButton label={picture ? "Change picture" : "Add a picture"} onPicture={setPicture} />
        </div>
      </div>
      <div>
        <ActionButton type="submit">Continue</ActionButton>
      </div>
    </form>
  );
}
