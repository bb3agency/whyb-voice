"use client";

/**
 * The operator's own session, and the one it holds while viewing a client's account (D-22).
 *
 * Apart from `admin.ts`, which re-exports all of it, because the client's console needs this much of
 * the operator's side and no more: the hooks of the operator's screens came along into every client
 * page with it.
 */

import { adminRealmSession } from "@/lib/authn/realmSessions";
import { codeOf, needsReauthentication } from "@/lib/authn/problems";
import { withActionCode } from "@/lib/authn/stepUpPrompt";
import { adminConsoleUrl } from "@/lib/consoleOrigin";
import { serverNow } from "@/lib/serverClock";

import { apiRequest, type GrantSource, type Session } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];

/**
 * The admin realm's session — the `__Host-whyb_admin_session` cookie, or
 * `dev:admin:<uuid>` locally.
 *
 * The credential is chosen in `lib/authn/realmSessions.ts`; the choice is
 * `NEXT_PUBLIC_AUTH_MODE`, never a guess (`lib/authn/mode.ts`). The local path is the one
 * the API enforces two conditions for — `APP_ENV=local` AND no `PLATFORM_KEK`
 * (`core/auth.py::_verify_dev_token`) — and it carries `dev:admin:` so a client token can
 * never be pasted into an admin surface by accident.
 *
 * This function keeps its name and signature because twenty-five call sites build their
 * session through it: what changed is which credential comes back, not where sessions
 * come from.
 */
export function adminSession(orgSlug = ""): Session {
  return adminRealmSession(orgSlug);
}

/**
 * The `X-Confirm-Action` strings of the operator writes D-731 put behind step-up, copied
 * VERBATIM from the API (`admin/routes.py`, `members_routes.py`, `flags/routes.py`,
 * `billing/*_routes.py`, `number_routes.py`, `copilot/admin_routes.py`).
 */
export const CREATE_TENANT_CONFIRMATION = "create_tenant";
export const RECONCILE_PAYMENTS_CONFIRMATION = "reconcile_payments";
export const inviteMemberConfirmation = (tenantId: string) => `invite_member:${tenantId}`;
export const readdressInvitationConfirmation = (tenantId: string, invitationId: string) =>
  `readdress_invitation:${tenantId}:${invitationId}`;
export const provisionNumberConfirmation = (tenantId: string) => `provision_number:${tenantId}`;
export const recordKycConfirmation = (tenantId: string) => `record_kyc:${tenantId}`;
export const kycReviewConfirmation = (tenantId: string, decision: "approve" | "reject") =>
  `kyc_review:${tenantId}:${decision}`;
export const clearDigiLockerConfirmation = (tenantId: string) =>
  `clear_digilocker_requirement:${tenantId}`;
export const liftRegulatedCallerConfirmation = (tenantId: string) => `lift_regulated_caller:${tenantId}`;
export const engineRefConfirmation = (tenantId: string, numberId: string) =>
  `set_engine_ref:${tenantId}:${numberId}`;
export const memberRoleConfirmation = (tenantId: string, userId: string) =>
  `change_member_role:${tenantId}:${userId}`;
export const featureFlagConfirmation = (tenantId: string, flag: string) =>
  `set_feature_flag:${tenantId}:${flag}`;
export const feeWaiverConfirmation = (tenantId: string) => `waive_platform_fee:${tenantId}`;
export const feePaymentConfirmation = (tenantId: string, chargeId: string) =>
  `record_fee_payment:${tenantId}:${chargeId}`;
export const recordPaymentConfirmation = (tenantId: string) => `record_payment:${tenantId}`;
export const endTrialConfirmation = (tenantId: string, outcome: string) =>
  `end_trial:${tenantId}:${outcome}`;
export const buyNumberConfirmation = (tenantId: string) => `buy_number:${tenantId}`;
export const releaseNumberConfirmation = (tenantId: string, numberId: string) =>
  `release_number:${tenantId}:${numberId}`;
/** An operator giving a client's last number that answers up, knowingly. */
export const lastNumberConfirmation = (tenantId: string, numberId: string) =>
  `give_up_last_number:${tenantId}:${numberId}`;
export const undoCopilotConfirmation = (actionId: string) => `undo_copilot_action:${actionId}`;
export const callLinesConfirmation = (tenantId: string) => `set_call_lines:${tenantId}`;
export const llmDefaultConfirmation = (tenantId: string) => `set_llm_default:${tenantId}`;

