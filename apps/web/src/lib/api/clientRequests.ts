"use client";

/**
 * What a client asks us for, and our yes or no (D-1225, `apps/api/tenancy/client_requests.py`).
 *
 *   GET  /v1/client-requests                  what the account asked, and our answers
 *   POST /v1/client-requests                  ask
 *   POST /v1/client-requests/{id}/withdraw    take one back while it waits
 *   GET  /v1/admin/client-requests            every client's open requests
 *   POST /v1/admin/.../{id}/approve|decline   our answer
 */

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";

import { adminSession, confirmedAdminRequest } from "./operatorSession";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

export type ClientRequest = components["schemas"]["ClientRequestOut"];
export type ClientRequests = components["schemas"]["ClientRequestsOut"];
export type ClientRequestIn = components["schemas"]["ClientRequestIn"];
export type RequestKind = ClientRequestIn["kind"];
export type OpenClientRequest = components["schemas"]["OpenClientRequestOut"];

/** The longest note or answer the server keeps (`CLIENT_REQUEST_TEXT_MAX`). */
export const REQUEST_TEXT_MAX = 280;

export interface RequestWords {
  /** The box's question, answered yes or no. */
  title: string;
  /** What happens on a yes, in a sentence or two. */
  body: string;
  /** A field for what we need to know. `required` as the server's registry has it. */
  note?: { label: string; hint?: string; required: boolean };
  /** Our yes opens it for good, so asking again is refused (the server's `opens` kinds). */
  once?: true;
}

/**
 * The yes or no question of each kind. Typed by the server's own list, so a kind added there
 * without its words here fails the build.
 */
export const REQUEST_WORDS: Record<RequestKind, RequestWords> = {
  older_credit_history: {
    title: "Ask us for your older entries?",
    body: "We open every entry in your credit history, back to your first payment.",
    once: true,
  },
  bigger_downloads: {
    title: "Ask us for bigger files?",
    body: "One file can then hold more of your leads and calls.",
    once: true,
  },
  all_lead_filters: {
    title: "Ask us for every filter?",
    body: "Leads then has a filter for each detail your agents note. The page may open a little slower.",
    once: true,
  },
  full_numbers: {
    title: "Ask us to send full phone numbers?",
    body: "This destination then gets each caller's whole number instead of a masked one.",
  },
  not_finance: {
    title: "Ask us to check your business?",
    body: "If no finance or insurance regulator licenses you, we let your agents call out.",
    note: { label: "What does your business do?", required: false },
  },
  email_block: {
    title: "Ask us to look at this address?",
    body: "We check that it is yours, then send email to it again.",
  },
  connect_service: {
    title: "Ask us to add this service?",
    body: "We tell you here when it is ready to connect.",
    note: { label: "Anything we should know?", hint: "Optional.", required: false },
  },
  model_tier: {
    title: "Ask us to switch this model on?",
    body: "Your calls use our standard model until then.",
  },
  phone_number: {
    title: "Ask us for a phone number?",
    body: "We add one here for you.",
    note: { label: "Which city?", required: true },
  },
  business_details: {
    title: "Ask us to change your business details?",
    body: "We check the change and correct it for you.",
    note: { label: "What should change?", hint: "Say what it should be now.", required: true },
  },
  gst_details: {
    title: "Send us your GST registration?",
    body: "Your number needs it. We add it to your application.",
    note: { label: "Your GSTIN", hint: "Or tell us you have none.", required: true },
  },
  dlt_registration: {
    title: "Ask us about your DLT registration?",
    body: "We file it or find out what the registrar needs, and tell you here.",
  },
  lead_ads_answers: {
    title: "Ask us to collect your lead ads' answers?",
    body: "We connect your Page. Answers kept until then are read too.",
  },
  identity_check: {
    title: "Ask us to check your business another way?",
    body: "DigiLocker is down, so we look for another way and tell you here.",
  },
  ai_notice_check: {
    title: "Ask us to check this agent?",
    body: "We look at this call and at how the agent opens its calls.",
  },
  change_email: {
    title: "Ask us to change an email address?",
    body: "We email the new address an invitation. The old one works until they accept it.",
    note: { label: "Which address, and what should it be?", required: true },
  },
  commitment: {
    title: "Talk to us about a lower price?",
    body: "We call you, then send an offer to your Billing page.",
    note: { label: "About how much will you spend a month?", hint: "A guess is fine.", required: true },
  },
};

