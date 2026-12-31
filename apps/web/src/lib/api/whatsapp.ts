"use client";

/**
 * The client's own WhatsApp, connected through Meta's Embedded Signup (D-784), its message
 * templates, and the operator's view of every client's.
 *
 * Connecting is three calls: `POST /v1/whatsapp/signup` hands back what Meta's window needs
 * (and a single-use state), Meta's window runs in the browser (`lib/facebookSignup.ts`), and
 * `POST /v1/whatsapp/connect` sends Meta's code to the server, which must exchange it within
 * 5 minutes. The PIN in the connect answer is shown once: WHYB Voice never stores it.
 */

import { useMutation, useQuery, useQueryClient, type Query, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";

import { baseOf, languageLabel } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";

import { adminSession } from "./operatorSession";
import { apiRequest, apiUpload, type Session } from "./client";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type WhatsAppOverview = Schemas["WhatsAppOverviewOut"];
export type WhatsAppAccount = Schemas["WhatsAppAccountOut"];
export type WhatsAppSignup = Schemas["WhatsAppSignupOut"];
export type WhatsAppConnectInput = Schemas["WhatsAppConnectIn"];
export type WhatsAppConnected = Schemas["WhatsAppConnectOut"];
export type WhatsAppTemplate = Schemas["WhatsAppTemplateOut"];
export type WhatsAppTemplateInput = Schemas["WhatsAppTemplateIn"];
export type WhatsAppTemplateEdit = Schemas["TemplateEditIn"];
export type WordingRequest = Schemas["WordingIn"];
export type Wording = Schemas["WordingOut"];
export type AdminWhatsApp = Schemas["AdminWhatsAppOut"];
export type WhatsAppProfile = Schemas["WhatsAppProfileOut"];
export type WhatsAppProfileForm = Schemas["WhatsAppProfileFormOut"];
export type WhatsAppProfileChange = Schemas["ProfileFields"];
export type WhatsAppDetails = Schemas["ProfileDraft"];
export type WhatsAppSent = Schemas["WhatsAppSentOut"];
export type SignupChoice = Schemas["WhatsAppSignupIn"]["choice"];

export const WHATSAPP_PATH = "/v1/whatsapp";

/** The WhatsApp section's id on the Integrations screen, which is where WhatsApp is connected. */
export const WHATSAPP_ANCHOR = "whatsapp";

/** Where a "Connect WhatsApp" link goes: the Integrations screen, at its WhatsApp section. */
export function whatsappConnectPath(slug: string): string {
  return `/c/${slug}/integrations#${WHATSAPP_ANCHOR}`;
}

export const whatsappKeys = {
  overview: (org: string) => ["whatsapp", org] as const,
  templates: (org: string) => ["whatsapp", org, "templates"] as const,
  profile: (org: string, accountId: string) => ["whatsapp-profile", org, accountId] as const,
  profileForm: (org: string) => ["whatsapp-form", org] as const,
  history: (org: string, accountId: string) => ["whatsapp-history", org, accountId] as const,
  admin: () => ["admin", "whatsapp"] as const,
};

/** Meta reviews a template in "up to 24 hours" (templates/template-review.md, 15 Oct 2026). */
export const TEMPLATE_REVIEW_HOURS = 24;

/** A template language's name, Meta's code read through the one names table
 *  (`lib/languageNames`): "te" is Telugu, "en_GB" English (UK). */
export function templateLanguageLabel(code: string): string {
  return languageLabel(code);
}

/**
 * The Meta codes a client may write a template in: the base code of each language the
 * server offers this account (`useAgentLanguages`), each once, in its order. Meta codes
 * Telugu `te`, Hindi `hi`, English `en`, Tamil `ta`, Kannada `kn`, Malayalam `ml`, Marathi
 * `mr` (developers.facebook.com/docs/whatsapp/business-management-api/message-templates/
 * supported-languages, read 21 Nov 2026).
 */
export function templateLanguages(offered: readonly string[]): string[] {
  return [...new Set(offered.map(baseOf).filter(Boolean))];
}

/** What each of WHYB Voice's own templates is for, in the owner's words. */
export const PURPOSE_LABELS: Record<string, string> = {
  booking_confirmed: "Booking confirmed",
  details_requested: "The details you asked for",
  payment_link: "Payment link",
  callback_time: "Call-back time",
  missed_call: "Missed your call",
  save_number: "Save our number",
  booking_note: "Booking confirmed, sent at once",
  booking_place: "Booking confirmed, with your address",
  booking_reminder: "Booking reminder",
  booking_missed: "Missed booking",
  booking_after: "After the visit",
};

/** Messages WHYB Voice sends to callers by itself once the owner switches them on (`callerMessages`,
 *  and those of a booking), so no agent is offered them to send during a call. */
export const SENT_BY_ITSELF: readonly string[] = [
  "missed_call",
  "save_number",
  "booking_note",
  "booking_place",
  "booking_reminder",
  "booking_missed",
  "booking_after",
];

/**
 * Meta's rejection reason codes, as the change the owner should make. The three named are
 * the ones the template-review guide in our vendor-docs mirror documents (pages/meta/
 * template-review.md:48-80, mirrored 7 Oct 2026); any other code gets the plain fallback
 * rather than the raw code.
 */
export const REJECTION_REASONS: Record<string, string> = {
  INVALID_FORMAT: "Start and end with your own words, and check each detail.",
  TAG_CONTENT_MISMATCH: "The type or language does not match the message. Pick the right one.",
  INCORRECT_CATEGORY: "Meta says the type is wrong. If it sells something, pick Marketing.",
  PROMOTIONAL: "Meta read it as an advert. Pick Marketing, or take out the offer.",
  ABUSIVE_CONTENT: "Meta says it breaks their rules. Change the wording.",
  SCAM: "Meta says it breaks their rules. Change the wording.",
};

/**
 * Why Meta paused or turned off a template, from `other_info.title` on Meta's template
 * webhook (webhooks/reference/message_template_status_update, read 18 Dec 2026).
 */
export const PAUSE_REASONS: Record<string, string> = {
  FIRST_PAUSE: "Customers blocked or reported it, so Meta paused it for now.",
  SECOND_PAUSE: "Customers blocked or reported it again, so Meta paused it for now.",
  RATE_LIMITING_PAUSE: "Meta paused it for now. Too many were sent at once.",
  DISABLED: "Meta switched it off for good after repeated pauses. Write a new one.",
};

/** Why Meta turned a template down, paused or turned it off, in the owner's words; never the raw code. */
export function rejectionReason(code: string | null): string {
  return (
    (code ? (lookup(REJECTION_REASONS, code) ?? lookup(PAUSE_REASONS, code)) : undefined) ??
    "Meta gave no reason we can show. Change the wording and send it again."
  );
}

/**
 * Meta's error code on a message that did not arrive, as the owner reads it. The codes and
 * their meanings are Meta's error-code reference (whatsapp/support/error-codes, read
 * 18 Dec 2026); any other code gets the plain fallback.
 */
export const SEND_ERRORS: Record<string, string> = {
  "131026": "The person is not on WhatsApp, or their app is too old.",
  "131042": "Meta could not take payment. Check it in WhatsApp Manager.",
  "131047": "More than 24 hours since they wrote. Only a template can go.",
  "131048": "Meta is limiting your number after blocks or spam reports.",
  "131049": "Meta held back a marketing message to that person.",
  "131050": "The person stopped marketing messages from you.",
  "131031": "Meta has restricted your account. Check WhatsApp Manager.",
  "132001": "The template is not approved in that language.",
  "132015": "Meta paused the template after reports from customers.",
  "132016": "Meta switched the template off for good. Write a new one.",
  "130429": "Too many messages at once. Meta will take more shortly.",
  "131000": "Meta could not send it. Try again later.",
};

export function sendErrorWords(code: string | null): string {
  return (code ? lookup(SEND_ERRORS, code) : undefined) ?? "Meta did not deliver it.";
}

/**
 * Meta's account events (`account_update`, read 18 Dec 2026) that change what the owner
 * should do. Anything unlisted is not shown: most events are routine.
 */
export const ACCOUNT_ALERTS: Record<string, string> = {
  DISABLE: "Meta has switched off your WhatsApp account.",
  DISABLED_UPDATE: "Meta has changed your account's status.",
  SCHEDULE_FOR_DISABLE: "Meta plans to switch off your WhatsApp account.",
  ACCOUNT_VIOLATION: "Meta says your account broke their rules.",
  ACCOUNT_RESTRICTION: "Meta has restricted your WhatsApp account.",
  RESTRICTED_BIZ_INITIATED_MESSAGING: "Meta has stopped your number starting chats for now.",
  RESTRICTED_CUSTOMER_INITIATED_MESSAGING: "Meta has stopped your number replying for now.",
  ACCOUNT_DELETED: "This WhatsApp account was deleted in Meta.",
  ACCOUNT_OFFBOARDED: "Your number was moved off this account in Meta.",
  BUSINESS_VERIFICATION_REJECTED: "Meta did not verify your business.",
  ACCOUNT_REVIEW_REJECTED: "Meta did not approve your WhatsApp account.",
};

export function accountAlertWords(code: string | null): string | null {
  return code ? (lookup(ACCOUNT_ALERTS, code) ?? null) : null;
}

/** Meta's quality rating on the number, as a word and a tone. */
export function qualityLabel(rating: string | null): { text: string; tone: "ok" | "warn" | "stop" } | null {
  switch ((rating ?? "").toUpperCase()) {
    case "GREEN":
      return { text: "Quality high", tone: "ok" };
    case "YELLOW":
      return { text: "Quality medium", tone: "warn" };
    case "RED":
      return { text: "Quality low", tone: "stop" };
    default:
      return null;
  }
}

/**
 * Meta's messaging limit (`TIER_250`, `TIER_2K`, `TIER_UNLIMITED`) as a number of people a
 * day, read from the tier's own name so a tier Meta adds needs no change here. Meta counts
 * unique people messaged outside a customer service window in a moving 24 hours, and the
 * limit is shared by every number in the business portfolio
 * (developers.facebook.com/docs/whatsapp/messaging-limits, read 18 Dec 2026).
 */
export function limitLabel(tier: string | null): string | null {
  const word = (tier ?? "").toUpperCase();
  if (word === "TIER_UNLIMITED") return "No daily limit";
  const match = /^TIER_(\d+)(K?)$/.exec(word);
  if (!match) return null;
  const people = Number(match[1]) * (match[2] ? 1000 : 1);
  return `Up to ${people.toLocaleString("en-IN")} new chats a day`;
}

/** A template's state as the owner reads it, and how loud it is. */
export function templateState(status: string): { text: string; tone: "ok" | "warn" | "stop" | "neutral" } {
  switch (status) {
    case "approved":
      return { text: "Approved", tone: "ok" };
    case "pending":
    case "draft":
      return { text: "Waiting for Meta", tone: "neutral" };
    case "rejected":
      return { text: "Rejected by Meta", tone: "stop" };
    case "paused":
      return { text: "Paused by Meta", tone: "warn" };
    case "disabled":
      return { text: "Switched off by Meta", tone: "stop" };
    case "submit_failed":
      return { text: "Not sent to Meta", tone: "warn" };
    default:
      return { text: "Removed", tone: "neutral" };
  }
}

/**
 * Why Meta declined the business name, from `rejection_reason` on its webhook (webhooks/
 * reference/phone_number_name_update, read 19 Dec 2026).
 */
export const NAME_REJECTIONS: Record<string, string> = {
  NAME_EMPLOYEE_ISSUE: "It has a person's name in it.",
  NAME_INDIVIDUAL_ISSUE: "It has a person's name in it.",
  NAME_ENDCLIENT_NOTRELATED: "It has another business's name in it.",
  NAME_FORMAT_UNACCEPTABLE: "Meta does not allow the way it is written.",
  NAME_NOT_CONSISTENT: "It does not match your business's other pages.",
};

export function nameRejection(code: string | null): string {
  return (code ? lookup(NAME_REJECTIONS, code) : undefined) ?? "Meta did not say why.";
}

/** The blanks a template body uses, in order: `{{1}}`, `{{2}}`… */
export function templateBlanks(body: string): number[] {
  const seen = new Set<number>();
  for (const match of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) seen.add(Number(match[1]));
  return [...seen].sort((a, b) => a - b);
}

/** The body with each blank filled by its example, for the preview. */
export function fillTemplate(body: string, examples: readonly string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => examples[Number(n) - 1] || whole);
}