/**
 * A confirmed operator write (D-731): sends `X-Confirm-Action`, and when the API answers
 * that the second factor is stale, asks for a code and sends the request once more.
 *
 * The retry is safe because every step-up gate refuses before it does any work
 * (`apps/api/core/stepup.py`), so the first attempt changed nothing.
 */
export function confirmedAdminRequest<T>(
  path: string,
  options: NonNullable<Parameters<typeof apiRequest>[2]> & { confirmAction: string },
  reason: string,
): Promise<T> {
  return confirmedRequest<T>(adminSession(), path, options, reason);
}

/** `confirmedAdminRequest` for a hook handed its session (the admin session, or a test's). */
export function confirmedRequest<T>(
  session: Session,
  path: string,
  options: NonNullable<Parameters<typeof apiRequest>[2]> & { confirmAction: string },
  reason: string,
): Promise<T> {
  return withActionCode(
    options.confirmAction,
    reason,
    () => apiRequest<T>(session, path, options),
    needsReauthentication,
  );
}

/* --- D-22 view-as: the grant, and where it comes from ------------------------------
 *
 * This file used to build an impersonating session by setting one header and nothing
 * else, and the server used to accept exactly that. The consequence was that
 * `admin.impersonation_started` — the "session start audit-logged" half of D-22 — was
 * absent for every real session: nothing forced an operator through the endpoint that
 * wrote it, and this console never called it.
 *
 * Now the API refuses `X-Impersonate-Org` unless it is accompanied by a short-lived
 * grant naming this operator and this tenant, and minting that grant IS what writes the
 * row. So the two sides moved together: a console that only set the header would now be
 * refused on every read, and a server that only required the grant would be a console
 * with no client screens.
 *
 * WHAT LIVES HERE AND WHY IT IS NOT A HOOK. `viewAsSession(slug)` is called from ~15
 * places, several of them outside React's render path (`lib/api/publishing.ts` builds
 * query options; `lib/api/session.tsx` builds a session inside a `useMemo`), and it must
 * stay synchronous — making it a hook would mean rewriting every caller and would still
 * not help `session.tsx`, which has only a slug and no tenant id. So the grant is
 * resolved the way the bearer token already is: a function on the session, asked once
 * per request (`client.ts::GrantSource`). The cache below is what keeps that from being
 * a mint per request.
 */

/** The mint endpoint. A POST because the RESPONSE is credential-shaped. */
export const IMPERSONATION_GRANT_PATH = "/v1/admin/impersonation-grants";

/**
 * The renewal endpoint — the ONLY grant route the client console may call (D-730).
 * Starting a view-as session is accepted from the operator console's origin alone.
 */
export const IMPERSONATION_RENEW_PATH = "/v1/admin/impersonation-grants/renew";

/** The operator console page that starts a view-as session and hands it over (D-730). */
export const VIEW_AS_START_PATH = "/admin/view-as";

/**
 * The URL-fragment keys the operator console hands a fresh grant over in. A FRAGMENT,
 * because it never leaves the browser: it is not sent to any server, so it reaches no
 * access log and no `Referer`. The receiving page strips it on arrival.
 */
export const HANDOFF_GRANT_KEY = "vg";
export const HANDOFF_EXPIRES_KEY = "ve";

/**
 * Per-tab copy of each slug's grant, so a reload continues the session instead of sending
 * the operator back through the operator console. `sessionStorage`, never `localStorage`: the grant is
 * worthless without the operator's own cookie, and it should not outlive the tab.
 */
const GRANT_STORAGE_PREFIX = "whyb:view-as-grant:";

/**
 * Re-mint this long before the grant expires.
 *
 * Not zero, because "expired" would then be discovered as a failed read in front of an
 * operator, and a clock a few seconds off would make it happen at random. Sixty seconds
 * is comfortably more than any clock skew the API tolerates
 * (`core/impersonation.py::GRANT_CLOCK_SKEW_S`, 5s) and small enough that a fifteen
 * minute grant is still ~4 mints an hour — the ledger-volume budget the TTL was chosen
 * against.
 */
const GRANT_REFRESH_MARGIN_MS = 60_000;

export interface MintedGrant {
  grant: string;
  expiresAtMs: number;
}

