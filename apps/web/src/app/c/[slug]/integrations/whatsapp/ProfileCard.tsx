"use client";

/**
 * "Customers see your name, picture and address" for a connected number: opened, what Meta holds
 * now, with Change picture and Edit details. The name is Meta's to change, after its own review, so it links there.
 *
 * A profile that could not be read says so. It is never drawn empty, because an owner would take
 * that for a profile that was wiped.
 */

import { useId, useState } from "react";
import { Eye } from "lucide-react";

import { ActionButton, useActionFeedback, type ActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { OpenUnder, RowOpener, SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { Why } from "@/components/why";
import type { Session } from "@/lib/api/client";
import {
  useSaveWhatsAppProfile,
  useWhatsAppProfileForm,
  type PictureToSave,
  type useSaveWhatsAppPicture,
  type useWhatsAppProfile,
  type WhatsAppAccount,
  type WhatsAppProfile,
  type WhatsAppProfileChange,
  type WhatsAppProfileForm,
} from "@/lib/api/whatsapp";

import { ChatProfile, usePictureUrl } from "./ChatProfile";
import { EMPTY_DRAFT, PictureButton, ProfileFields, draftWebsites, type Draft } from "./ProfileFields";

/** Meta's profile as a draft, with what the owner typed before connecting over it while that is
 *  still waiting to be saved. */
export function draftOf(profile: WhatsAppProfile): Draft {
  const { waiting } = profile;
  const websites = waiting?.websites ?? profile.websites;
  return {
    ...EMPTY_DRAFT,
    category: waiting?.category ?? profile.category ?? "",
    about: waiting?.about ?? profile.about ?? "",
    description: waiting?.description ?? profile.description ?? "",
    email: waiting?.email ?? profile.email ?? "",
    address: waiting?.address ?? profile.address ?? "",
    website: websites[0] ?? "",
    second_website: websites[1] ?? "",
  };
}

/** Only what differs from what Meta holds, so a save never rewrites a detail nobody touched. */
export function changeFrom(profile: WhatsAppProfile, draft: Draft): WhatsAppProfileChange {
  const change: WhatsAppProfileChange = {};
  const differs = (key: "category" | "about" | "description" | "email" | "address") => {
    const next = draft[key].trim();
    if (next !== (profile[key] ?? "")) change[key] = next;
  };
  (["category", "about", "description", "email", "address"] as const).forEach(differs);
  const websites = draftWebsites(draft);
  if (websites.join("\n") !== profile.websites.join("\n")) change.websites = websites;
  return change;
}

/** The one save of a picture, owned by the section: the picture chosen before connecting goes out
 *  from there, before this card exists, and its progress and refusal still show here. */
export type PictureSave = {
  mutation: ReturnType<typeof useSaveWhatsAppPicture>;
  feedback: ActionFeedback<PictureToSave>;
};

/** A row of a `SentenceList`, for a number Meta still answers us about. */
export function CustomersSee({
  session,
  account,
  profile,
  canWrite,
  managerUrl,
  picture,
}: {
  session: Session;
  account: WhatsAppAccount;
  profile: ReturnType<typeof useWhatsAppProfile>;
  canWrite: boolean;
  managerUrl: string;
  picture: PictureSave;
}) {
  const form = useWhatsAppProfileForm(session);
  const [editing, setEditing] = useState(false);
  // Meta can take a moment to serve a new picture, so the one just sent is shown until then.
  const sent = picture.mutation.variables?.accountId === account.id ? picture.mutation.variables : undefined;
  const saving = sent !== undefined && picture.mutation.isPending;
  const chosen = usePictureUrl(sent && !picture.mutation.isError ? sent.picture : null);
  const data = profile.data;

  const category = data?.category
    ? (form.data?.categories.find((c) => c.id === data.category)?.label ?? null)
    : null;
  const bare = data && !data.description && !data.address && !data.email && data.websites.length === 0;
  const [open, setOpen] = useState(false);
  // A picture that was refused is said where it was chosen.
  const refused = sent && picture.feedback.error != null;
  const row = { icon: Eye, place: "green", plain: true } as const;

  if (profile.isPending) {
    return (
      <SentenceRow {...row}>
        <Skeleton rows={1} />
      </SentenceRow>
    );
  }
  if (profile.isError) {
    return (
      <SentenceRow {...row}>
        <ProblemNotice what="Your WhatsApp profile did not load." error={profile.error} onRetry={() => void profile.refetch()} />
      </SentenceRow>
    );
  }
  if (data?.state !== "ok") {
    return (
      <SentenceRow
        {...row}
        end={
          <button type="button" className={`${TEXT_ACTION} mx-0 -mr-2`} onClick={() => void profile.refetch()}>
            Try again
          </button>
        }
      >
        <span role="status">Meta did not show us your profile just now.</span>
      </SentenceRow>
    );
  }
  const seen = [
    "name",
    data.picture_url || chosen ? "picture" : null,
    bare ? null : "details",
  ].filter((part) => part !== null);
  return (
    <SentenceRow {...row} end={<RowOpener label="Change" about="how customers see you" open={open || Boolean(refused)} onPress={() => setOpen(!open)} />}>
      Customers see{" "}
      <b className="font-semibold">
        {seen.length < 2 ? "only your name" : `your ${seen.slice(0, -1).join(", ")} and ${seen.at(-1)}`}
      </b>
      {account.profile_error && !account.setup_error ? (
        <span role="status" className="mt-0.5 block text-meta text-warn">
          Your details are not on WhatsApp yet.{" "}
          {account.profile_error === "whatsapp_profile_refused"
            ? "Meta refused one of them. Press Change to fix it."
            : "Meta was busy. Press Check now to try again."}
        </span>
      ) : bare ? (
        <span className="mt-0.5 block text-meta text-ink-muted">Add what you do and where you are.</span>
      ) : null}
      <OpenUnder open={open || Boolean(refused)}>
        <div className="space-y-3">
          <ChatProfile
            pictureUrl={chosen ?? data.picture_url}
            missing={bare ? "No details yet." : undefined}
            details={{
              name: account.verified_name,
              number: account.display_phone_number,
              category,
              about: data.about,
              description: data.description,
              address: data.address,
              email: data.email,
              websites: data.websites,
            }}
          />
          <div className="flex flex-wrap items-start gap-2">
            <PictureButton
              label={saving ? "Saving picture…" : data.picture_url || chosen ? "Change picture" : "Add a picture"}
              disabled={!canWrite || picture.mutation.isPending}
              onPicture={(made) => picture.feedback.run({ accountId: account.id, picture: made })}
            />
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              disabled={!canWrite || !form.data}
              onClick={() => setEditing(true)}
            >
              Edit details
            </button>
          </div>
          {refused && <ProblemNotice error={picture.feedback.error} onRetry={() => picture.feedback.run(sent)} />}
          {/* A declined name has this same way out on its own step. */}
          {account.name_status !== "DECLINED" && <p className="flex flex-wrap items-center gap-x-4 text-meta text-ink-muted">
            <a href={managerUrl} target="_blank" rel="noreferrer" className={TEXT_ACTION}>
              Change the name in Meta
            </a>
            <Why inline about="Change the name in Meta">
              Meta checks every new name before customers see it, so the name is changed in WhatsApp
              Manager. Everything else here you change on this page.
            </Why>
          </p>}
        </div>
      </OpenUnder>
      {editing && data && form.data && (
        <EditDetails
          session={session}
          accountId={account.id}
          profile={data}
          form={form.data}
          onClose={() => setEditing(false)}
        />
      )}
    </SentenceRow>
  );
}

function EditDetails({
  session,
  accountId,
  profile,
  form,
  onClose,
}: {
  session: Session;
  accountId: string;
  profile: WhatsAppProfile;
  form: WhatsAppProfileForm;
  onClose: () => void;
}) {
  const formId = useId();
  // Read once: a live update behind the drawer must not change what is being typed.
  const [held] = useState(profile);
  const [draft, setDraft] = useState<Draft>(() => draftOf(profile));
  const save = useSaveWhatsAppProfile(session, accountId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: "Profile saved" });
  const valid = useFormValidation();
  const change = changeFrom(held, draft);
  const changed = Object.keys(change).length > 0;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Edit details"
      description="Saved to your WhatsApp profile at Meta."
      dirty={changed && !save.isPending}
      footer={
        <>
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            type="submit"
            form={formId}
            status={feedback.status}
            retryable={feedback.retryable}
            disabled={!changed}
            pendingLabel="Saving…"
          >
            Save
          </ActionButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="space-y-4"
        onSubmit={valid.onSubmit(() => save.mutate(change, { onSuccess: onClose }))}
      >
        <ProfileFields draft={draft} onChange={setDraft} form={form} valid={valid} />
        {/* Last, beside the button: the form is taller than the drawer. */}
        {feedback.error != null && <ProblemNotice error={feedback.error} />}
      </form>
    </Drawer>
  );
}