/** A template name Meta accepts, from words the owner typed ("Order ready!" → "order_ready"). */
export function templateNameFrom(words: string): string {
  return words
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function useWhatsApp(session: Session, enabled = true): UseQueryResult<WhatsAppOverview> {
  return useQuery({
    enabled,
    queryKey: whatsappKeys.overview(session.orgSlug),
    queryFn: () => apiRequest<WhatsAppOverview>(session, WHATSAPP_PATH),
  });
}

export function useWhatsAppTemplates(session: Session, enabled = true): UseQueryResult<WhatsAppTemplate[]> {
  return useQuery({
    queryKey: whatsappKeys.templates(session.orgSlug),
    enabled,
    queryFn: () => apiRequest<WhatsAppTemplate[]>(session, `${WHATSAPP_PATH}/templates`),
  });
}

/** Everything on the screen about the connection. Called when a write FAILS too: a connect whose
 *  answer was lost on the way may still have connected, and the server is who knows. */
function refreshConnection(client: QueryClient, session: Session): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: whatsappKeys.overview(session.orgSlug) }),
    client.invalidateQueries({ queryKey: ["whatsapp-profile", session.orgSlug] }),
  ]);
}

export function useBeginSignup(session: Session) {
  return useMutation({
    mutationFn: (body: { choice: SignupChoice; details?: WhatsAppDetails }) =>
      apiRequest<WhatsAppSignup>(session, `${WHATSAPP_PATH}/signup`, { method: "POST", body }),
  });
}