interface CachedGrant {
  pending: Promise<MintedGrant>;
  /**
   * Readable SYNCHRONOUSLY, and `Infinity` while the mint is still in flight.
   *
   * That is what makes the freshness decision race-free. If staleness could only be
   * learned by awaiting the promise, every concurrent caller would await the same stale
   * entry, all conclude "stale" at once, and all re-mint — six audit rows for one
   * refresh, which is precisely the ledger volume the TTL was chosen to bound. Reading
   * it synchronously means the first caller replaces the entry before any other observes
   * it, and the rest queue on the replacement.
   */
  expiresAtMs: number;
  /**
   * The grant itself, once the mint settled — readable SYNCHRONOUSLY for the same reason
   * `expiresAtMs` is, and needed for the same kind of reason.
   *
   * A re-mint sends the grant it is replacing as `renew`, which is what lets the API
   * extend the view-as session on its original clock (`core/impersonation.VIEW_AS_MAX_AGE`). Reading it off the promise would mean
   * awaiting before installing the replacement entry, which is exactly the window the
   * synchronous read above exists to close.
   */
  grant?: string;
}

/**
 * One in-flight-or-settled mint per slug.
 *
 * The PROMISE is cached, not the result, so the six queries a screen opens at once
 * produce ONE mint and therefore ONE `admin.impersonation_started` row rather than six.
 * A failed mint drops out of the cache so the next read retries instead of replaying a
 * rejection forever.
 */
const grantCache = new Map<string, CachedGrant>();

/** Drop every cached grant: for tests, and when another operator signs in (below). */
export function clearImpersonationGrants(): void {
  grantCache.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(GRANT_STORAGE_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: there is nothing kept to drop.
  }
}

const GRANT_OWNER_KEY = "whyb:view-as-grants-of";

/** Keep this tab's grants only if they are this operator's. */
export function keepViewAsGrantsOf(operatorId: string): void {
  try {
    if (sessionStorage.getItem(GRANT_OWNER_KEY) === operatorId) return;
    clearImpersonationGrants();
    sessionStorage.setItem(GRANT_OWNER_KEY, operatorId);
  } catch {
    // Storage unavailable: nothing outlives the page, so no other operator's grant is here.
  }
}

/**
 * What the mint returns, from the generated schema.
 *
 * `grant` is a short-lived delegation token bound to this tenant and this operator; it is
 * NOT a credential on its own and never travels in `Authorization`. That is what makes
 * revocation lag one request rather than one token lifetime — the operator's own admin
 * row and role are re-read on every request beside it.
 */
type MintResponse = Schemas["ImpersonationGrantOut"];

function storeGrant(slug: string, minted: MintedGrant): void {
  try {
    sessionStorage.setItem(GRANT_STORAGE_PREFIX + slug, JSON.stringify(minted));
  } catch {
    // Storage unavailable (private mode, blocked site data): the session still works for
    // this page load; a reload asks the operator console again.
  }
}

function storedGrant(slug: string): MintedGrant | undefined {
  try {
    const raw = sessionStorage.getItem(GRANT_STORAGE_PREFIX + slug);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as MintedGrant).grant === "string" &&
      typeof (parsed as MintedGrant).expiresAtMs === "number"
    ) {
      return parsed as MintedGrant;
    }
  } catch {
    // Unreadable or unavailable: treated as no grant.
  }
  return undefined;
}

/**
 * The grant the operator console handed this page in its URL fragment, if any. Read once
 * and STRIPPED from the address bar, so it is not left in history or a screenshot.
 */
