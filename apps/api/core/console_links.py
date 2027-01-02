"""Every URL this platform mails to a human, composed in ONE place.

**THE DEFECT THIS MODULE EXISTS FOR.** Two composers — `apps/workers/auth_email`
and `scripts/bootstrap_admin._link` — each wrote the operator setup link as
`{base}/bootstrap?token=…`. The page that redeems that token is served at
`/auth/admin/bootstrap`. There is no `/bootstrap` route and no redirect to one, so the
link 404'd as printed, on the one screen a fresh deployment cannot be reached without.
The password-reset link was wrong the same way and worse: `{base}/reset-password?token=…`
against real routes of `/auth/reset-password` (client) and `/auth/admin/reset-password`
(admin) — one string for two realms, neither of which it named.

It survived a guard that looked right. `tests/auth_email_delivery_test` compared the two
BOOTSTRAP composers **to each other**, so they agreed, and agreed on a page nobody serves.
Two writers of one URL can only be kept honest against the thing that answers it.

So: one writer, and a test that resolves every path here against the Next.js route tree on
disk. A link that names no page fails in CI rather than in somebody's inbox.

**Why the token is in a PAGE's query string and never an API route's.** The page POSTs it
to `/v1/auth/...`; the secret therefore stays out of the API's access logs, and out of any
`Referer` an outbound link on that page would send. Changing any of these to point at an
API endpoint would undo that quietly.
"""

from __future__ import annotations

import re

#: The registrable domain every host below sits under, and the ONE place it is written for
#: the api and workers (D-933, docs/REBRAND-MAP.md §2B). Here rather than in `core/brand`
#: because voice-runtime loads this module at boot and must not gain an import for it;
#: `brand.DOMAIN` re-exports it for the email modules.
DOMAIN = "whybvoice.com"

#: The two browser realms. Separate hostnames, separate session modules (D-177) — and
#: separate reset pages, which is why `password_reset_link` takes a realm rather than
#: assuming one.
CONSOLE_BASE = f"https://app.{DOMAIN}"
ADMIN_CONSOLE_BASE = f"https://admin.{DOMAIN}"

#: Paths, exactly as `apps/web/src/app` serves them. `(auth)` is a Next.js ROUTE GROUP and
#: contributes no URL segment — which is precisely why these are easy to get wrong from
#: the directory listing, and why the guard resolves them rather than eyeballing them.
ADMIN_BOOTSTRAP_PATH = "/auth/admin/bootstrap"
ADMIN_RESET_PASSWORD_PATH = "/auth/admin/reset-password"
CLIENT_RESET_PASSWORD_PATH = "/auth/reset-password"
#: Where a person asks for a reset link themselves, one page per realm.
ADMIN_FORGOT_PASSWORD_PATH = "/auth/admin/forgot-password"
CLIENT_FORGOT_PASSWORD_PATH = "/auth/forgot-password"
CLIENT_ACCEPT_INVITE_PATH = "/auth/accept-invitation"
#: The operator console's alarm board, linked from every alert email.
ADMIN_OPS_ALERTS_PATH = "/admin/ops/alerts"
#: Every payment our provider holds, with who made it.
ADMIN_PAYMENTS_PATH = "/admin/payments"

#: Where DigiLocker sends the owner's browser back (D-1213): one page for every client, because
#: it returns only to "the exact URI registered" with it.
DIGILOCKER_RETURN_PATH = "/oauth/callback/digilocker"

#: The query parameter every single-use link travels in. One name, because
#: `apps/web/src/lib/authn/useLinkToken` strips exactly this one out of the URL on arrival
#: so the secret is not left in browser history or in a screenshot.
TOKEN_PARAM = "token"

#: `owner` holds `org:manage`, `agents:write` and `kb:write` — the same strings a dozen
#: `/v1/admin/**` routes declare. What refuses them is `requires(..., realm="admin")`,
#: which resolves the caller against `admin_users` instead of `memberships`; a route
#: that declares the permission and omits the realm reads as guarded in the schema, in
#: the generated client and in review, and is open to every tenant owner on the platform.
#:
#: Asserted one-directionally: an admin-realm route may live outside these prefixes
#: (the billing and compliance admin routers),
#: and this says nothing about those. What it forbids is the reverse — a route sitting
#: under the console's own paths that any signed-in client could call.
ADMIN_REALM_PREFIXES: tuple[str, ...] = ("/v1/admin/", "/v1/ops/")

#: The admin realm's own sign-in surface, `authn/routes._realm_router("admin")`.
ADMIN_AUTH_PREFIX = "/v1/auth/admin/"

