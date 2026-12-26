import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { MONEY_STRING } from "@/lib/money";
import { CLIENT_SITE_ORIGIN } from "@/lib/site";

import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

/**
 * The partner programme (D-1055): the public terms the `/partners` page prints, and the
 * owner's own partner link on the billing screen.
 */
export type PartnerTerms = components["schemas"]["PartnerTermsOut"];
export type PartnerLink = components["schemas"]["PartnerLinkOut"];

export const PARTNER_TERMS_PATH = "/v1/public/partner-terms";
export const PARTNER_LINK_PATH = "/v1/billing/partner-link";

/** Where a partner link sends a business: signup, on the client host, with the code. */
export function partnerLinkUrl(code: string): string {
  return `${CLIENT_SITE_ORIGIN}/signup?partner=${encodeURIComponent(code)}`;
}

/** The name a partner's code has in an address, and the most of it the server takes. */
const PARTNER_PARAM = "partner";
const MAX_PARTNER_CODE_CHARS = 24;

/** The code in the page's own address, or "". Browser only. */
export function partnerCodeFromLocation(): string {
  return typeof window === "undefined" ? "" : codeIn(window.location.search);
}

function codeIn(search: string): string {
  return (new URLSearchParams(search).get(PARTNER_PARAM) ?? "").trim().slice(0, MAX_PARTNER_CODE_CHARS);
}

function withCode(path: string, code: string): string {
  return code === "" ? path : `${path}?${PARTNER_PARAM}=${encodeURIComponent(code)}`;
}

/** `path` with the partner's code that `carried` holds: the page of ours a person was on the way
 *  to, which is where the code travels while they sign in. */
export function withCarriedPartnerCode(path: string, carried: string | null): string {
  return withCode(path, codeIn(carried?.split("?")[1]?.split("#")[0] ?? ""));
}

/**
 * `path` with the address's partner code on it. A person sent here by a partner may leave the
 * signup page to come back signed in (Google, or the sign-in page), and the code, which can
 * never be added to an account afterwards, has to come back with them.
 */
export function withPartnerCode(path: string): string {
  return withCode(path, partnerCodeFromLocation());
}

/** The public route reads nothing about its caller, so nothing is sent. */
const NOBODY: Session = { orgSlug: "" };

function isTerms(body: unknown): body is PartnerTerms {
  if (typeof body !== "object" || body === null) return false;
  const terms = body as Record<string, unknown>;
  const reward = terms.reward_inr;
  return (
    (reward === null || (typeof reward === "string" && MONEY_STRING.test(reward))) &&
    typeof terms.min_first_payment_inr === "string" &&
    MONEY_STRING.test(terms.min_first_payment_inr)
  );
}

/**
 * The terms, or null when they cannot be read. A failure is never filled with a figure: the
 * page then says rewards are being finalised, which is also what it says while none is set.
 */
export async function fetchPartnerTerms(): Promise<PartnerTerms | null> {
  let body: unknown;
  try {
    body = await apiRequest<unknown>(NOBODY, PARTNER_TERMS_PATH);
  } catch (error) {
    const status = (error as { status?: number }).status;
    console.error("partner_terms_unavailable", {
      status: status ?? null,
      error: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
  if (!isTerms(body)) {
    console.error("partner_terms_malformed", { path: PARTNER_TERMS_PATH });
    return null;
  }
  return body;
}

export function usePartnerLink(session: Session, enabled: boolean): UseQueryResult<PartnerLink> {
  return useQuery({
    queryKey: ["billing", "partner-link", session.orgSlug] as const,
    queryFn: () => apiRequest<PartnerLink>(session, PARTNER_LINK_PATH),
    enabled,
  });
}

export function useMakePartnerLink(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<PartnerLink>(session, PARTNER_LINK_PATH, { method: "POST" }),
    onSuccess: (link) => client.setQueryData(["billing", "partner-link", session.orgSlug], link),
  });
}