const PROFILE_AGAIN_MS = 20_000;

/** How customers see the number, read from Meta. */
export function useWhatsAppProfile(session: Session, accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: whatsappKeys.profile(session.orgSlug, accountId),
    enabled,
    // Meta being busy passes by itself, and nothing announces that it has.
    refetchInterval: untilRefused((query: Query<WhatsAppProfile>) =>
      query.state.data?.state === "unavailable" ? PROFILE_AGAIN_MS : false,
    ),
    queryFn: () =>
      apiRequest<WhatsAppProfile>(session, `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/profile`),
  });
}

/** What the profile form starts from: known details, Meta's categories and its limits. */
export function useWhatsAppProfileForm(session: Session, enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.profileForm(session.orgSlug),
    enabled,
    queryFn: () => apiRequest<WhatsAppProfileForm>(session, `${WHATSAPP_PATH}/profile-form`),
  });
}

export function useSaveWhatsAppProfile(session: Session, accountId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppProfileChange) =>
      apiRequest<WhatsAppProfile>(session, `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/profile`, {
        method: "PATCH",
        body,
      }),
    onSuccess: (profile) => {
      client.setQueryData(whatsappKeys.profile(session.orgSlug, accountId), profile);
      return client.invalidateQueries({ queryKey: whatsappKeys.overview(session.orgSlug) });
    },
    // A refusal can mean Meta no longer takes our key, which only a fresh read finds out.
    onError: () => refreshConnection(client, session),
  });
}