#: Paths only the admin console calls, so a credentialed browser request to one is
#: accepted from the admin console's origin alone (`core/bootstrap.admin_origins_for_env`),
#: by CORS and by the CSRF `Origin` check both. Path-based because both layers run before
#: routing; `tests/realm_origin_binding_test.py` asserts every admin-realm route sits
#: under one of these, so an admin route mounted elsewhere fails CI rather than quietly
#: accepting the client console's origin.
ADMIN_ORIGIN_PREFIXES: tuple[str, ...] = (*ADMIN_REALM_PREFIXES, ADMIN_AUTH_PREFIX)

#: The only paths the marketing origin may send a credentialed request to (D-732).
#:
#: The apex serves the marketing site and the client sign-in screens, so it needs
#: `/v1/auth/` (sign-in, session, reset) and `/v1/public/` (the rate card). It used to be
#: credentialed for EVERY client path, which made a script injected anywhere on the
#: marketing site — a page with far more third-party content and far less review than the
#: consoles — able to drive a signed-in client's whole account. Signup, invitation
#: acceptance and the OAuth callbacks now live on `app.` only; nginx sends the apex paths
#: there. Every other client path accepts the two consoles alone.
APEX_CREDENTIALED_PREFIXES: tuple[str, ...] = ("/v1/auth/", "/v1/public/")

#: The admin-realm paths the CLIENT console must also reach, matched exactly.
#:
#: "View as client" (D-22) runs on the client console's hostname — the admin hostname
#: refuses `/c/` by design — under the operator's ADMIN session, so that document has to
#: restore the admin session and keep its grant alive from `CONSOLE_BASE`. Exact paths
#: rather than a prefix, so `/session/refresh`, `/logout` and every other operator surface
#: stay bound to the admin origin.
#:
#: STARTING a view-as session is deliberately NOT here (D-730). The mint is accepted from
#: the operator console alone: an injected script on
#: the client console could otherwise use the operator's cookie to mint a grant for any
#: tenant. The operator console mints and hands the grant over in the URL fragment
#: (`apps/web/src/app/admin/view-as`); the client console may only RENEW what it was
#: handed. `tests/realm_origin_binding_test.py` pins this set against the web callers.
VIEW_AS_HANDOFF_PATHS: frozenset[str] = frozenset(
    {
        f"{ADMIN_AUTH_PREFIX}session",
        "/v1/admin/impersonation-grants/renew",
    }
)


def client_console_redirect(configured: str | None) -> str | None:
    """An OAuth redirect URI, moved onto the client console's origin if it names another.

    The callback pages (`/auth/google/callback`, `/oauth/callback/<provider>`) are served
    from `CONSOLE_BASE` only (D-732); the apex redirects there. A redirect URI configured
    on the apex would still arrive through that redirect, but the browser would then hold
    an apex page in its history for a code-bearing URL and the apex would stay a place a
    callback can land. So the URI we send the provider is always on the client console,
    keeping the configured path. The provider must have that exact URI registered.
    A local deployment keeps its configured value: its console is the dev server.
    """
    if not configured:
        return configured
    from urllib.parse import urlsplit, urlunsplit

    from apps.api.core.settings import get_settings

    target = urlsplit(CONSOLE_BASE)
    given = urlsplit(configured)
    if (given.scheme, given.netloc) == (target.scheme, target.netloc):
        return configured
    if get_settings().app_env == "local":
        return configured
    return urlunsplit((target.scheme, target.netloc, given.path, given.query, ""))


def digilocker_return_address() -> str:
    """The redirect address, as it is sent to DigiLocker and as it is registered there."""
    return f"{CONSOLE_BASE}{DIGILOCKER_RETURN_PATH}"


def console_base(realm: str) -> str:
    """The hostname for `realm`. Anything that is not `admin` is the client console —
    the same defaulting `authn/service` uses, stated once."""
    return ADMIN_CONSOLE_BASE if realm == "admin" else CONSOLE_BASE


#: Where a person of ours answers, for somebody signed in or not.
HELP_URL = f"mailto:support@{DOMAIN}"

_ACCOUNT_HOME = re.compile(rf"^{re.escape(CONSOLE_BASE)}/c/[^/?#]+")


def home_of(url: str) -> str | None:
    """The dashboard of the client account that `url` is a page of; None for any other page."""
    found = _ACCOUNT_HOME.match(url)
    return found.group() if found else None


def _link(base: str, path: str, token: str) -> str:
    return f"{base}{path}?{TOKEN_PARAM}={token}"


def admin_bootstrap_link(token: str) -> str:
    """The first-administrator (and every-later-operator) setup link.

    Single-use and one hour long, which is what makes a wrong path expensive: the person
    clicks, gets a 404, and by the time anyone works out why, the token is gone.
    """
    return _link(ADMIN_CONSOLE_BASE, ADMIN_BOOTSTRAP_PATH, token)


def password_reset_link(realm: str, token: str) -> str:
    """The password-reset link for `realm`. Two realms, two pages, two hostnames."""
    path = ADMIN_RESET_PASSWORD_PATH if realm == "admin" else CLIENT_RESET_PASSWORD_PATH
    return _link(console_base(realm), path, token)