function adoptHandoffGrant(slug: string): MintedGrant | undefined {
  if (typeof window === "undefined" || window.location.hash.length < 2) return undefined;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const grant = params.get(HANDOFF_GRANT_KEY);
  const expiresAtMs = Number(params.get(HANDOFF_EXPIRES_KEY));
  if (!grant || !Number.isFinite(expiresAtMs)) return undefined;
  params.delete(HANDOFF_GRANT_KEY);
  params.delete(HANDOFF_EXPIRES_KEY);
  const rest = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`,
  );
  const minted = { grant, expiresAtMs };
  storeGrant(slug, minted);
  return minted;
}

/**
 * Whether this page is on the CLIENT console's hostname while the operator console lives
 * on another. There the API refuses to START a view-as session (D-730), so a page that has
 * no grant to renew sends the operator back to the operator console instead.
 */
function onClientConsoleOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const admin = adminConsoleUrl("/");
  if (!/^https?:\/\//.test(admin)) return false;
  return new URL(admin).origin !== window.location.origin;
}

/** Where a client-console page goes to re-enter `slug` through the operator console. */
export function viewAsStartUrl(slug: string, path = ""): string {
  const query = new URLSearchParams({ slug });
  if (path) query.set("path", path);
  return adminConsoleUrl(`${VIEW_AS_START_PATH}?${query.toString()}`);
}

function reenterFromOperatorConsole(slug: string): never {
  const prefix = `/c/${slug}`;
  const here = window.location.pathname;
  const path = here.startsWith(prefix) ? here.slice(prefix.length) : "";
  window.location.assign(viewAsStartUrl(slug, path));
  throw new Error("This view-as session has ended. Opening it again from the operator console.");
}

async function postStart(slug: string): Promise<MintedGrant> {
  // `adminSession()`, never `viewAsSession()`: minting is an admin-realm act, and the
  // API refuses a mint made from inside another account's session (no chained
  // delegation).
  const minted = await apiRequest<MintResponse>(adminSession(), IMPERSONATION_GRANT_PATH, {
    method: "POST",
    body: { slug },
  });
  return { grant: minted.grant, expiresAtMs: Date.parse(minted.expires_at) };
}

async function postRenew(slug: string, renew: string): Promise<MintedGrant> {
  const minted = await apiRequest<MintResponse>(adminSession(), IMPERSONATION_RENEW_PATH, {
    method: "POST",
    body: { slug, renew },
  });
  return { grant: minted.grant, expiresAtMs: Date.parse(minted.expires_at) };
}

/**
 * Start a view-as session for `slug` on the operator console. No code is asked for
 * (D-791): the operator's admin session and `admin:impersonate` are what the API checks.
 */
export async function startViewAs(slug: string): Promise<MintedGrant> {
  const minted = await postStart(slug);
  storeGrant(slug, minted);
  return minted;
}

/**
 * One grant: a renewal of the one held when there is one, else a fresh start (D-210,
 * D-791). A renewal refused as out of window or not this operator's starts again on the
 * operator console, and sends a client-console page back there to do it.
 */
async function mint(slug: string, renew: string | undefined): Promise<MintedGrant> {
  if (renew !== undefined) {
    try {
      const renewed = await postRenew(slug, renew);
      storeGrant(slug, renewed);
      return renewed;
    } catch (error) {
      // Out of window, or a grant from another operator or tenant: the session has to be
      // started again. Anything else (a network failure) is reported as it is.
      if (codeOf(error) !== "view_as_renewal_refused") throw error;
    }
  }
  if (onClientConsoleOrigin()) reenterFromOperatorConsole(slug);
  return await startViewAs(slug);
}

function impersonationGrant(slug: string): GrantSource {
  return async () => {
    let cached = grantCache.get(slug);
    if (cached === undefined) {
      // A fresh page: the grant the operator console just handed over, or this tab's copy
      // from before a reload.
      const seeded = adoptHandoffGrant(slug) ?? storedGrant(slug);
      if (seeded !== undefined) {
        cached = {
          pending: Promise.resolve(seeded),
          expiresAtMs: seeded.expiresAtMs,
          grant: seeded.grant,
        };
        grantCache.set(slug, cached);
      }
    }
    if (cached && cached.expiresAtMs - serverNow() > GRANT_REFRESH_MARGIN_MS) {
      return (await cached.pending).grant;
    }
    // Installed BEFORE the first await, so concurrent callers see this entry rather
    // than the stale one they would each have replaced.
    const entry: CachedGrant = {
      pending: mint(slug, cached?.grant),
      expiresAtMs: Number.POSITIVE_INFINITY,
    };
    grantCache.set(slug, entry);
    try {
      const minted = await entry.pending;
      entry.expiresAtMs = minted.expiresAtMs;
      entry.grant = minted.grant;
      return minted.grant;
    } catch (error) {
      // A rejected promise left in the cache would turn one failed mint into a
      // permanently broken account page. Guarded on identity so a retry that has
      // already installed its own entry is not evicted by this one's failure.
      if (grantCache.get(slug) === entry) grantCache.delete(slug);
      throw error;
    }
  };
}

/**
 * A READ-ONLY "view as client" session (D-22) — addressed by slug, authorised by grant.
 *
 * Read-only is enforced SERVER-side whatever this file does: `requires()` refuses every
 * mutating permission to an impersonating principal. The grant does not change that and
 * is not meant to — it closes the other half, which is that entering a tenant used to
 * leave no record of anyone having been let in.
 */
export function viewAsSession(slug: string): Session {
  return {
    ...adminSession(slug),
    orgSlug: slug,
    impersonateOrg: slug,
    impersonationGrant: impersonationGrant(slug),
  };
}