export type PictureToSave = { accountId: string; picture: Blob };

export function useSaveWhatsAppPicture(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, picture }: PictureToSave) => {
      const form = new FormData();
      form.append("file", picture, "profile.jpg");
      return apiUpload<WhatsAppProfile>(
        session,
        `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/picture`,
        form,
      );
    },
    onSuccess: (profile, { accountId }) =>
      client.setQueryData(whatsappKeys.profile(session.orgSlug, accountId), profile),
    onError: () => refreshConnection(client, session),
  });
}

export function useWhatsAppHistory(session: Session, accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: whatsappKeys.history(session.orgSlug, accountId),
    enabled,
    queryFn: () =>
      apiRequest<WhatsAppSent[]>(session, `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/history`),
  });
}

export function useConnectWhatsApp(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppConnectInput) =>
      apiRequest<WhatsAppConnected>(session, `${WHATSAPP_PATH}/connect`, { method: "POST", body }),
    onSettled: () => refreshConnection(client, session),
  });
}

export function useFinishWhatsApp(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) =>
      apiRequest<WhatsAppConnected>(
        session,
        `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/finish`,
        { method: "POST" },
      ),
    onSettled: () => refreshConnection(client, session),
  });
}

/** A new two-step PIN for the number. The answer holds it once; nothing here keeps it. */
export function useNewWhatsAppPin(session: Session) {
  return useMutation({
    mutationFn: (accountId: string) =>
      apiRequest<Schemas["WhatsAppPinOut"]>(
        session,
        `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/pin`,
        { method: "POST" },
      ),
    gcTime: 0,
  });
}