def forgot_password_link(realm: str) -> str:
    """The page that asks for a reset link. No token: it does nothing until its owner asks."""
    path = ADMIN_FORGOT_PASSWORD_PATH if realm == "admin" else CLIENT_FORGOT_PASSWORD_PATH
    return f"{console_base(realm)}{path}"


def accept_invitation_link(token: str) -> str:
    """The client-console invitation link.

    Client realm only: an operator is not invited, they are bootstrapped
    (`admin_bootstrap_link`), which is why this one takes no realm.
    """
    return _link(CONSOLE_BASE, CLIENT_ACCEPT_INVITE_PATH, token)


#: What is left at every outside service (D-1169).
ADMIN_BALANCES_PATH = "/admin/balances"


def admin_balances_link() -> str:
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_BALANCES_PATH}"


def admin_payments_link() -> str:
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_PAYMENTS_PATH}"


def ops_alerts_link() -> str:
    """Ops > Alerts on the operator console. Carries no token: the page needs a session."""
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_OPS_ALERTS_PATH}"


def admin_client_link(tenant_id: object) -> str:
    """One client's own page on the operator console."""
    return f"{ADMIN_CONSOLE_BASE}/admin/tenants/{tenant_id}"


def admin_new_numbers_link(tenant_id: object) -> str:
    """One client's documents on the New numbers page."""
    return f"{ADMIN_CONSOLE_BASE}/admin/new-numbers?client={tenant_id}"


#: Where an operator answers what clients asked for (`tenancy/client_requests`).
ADMIN_CLIENT_REQUESTS_PATH = "/admin/client-requests"


def admin_client_requests_link() -> str:
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_CLIENT_REQUESTS_PATH}"


#: Where an operator decides about the call mistakes the healer could not settle.
ADMIN_CALL_MISTAKES_PATH = "/admin/ops/call-mistakes"
ADMIN_HEALER_PATH = "/admin/ops/healer"


def admin_call_mistakes_link() -> str:
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_CALL_MISTAKES_PATH}"


def admin_healer_link() -> str:
    return f"{ADMIN_CONSOLE_BASE}{ADMIN_HEALER_PATH}"


#: Where a runbook can be read on a phone: the console serves none of them.
RUNBOOKS_BASE = "https://github.com/bb3agency/whyb-voice/blob/production/"


def runbook_link(path: str) -> str:
    """`runbooks/<name>.md`, as the page GitHub shows of the released version."""
    return f"{RUNBOOKS_BASE}{path}"


#: The query the client's Numbers page reads to open its "Calls at once" control.
CALL_LINES_FOCUS_QUERY = "focus=call-lines"


def admin_call_lines_path(tenant_id: object) -> str:
    """One client's Numbers page with its calls-at-once control open."""
    return f"/admin/tenants/{tenant_id}/numbers?{CALL_LINES_FOCUS_QUERY}"


def admin_call_lines_link(tenant_id: object) -> str:
    """`admin_call_lines_path` on the operator console, for an email."""
    return f"{ADMIN_CONSOLE_BASE}{admin_call_lines_path(tenant_id)}"


__all__ = [
    "ADMIN_AUTH_PREFIX",
    "ADMIN_BALANCES_PATH",
    "ADMIN_BOOTSTRAP_PATH",
    "ADMIN_CALL_MISTAKES_PATH",
    "ADMIN_CLIENT_REQUESTS_PATH",
    "ADMIN_CONSOLE_BASE",
    "ADMIN_FORGOT_PASSWORD_PATH",
    "ADMIN_HEALER_PATH",
    "ADMIN_OPS_ALERTS_PATH",
    "ADMIN_ORIGIN_PREFIXES",
    "ADMIN_REALM_PREFIXES",
    "ADMIN_RESET_PASSWORD_PATH",
    "APEX_CREDENTIALED_PREFIXES",
    "CALL_LINES_FOCUS_QUERY",
    "CLIENT_ACCEPT_INVITE_PATH",
    "CLIENT_FORGOT_PASSWORD_PATH",
    "CLIENT_RESET_PASSWORD_PATH",
    "CONSOLE_BASE",
    "RUNBOOKS_BASE",
    "TOKEN_PARAM",
    "VIEW_AS_HANDOFF_PATHS",
    "accept_invitation_link",
    "admin_balances_link",
    "admin_bootstrap_link",
    "admin_call_lines_link",
    "admin_call_lines_path",
    "admin_call_mistakes_link",
    "admin_client_link",
    "admin_client_requests_link",
    "admin_healer_link",
    "admin_new_numbers_link",
    "client_console_redirect",
    "console_base",
    "forgot_password_link",
    "ops_alerts_link",
    "password_reset_link",
    "runbook_link",
]