const clientRequestsKey = (session: Session) => ["client-requests", session.orgSlug] as const;

export function useClientRequests(session: Session): UseQueryResult<ClientRequests> {
  return useQuery({
    queryKey: clientRequestsKey(session),
    queryFn: () => apiRequest<ClientRequests>(session, "/v1/client-requests"),
  });
}

/** The account's newest request of this kind about this one thing, if there is one to show. */
export function requestFor(found: ClientRequests | undefined, kind: RequestKind, subject = ""): ClientRequest | undefined {
  return found?.requests.find((each) => each.kind === kind && each.subject === subject);
}

/** Asking twice while the first waits is answered with the first, so a double tap is harmless. */
export function useAskUs(session: Session): UseMutationResult<ClientRequest, Error, ClientRequestIn> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: ClientRequestIn) =>
      apiRequest<ClientRequest>(session, "/v1/client-requests", { method: "POST", body: payload }),
    onSuccess: (made) => {
      client.setQueryData<ClientRequests>(clientRequestsKey(session), (old) => ({
        requests: [made, ...(old?.requests ?? []).filter((each) => each.kind !== made.kind || each.subject !== made.subject)],
      }));
      void client.invalidateQueries({ queryKey: clientRequestsKey(session) });
    },
  });
}

/** Taken back, it leaves the list, and may be asked again at once. */
export function useTakeBackRequest(session: Session): UseMutationResult<ClientRequest, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest<ClientRequest>(session, `/v1/client-requests/${id}/withdraw`, { method: "POST" }),
    // Answered meanwhile is refused, and the place that asked then shows our answer.
    onSettled: () => client.invalidateQueries({ queryKey: clientRequestsKey(session) }),
  });
}

// --- the operator's side -----------------------------------------------------------------------

export const OPEN_CLIENT_REQUESTS_KEY = ["admin", "client-requests"] as const;
export const OPEN_CLIENT_REQUESTS_PATH = "/v1/admin/client-requests";

/** `enabled` false for an account whose request could only be refused. */
export function useOpenClientRequests(enabled = true): UseQueryResult<OpenClientRequest[]> {
  return useQuery({
    queryKey: OPEN_CLIENT_REQUESTS_KEY,
    queryFn: () => apiRequest<OpenClientRequest[]>(adminSession(), OPEN_CLIENT_REQUESTS_PATH),
    enabled,
  });
}

const answerPath = (request: OpenClientRequest, answer: "approve" | "decline") =>
  `/v1/admin/organizations/${request.tenant_id}/client-requests/${request.id}/${answer}`;

/** A yes, or the work done. Asks the operator for a fresh code where the server wants one. */
export function useApproveClientRequest(): UseMutationResult<
  unknown,
  Error,
  { request: OpenClientRequest; answer: string | null }
> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ request, answer }) =>
      confirmedAdminRequest<unknown>(
        answerPath(request, "approve"),
        { method: "POST", body: { answer }, confirmAction: `approve_client_request:${request.id}` },
        `Saying yes to ${request.name}: ${request.title}.`,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: OPEN_CLIENT_REQUESTS_KEY }),
  });
}

export function useDeclineClientRequest(): UseMutationResult<
  unknown,
  Error,
  { request: OpenClientRequest; reason: string }
> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ request, reason }) =>
      apiRequest<unknown>(adminSession(), answerPath(request, "decline"), { method: "POST", body: { reason } }),
    onSettled: () => client.invalidateQueries({ queryKey: OPEN_CLIENT_REQUESTS_KEY }),
  });
}