export function useDisconnectWhatsApp(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) =>
      apiRequest<WhatsAppAccount>(
        session,
        `${WHATSAPP_PATH}/accounts/${encodeURIComponent(accountId)}/disconnect`,
        { method: "POST" },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: whatsappKeys.overview(session.orgSlug) });
      // Its key is gone with it: the account list, and the agents whose actions used it.
      void client.invalidateQueries({ queryKey: ["actions"] });
    },
  });
}

export function useCreateTemplate(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppTemplateInput) =>
      apiRequest<WhatsAppTemplate>(session, `${WHATSAPP_PATH}/templates`, { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: whatsappKeys.templates(session.orgSlug) }),
  });
}

export function useEditTemplate(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: WhatsAppTemplateEdit }) =>
      apiRequest<WhatsAppTemplate>(session, `${WHATSAPP_PATH}/templates/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: change,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: whatsappKeys.templates(session.orgSlug) });
      // A message to callers waits while Meta checks its new words.
      void client.invalidateQueries({ queryKey: ["whatsapp-callers", session.orgSlug] });
    },
  });
}

/** How often a message the AI is writing is asked after. It takes a few seconds. */
const WORDING_POLL_MS = 1_500;

/**
 * One piece of AI writing: asked for, waited for, read once. `answer` is the finished piece or
 * the failed one; it belongs to this box only, so nothing is cached past it.
 */
export function useAskForWording(session: Session) {
  const [asked, setAsked] = useState<{ accountId: string; id: string } | null>(null);
  const start = useMutation({
    mutationFn: (body: WordingRequest) =>
      apiRequest<Wording>(session, `${WHATSAPP_PATH}/wording`, { method: "POST", body }),
    onSuccess: (piece, body) => setAsked({ accountId: body.account_id, id: piece.id }),
  });
  const piece = useQuery({
    queryKey: ["whatsapp-wording", session.orgSlug, asked?.id],
    enabled: asked !== null,
    queryFn: () =>
      apiRequest<Wording>(session, `${WHATSAPP_PATH}/accounts/${asked!.accountId}/wording/${asked!.id}`),
    refetchInterval: untilRefused((query: Query<Wording>) =>
      !query.state.data || query.state.data.state === "writing" ? WORDING_POLL_MS : false,
    ),
    gcTime: 0,
  });
  const answer = piece.data && piece.data.state !== "writing" ? piece.data : null;
  const error = start.error ?? (piece.data ? null : piece.error);
  return {
    ask: (body: WordingRequest) => {
      setAsked(null);
      start.mutate(body);
    },
    clear: () => {
      setAsked(null);
      start.reset();
    },
    waiting: start.isPending || (asked !== null && answer === null && error == null),
    answer,
    error,
  };
}

export function useAdminWhatsApp(enabled = true): UseQueryResult<AdminWhatsApp> {
  return useQuery({
    queryKey: whatsappKeys.admin(),
    queryFn: () => apiRequest<AdminWhatsApp>(adminSession(), "/v1/admin/whatsapp"),
    enabled,
  });
}
