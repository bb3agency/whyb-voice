"""Meta's Graph API calls for a client's WhatsApp Business Account (D-784).

Every call here is made with the CLIENT's business token (one per client, sealed as their
`integration_credentials` row), except the code exchange, which uses WHYB Voice's app id and
app secret. Nothing here logs a token, a body or a number (hard rule 6): failures carry
Meta's numeric error code and the HTTP status, which is what an operator can act on.

Wire facts, each read on Meta's own pages on 15 Oct 2026 (VERIFIED-VENDOR-DOCS, base
`developers.facebook.com/documentation/business-messaging/whatsapp/`):

* Code exchange: `GET /oauth/access_token?client_id&client_secret&code`, server to server.
  The code's time-to-live is 5 minutes (embedded-signup/implementation.md, read 18 Dec 2026;
  it said 30 seconds on 15 Oct 2026), so the exchange still runs before any other call. The
  response is shown only as `<BUSINESS_TOKEN>` with no field names
  (embedded-signup/onboarding-customers-as-a-tech-provider.md), so both a JSON
  `access_token` and a bare token body are accepted.
* Token lifetime: UNKNOWN from the docs. Facebook Login for Business says a business
  integration system user token "Defaults to never expire"; WHYB Voice's signup configuration
  was made from Meta's template "WhatsApp Embedded Signup Configuration With 60 Expiration
  Token", which no page explains (facebook-login/facebook-login-for-business and
  embedded-signup/implementation.md, read 18 Dec 2026). So the token's own answer is read:
  `GET /debug_token?input_token=<token>` with the app access token `<app id>|<app secret>`
  returns `expires_at` and `is_valid` (graph-api/reference/debug_token, facebook-login/guides/
  access-tokens, read 18 Dec 2026). A dead token answers any call with error code 190
  ("Access token has expired", whatsapp/support/error-codes.md, read 18 Dec 2026) or HTTP 401.
* Subscribe: `POST /<WABA_ID>/subscribed_apps` with the business token, `{"success": true}`.
* Register: `POST /<PHONE_NUMBER_ID>/register {"messaging_product": "whatsapp", "pin"}`; the
  6-digit pin "will be the business phone number's two-step verification PIN" (same page).
  Coexistence numbers "skip the phone number registration step" (onboarding-business-app-
  users.md). "There is no endpoint to disable two-step verification"
  (business-phone-numbers/two-step-verification.md).
* Number fields: `display_phone_number`, `verified_name`, `quality_rating`, `name_status`
  (reference/whatsapp-business-phone-number/...); `messaging_limit_tier` "has been
  deprecated. Request the `whatsapp_business_manager_messaging_limit` field instead"
  (messaging-limits.md).
* Number status: `status` `CONNECTED` is the one a number "must have ... in order to send and
  receive messages via the API" (business-phone-numbers/phone-numbers.md, read 19 Dec 2026), so
  such a number is already registered and is not registered again.
* A number with two-step verification on is registered only with its own PIN, else error 133005;
  `POST /<PHONE_NUMBER_ID> {"pin"}` sets a new one (business-phone-numbers/registration.md,
  two-step-verification.md, read 19 Dec 2026).
* `health_status` on the number lists every part a send goes through with its
  `can_send_message` (`AVAILABLE`, `LIMITED`, `BLOCKED`) and, when blocked, `errors[].error_code`
  (support/health-status.md, read 19 Dec 2026). Its overall word is not used: that page's own
  example shows it `BLOCKED` for a calling problem while every part can send. The page does not
  say that payment is among what it checks.
* Templates: `POST /<WABA_ID>/message_templates` with `name`, `language`, `category`,
  `components` (positional `{{1}}` blanks with `example.body_text`); names are "lowercase
  alphanumeric characters and underscores"; review "can take up to 24 hours"
  (templates/overview.md, templates/template-review.md). A name already used in that language is
  refused with subcode 2388024, and `GET /<WABA_ID>/message_templates?name=` finds it
  (templates/template-management.md, reference/whatsapp-business-account/template-api, read
  19 Dec 2026).
* Business profile: `GET` and `POST /<PHONE_NUMBER_ID>/whatsapp_business_profile`
  (reference/whatsapp-business-phone-number/whatsapp-business-profile-api, read 19 Dec 2026).
  The reference's schema nests the fields under `data[0].business_profile` and its example does
  not, so both are read.
* Profile picture: the Resumable Upload API makes the `profile_picture_handle`. `POST
  /<APP_ID>/uploads?file_name&file_length&file_type` answers `{"id": "upload:<session>"}`, then
  `POST /upload:<session>` with the headers `Authorization: OAuth <token>` and `file_offset: 0`
  and the raw bytes answers `{"h": "<handle>"}` (developers.facebook.com/docs/graph-api/guides/
  upload, read 19 Dec 2026). The guide asks for a user access token; whether Meta takes the
  client's business token there is UNKNOWN until a real account tries (OPERATIONS W-9).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final
from urllib.parse import urlencode, urlsplit

import httpx

from apps.api.actions.whatsapp import META_GRAPH_HOST, META_GRAPH_VERSION
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.integrations.egress_guard import egress_client, read_capped

log = get_logger(__name__)

GRAPH_BASE: Final = f"{META_GRAPH_HOST}/{META_GRAPH_VERSION}"
#: One Graph request. Every call runs on a person's click or in a worker.
GRAPH_TIMEOUT_S: Final = 8.0
#: The most of one Graph answer we read. Every object read here is a few hundred bytes.
GRAPH_MAX_RESPONSE_BYTES: Final = 256 * 1024
#: The phone number fields read after connecting and on every account refresh.
PHONE_FIELDS: Final = (
    "display_phone_number,verified_name,quality_rating,name_status,"
    "whatsapp_business_manager_messaging_limit,status,health_status"
)
TEMPLATE_FIELDS: Final = "id,name,language,status,components"
PROFILE_FIELDS: Final = "about,address,description,email,profile_picture_url,websites,vertical"
#: The session id Meta returns is spliced into the next path, so only its own characters pass.
_UPLOAD_SESSION_RE: Final = re.compile(r"upload:[A-Za-z0-9+/=_.:~%?&-]{1,2048}")
#: The most of Meta's own sentence about a refusal that is kept.
USER_MESSAGE_MAX: Final = 300


class GraphError(ProblemError):
    """Meta refused or could not be reached. `meta_code` is Meta's numeric error code;
    `user_message` is the sentence Meta writes to be shown to a person (`error_user_msg`),
    which may quote what was sent and so is never logged."""

    def __init__(
        self,
        step: str,
        *,
        status: int,
        meta_code: int | None,
        user_message: str | None = None,
        meta_subcode: int | None = None,
    ) -> None:
        super().__init__(
            kind="dependency",
            code=f"whatsapp_{step}_failed",
            title="Meta did not accept this step",
            detail="Meta refused a WhatsApp set-up step. Nothing was charged.",
            remediation="Try again in a minute. If it keeps failing, contact WHYB Voice support.",
        )
        self.step = step
        #: Meta's HTTP status, 0 when nothing came back. Not `status`, which is what OUR
        #: caller is answered with: Meta's 401 there would sign the owner out of WHYB Voice.
        self.meta_status = status
        self.meta_code = meta_code
        self.meta_subcode = meta_subcode
        self.user_message = user_message

    @property
    def token_dead(self) -> bool:
        """Meta no longer accepts the business token: only a new signup brings it back."""
        return self.meta_status == 401 or self.meta_code == TOKEN_EXPIRED_CODE

    @property
    def out_of_reach(self) -> bool:
        return (self.meta_code, self.meta_subcode) == OUT_OF_REACH


#: Meta's error code for an expired or invalidated access token.
TOKEN_EXPIRED_CODE: Final = 190
#: "Two-step verification PIN incorrect" (support/error-codes.md, read 19 Dec 2026).
PIN_MISMATCH_CODE: Final = 133005
#: The key does not reach the object named, or there is none: code 100 with subcode 33.
#: REPORTED (community.make.com/t/113293, read 25 Dec 2026), not on Meta's own error page.
OUT_OF_REACH: Final = (100, 33)
#: "Content in This Language Already Exists".
TEMPLATE_EXISTS_SUBCODE: Final = 2388024


#: "Try again" or "try again later" on Meta's error page, for a message it did not take
#: (documentation/business-messaging/whatsapp/support/error-codes, read 19 Dec 2026). Told from the
#: code, not from the HTTP status, which is 400 for several of them.
TRY_AGAIN_CODES: Final = frozenset({4, 80007, 130429, 131000, 131016, 131056, 131057})


def token_refused(status: int, body: Any) -> bool:
    """`GraphError.token_dead` for an answer read outside `_call` (an in-call send)."""
    return status == 401 or _meta_code(body) == TOKEN_EXPIRED_CODE


@dataclass(frozen=True, slots=True)
class TokenInfo:
    """What Meta says about one business token. `expires_at` None means no expiry stated."""

    valid: bool
    expires_at: datetime | None


@dataclass(frozen=True, slots=True)
class PhoneInfo:
    display_phone_number: str | None
    verified_name: str | None
    quality_rating: str | None
    name_status: str | None
    messaging_limit: str | None
    #: Meta's connection status word for the number (`CONNECTED`, `PENDING`, …).
    status: str | None = None
    #: Whether `health_status` came back, and the error code of the first blocked part of the
    #: client's own (its number, account or business).
    health_read: bool = False
    block_code: str | None = None


def _error_int(body: Any, key: str) -> int | None:
    error = body.get("error") if isinstance(body, dict) else None
    code = error.get(key) if isinstance(error, dict) else None
    return code if isinstance(code, int) and not isinstance(code, bool) else None


def _meta_code(body: Any) -> int | None:
    return _error_int(body, "code")


def error_code(body: Any) -> int | None:
    """Meta's numeric error code in an answer read outside `_call` (a send)."""
    return _meta_code(body)


def _user_message(body: Any) -> str | None:
    error = body.get("error") if isinstance(body, dict) else None
    words = error.get("error_user_msg") if isinstance(error, dict) else None
    if not isinstance(words, str):
        return None
    return (
        " ".join("".join(c if c.isprintable() else " " for c in words).split())[:USER_MESSAGE_MAX]
        or None
    )


def _json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


async def _call(
    step: str,
    method: str,
    path: str,
    *,
    token: str | None = None,
    query: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
    content: bytes | None = None,
    extra_headers: dict[str, str] | None = None,
) -> Any:
    url = f"{GRAPH_BASE}{path}" + (f"?{urlencode(query)}" if query else "")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    headers.update(extra_headers or {})
    try:
        async with egress_client(timeout=GRAPH_TIMEOUT_S, follow_redirects=False) as http:
            capped = await read_capped(
                http,
                http.build_request(method, url, headers=headers, json=body, content=content),
                max_bytes=GRAPH_MAX_RESPONSE_BYTES,
                deadline_s=GRAPH_TIMEOUT_S,
            )
    except (httpx.HTTPError, TimeoutError) as exc:
        log.warning("whatsapp_graph_unreachable", extra={"step": step, "error": type(exc).__name__})
        raise GraphError(step, status=0, meta_code=None) from exc
    response = capped.response
    if capped.overflowed:
        log.warning("whatsapp_graph_oversized", extra={"step": step})
        raise GraphError(step, status=response.status_code, meta_code=None)
    parsed = _json(response)
    if not 200 <= response.status_code < 300:
        code = _meta_code(parsed)
        log.warning(
            "whatsapp_graph_refused",
            extra={"step": step, "status": response.status_code, "meta_code": code},
        )
        raise GraphError(
            step,
            status=response.status_code,
            meta_code=code,
            user_message=_user_message(parsed),
            meta_subcode=_error_int(parsed, "error_subcode"),
        )
    return parsed if parsed is not None else response.text


async def exchange_code(*, app_id: str, app_secret: str, code: str) -> str:
    """The client's business token for the signup code, which lives 5 minutes."""
    answer = await _call(
        "code_exchange",
        "GET",
        "/oauth/access_token",
        query={"client_id": app_id, "client_secret": app_secret, "code": code},
    )
    token = answer.get("access_token") if isinstance(answer, dict) else answer
    if not isinstance(token, str) or not token.strip() or len(token) > 4096:
        raise GraphError("code_exchange", status=200, meta_code=None)
    return token.strip()


async def token_info(*, app_id: str, app_secret: str, token: str) -> TokenInfo:
    """Meta's own reading of a business token: whether it works and when it stops.

    An `expires_at` of 0 or absent is read as "no expiry stated": the reference does not say
    what a never-expiring token returns, so nothing is inferred from it beyond that.
    """
    answer = await _call(
        "token_read",
        "GET",
        "/debug_token",
        # The documented form: the app token as the `access_token` parameter, server to
        # server only (facebook-login/guides/access-tokens). `httpx` logs no URLs here
        # (`core/logging` holds it at WARNING) and `_call` logs only the step.
        query={"input_token": token, "access_token": f"{app_id}|{app_secret}"},
    )
    data = answer.get("data") if isinstance(answer, dict) else None
    data = data if isinstance(data, dict) else {}
    expires = data.get("expires_at")
    stamp = (
        datetime.fromtimestamp(expires, UTC)
        if isinstance(expires, int) and not isinstance(expires, bool) and expires > 0
        else None
    )
    return TokenInfo(valid=data.get("is_valid") is True, expires_at=stamp)


async def may_send(*, phone_number_id: str, token: str) -> str:
    """Whether Meta lets this number send now: `AVAILABLE`, `LIMITED` or `BLOCKED`, over the number,
    its account, its business and our app, payment among the reasons (whatsapp/cloud-api/
    health-status, read 20 Dec 2026). Empty when it did not say."""
    answer = await _call(
        "health_read", "GET", f"/{phone_number_id}", token=token, query={"fields": "health_status"}
    )
    health = answer.get("health_status") if isinstance(answer, dict) else None
    said = health.get("can_send_message") if isinstance(health, dict) else None
    return said if isinstance(said, str) else ""


async def subscribe_app(*, waba_id: str, token: str) -> None:
    await _call("subscribe", "POST", f"/{waba_id}/subscribed_apps", token=token)


async def unsubscribe_app(*, waba_id: str, token: str) -> None:
    """Stop Meta sending us this account's events (subscribed-apps-api, read 19 Dec 2026)."""
    await _call("unsubscribe", "DELETE", f"/{waba_id}/subscribed_apps", token=token)


async def set_pin(*, phone_number_id: str, token: str, pin: str) -> None:
    await _call("set_pin", "POST", f"/{phone_number_id}", token=token, body={"pin": pin})


async def register_number(*, phone_number_id: str, token: str, pin: str) -> None:
    await _call(
        "register",
        "POST",
        f"/{phone_number_id}/register",
        token=token,
        body={"messaging_product": "whatsapp", "pin": pin},
    )


def _text(body: dict[str, Any], key: str) -> str | None:
    value = body.get(key)
    if isinstance(value, str) and value.strip():
        return value.strip()[:200]
    if isinstance(value, dict):
        # The messaging limit may arrive as an object; keep its tier word only.
        inner = value.get("current_limit") or value.get("tier")
        return str(inner)[:32] if isinstance(inner, str) else None
    return None


#: The parts of `health_status` that are the client's to fix. The APP is ours.
_CLIENT_PARTS: Final = frozenset({"PHONE_NUMBER", "WABA", "BUSINESS"})


def _blocked_by(health: Any) -> str | None:
    entities = health.get("entities") if isinstance(health, dict) else None
    for part in entities if isinstance(entities, list) else []:
        if not isinstance(part, dict) or part.get("can_send_message") != "BLOCKED":
            continue
        if part.get("entity_type") not in _CLIENT_PARTS:
            log.error("whatsapp_app_cannot_send", extra={"part": str(part.get("entity_type"))[:32]})
            continue
        errors = part.get("errors")
        first = errors[0] if isinstance(errors, list) and errors else None
        code = first.get("error_code") if isinstance(first, dict) else None
        return str(code)[:16] if isinstance(code, int) else "unknown"
    return None


async def phone_info(*, phone_number_id: str, token: str) -> PhoneInfo:
    body = await _call(
        "phone_info", "GET", f"/{phone_number_id}", token=token, query={"fields": PHONE_FIELDS}
    )
    data = body if isinstance(body, dict) else {}
    return PhoneInfo(
        display_phone_number=_text(data, "display_phone_number"),
        verified_name=_text(data, "verified_name"),
        quality_rating=_text(data, "quality_rating"),
        name_status=_text(data, "name_status"),
        messaging_limit=_text(data, "whatsapp_business_manager_messaging_limit"),
        status=_text(data, "status"),
        health_read=isinstance(data.get("health_status"), dict),
        block_code=_blocked_by(data.get("health_status")),
    )


async def business_profile(*, phone_number_id: str, token: str) -> dict[str, Any]:
    """The number's public WhatsApp profile, as Meta holds it."""
    answer = await _call(
        "profile_read",
        "GET",
        f"/{phone_number_id}/whatsapp_business_profile",
        token=token,
        query={"fields": PROFILE_FIELDS},
    )
    rows = answer.get("data") if isinstance(answer, dict) else None
    first = rows[0] if isinstance(rows, list) and rows else None
    if not isinstance(first, dict):
        return {}
    nested = first.get("business_profile")
    return nested if isinstance(nested, dict) else first


async def update_business_profile(
    *, phone_number_id: str, token: str, fields: dict[str, Any]
) -> None:
    """Change only the fields given; the ones left out stay as Meta holds them."""
    await _call(
        "profile_save",
        "POST",
        f"/{phone_number_id}/whatsapp_business_profile",
        token=token,
        body={"messaging_product": "whatsapp", **fields},
    )


async def upload_picture(*, app_id: str, token: str, data: bytes, content_type: str) -> str:
    """Upload one image and return the handle a business profile takes."""
    session = await _call(
        "picture_upload",
        "POST",
        f"/{app_id}/uploads",
        token=token,
        query={
            "file_name": "profile.png" if content_type == "image/png" else "profile.jpg",
            "file_length": str(len(data)),
            "file_type": content_type,
        },
    )
    session_id = session.get("id") if isinstance(session, dict) else None
    if not isinstance(session_id, str) or not _UPLOAD_SESSION_RE.fullmatch(session_id):
        raise GraphError("picture_upload", status=200, meta_code=None)
    sent = await _call(
        "picture_upload",
        "POST",
        f"/{session_id}",
        content=data,
        extra_headers={"Authorization": f"OAuth {token}", "file_offset": "0"},
    )
    handle = sent.get("h") if isinstance(sent, dict) else None
    if not isinstance(handle, str) or not handle.strip() or len(handle) > 4096:
        raise GraphError("picture_upload", status=200, meta_code=None)
    return handle.strip()


async def first_phone_number_id(*, waba_id: str, token: str) -> str | None:
    """The WABA's first number, for a coexistence signup whose event names only the WABA."""
    body = await _call(
        "phone_list", "GET", f"/{waba_id}/phone_numbers", token=token, query={"fields": "id"}
    )
    rows = body.get("data") if isinstance(body, dict) else None
    for row in rows if isinstance(rows, list) else []:
        number_id = row.get("id") if isinstance(row, dict) else None
        if isinstance(number_id, str) and number_id.isdigit():
            return number_id
    return None


@dataclass(frozen=True, slots=True)
class MessageParts:
    """A template's words as Meta holds them: the body with its numbered blanks and an example
    for each, and the parts around it that hold none."""

    body: str
    examples: tuple[str, ...] = ()
    header: str | None = None
    footer: str | None = None
    #: `{kind: call | link, text, value}`.
    button: dict[str, str] | None = None


def components(parts: MessageParts) -> list[dict[str, Any]]:
    """The message as Meta's `components` (templates/components, read 20 Dec 2026)."""
    body: dict[str, Any] = {"type": "BODY", "text": parts.body}
    if parts.examples:
        body["example"] = {"body_text": [list(parts.examples)]}
    out: list[dict[str, Any]] = []
    if parts.header:
        out.append({"type": "HEADER", "format": "TEXT", "text": parts.header})
    out.append(body)
    if parts.footer:
        out.append({"type": "FOOTER", "text": parts.footer})
    if parts.button:
        call = parts.button["kind"] == "call"
        out.append(
            {
                "type": "BUTTONS",
                "buttons": [
                    {
                        "type": "PHONE_NUMBER" if call else "URL",
                        "text": parts.button["text"],
                        "phone_number" if call else "url": parts.button["value"],
                    }
                ],
            }
        )
    return out


async def edit_template(*, template_id: str, token: str, parts: MessageParts) -> None:
    """Replace every part of a template Meta holds: "the API replaces all components with the
    components in the edit request payload" (templates/template-management, read 20 Dec 2026)."""
    answer = await _call(
        "template_edit",
        "POST",
        f"/{template_id}",
        token=token,
        body={"components": components(parts)},
    )
    if not isinstance(answer, dict) or answer.get("success") is not True:
        raise GraphError("template_edit", status=200, meta_code=None)


async def create_template(
    *, waba_id: str, token: str, name: str, language: str, category: str, parts: MessageParts
) -> tuple[str | None, str | None]:
    """Submit one template. Returns (Meta's template id, Meta's status word)."""
    answer = await _call(
        "template_create",
        "POST",
        f"/{waba_id}/message_templates",
        token=token,
        body={
            "name": name,
            "language": language,
            "category": category,
            "components": components(parts),
        },
    )
    data = answer if isinstance(answer, dict) else {}
    template_id = data.get("id")
    status = data.get("status")
    return (
        template_id if isinstance(template_id, str) and template_id.isdigit() else None,
        status if isinstance(status, str) else None,
    )


async def create_code_template(
    *, waba_id: str, token: str, name: str, language: str, minutes: int
) -> str | None:
    """Submit a one-time-code template and return Meta's status word. Meta writes the words; we
    ask for the warning line, the expiry and a copy button (templates/authentication-templates/
    copy-code-button-authentication-templates, read 20 Dec 2026). Codes may go in no other kind
    of template: "you must use an authentication template" (same section)."""
    answer = await _call(
        "template_create",
        "POST",
        f"/{waba_id}/message_templates",
        token=token,
        body={
            "name": name,
            "language": language,
            "category": "AUTHENTICATION",
            "components": [
                {"type": "BODY", "add_security_recommendation": True},
                {"type": "FOOTER", "code_expiration_minutes": minutes},
                {
                    "type": "BUTTONS",
                    "buttons": [{"type": "OTP", "otp_type": "COPY_CODE", "text": "Copy code"}],
                },
            ],
        },
    )
    status = answer.get("status") if isinstance(answer, dict) else None
    return status if isinstance(status, str) else None


@dataclass(frozen=True, slots=True)
class HeldTemplate:
    """A template Meta already holds under a name and language."""

    template_id: str
    status: str | None
    #: None when Meta named no body.
    parts: MessageParts | None
    #: It has a part we do not write (a picture, a second button, a link with a blank), which
    #: an edit from here would remove.
    more: bool = False


def _held_parts(found: Any) -> tuple[MessageParts | None, bool]:
    body = header = footer = None
    button: dict[str, str] | None = None
    more = False
    for part in found if isinstance(found, list) else []:
        kind = str(part.get("type") or "").upper() if isinstance(part, dict) else ""
        words = part.get("text") if kind else None
        if kind == "BODY" and isinstance(words, str):
            body = words
        elif kind == "HEADER" and part.get("format") == "TEXT" and isinstance(words, str):
            header, more = words, more or "{{" in words
        elif kind == "FOOTER" and isinstance(words, str):
            footer = words
        elif kind == "BUTTONS" and isinstance(part.get("buttons"), list):
            button = _held_button(part["buttons"])
            more = more or (button is None and bool(part["buttons"]))
        else:
            more = True
    if body is None:
        return None, more
    return MessageParts(body=body, header=header, footer=footer, button=button), more


def _held_button(buttons: list[Any]) -> dict[str, str] | None:
    one = buttons[0] if len(buttons) == 1 and isinstance(buttons[0], dict) else {}
    kind, key = {
        "PHONE_NUMBER": ("call", "phone_number"),
        "URL": ("link", "url"),
    }.get(str(one.get("type")), ("", ""))
    value, words = one.get(key), one.get("text")
    if not isinstance(value, str) or not isinstance(words, str) or "{{" in value:
        return None
    return {"kind": kind, "text": words, "value": value}


async def find_template(
    *, waba_id: str, token: str, name: str, language: str
) -> HeldTemplate | None:
    answer = await _call(
        "template_find",
        "GET",
        f"/{waba_id}/message_templates",
        token=token,
        query={"name": name, "fields": TEMPLATE_FIELDS},
    )
    rows = answer.get("data") if isinstance(answer, dict) else None
    for row in rows if isinstance(rows, list) else []:
        # Exact, because how loosely Meta matches `name` is not documented.
        if (
            not isinstance(row, dict)
            or row.get("name") != name
            or row.get("language") != language
            or not str(row.get("id") or "").isdigit()
        ):
            continue
        parts, more = _held_parts(row.get("components"))
        status = row.get("status")
        return HeldTemplate(
            template_id=str(row["id"]),
            status=status if isinstance(status, str) else None,
            parts=parts,
            more=more,
        )
    return None


async def template_status(*, template_id: str, token: str) -> tuple[str | None, str | None]:
    """Read one template's review state: (Meta's status word, its rejected reason).

    `GET /<TEMPLATE_ID>` returns `status` by default and lists `rejected_reason` as a field
    (developers.facebook.com/docs/graph-api/reference/whatsapp-business-hsm/, read 29 Oct
    2026, VERIFIED-VENDOR-DOCS); both are asked for by name.
    """
    answer = await _call(
        "template_read",
        "GET",
        f"/{template_id}",
        token=token,
        query={"fields": "status,rejected_reason"},
    )
    data = answer if isinstance(answer, dict) else {}
    status, reason = data.get("status"), data.get("rejected_reason")
    return (
        status if isinstance(status, str) else None,
        reason if isinstance(reason, str) else None,
    )


async def send_message(*, phone_number_id: str, token: str, message: dict[str, Any]) -> str | None:
    """A free-form message from a number, inside the 24 hours after the person last wrote.
    `message` is Meta's own body without `messaging_product`. Answers Meta's id for it."""
    answer = await _call(
        "send",
        "POST",
        f"/{phone_number_id}/messages",
        token=token,
        body={"messaging_product": "whatsapp", "recipient_type": "individual", **message},
    )
    sent = answer.get("messages") if isinstance(answer, dict) else None
    first = sent[0] if isinstance(sent, list) and sent else None
    found = first.get("id") if isinstance(first, dict) else None
    return found if isinstance(found, str) else None


async def mark_read(*, phone_number_id: str, token: str, message_id: str) -> None:
    """Two blue ticks and "typing…" on a message we are about to answer. Meta takes both in one
    call and drops the typing after 25 seconds or our answer (typing-indicators, read 28 Dec
    2026)."""
    await _call(
        "mark_read",
        "POST",
        f"/{phone_number_id}/messages",
        token=token,
        body={
            "messaging_product": "whatsapp",
            "status": "read",
            "message_id": message_id,
            "typing_indicator": {"type": "text"},
        },
    )


#: The hosts Meta's media addresses are on (the audio webhook's example is
#: `lookaside.fbsbx.com`, read 28 Dec 2026). Our token goes with the request, so it goes nowhere
#: else.
_MEDIA_HOSTS: Final = (".fbsbx.com", ".facebook.com")


async def download_media(
    *, phone_number_id: str, token: str, media_id: str, max_bytes: int
) -> bytes | None:
    """The file behind an incoming message, or None when it is over `max_bytes`. Its address
    works for 5 minutes and only with our token (business-phone-numbers/media, read 28 Dec
    2026)."""
    about = await _call(
        "media_read",
        "GET",
        f"/{media_id}",
        token=token,
        query={"phone_number_id": phone_number_id},
    )
    found = about if isinstance(about, dict) else {}
    size, url = found.get("file_size"), found.get("url")
    if isinstance(size, int) and size > max_bytes:
        return None
    parts = urlsplit(url) if isinstance(url, str) else None
    if parts is None or parts.scheme != "https":
        raise GraphError("media_read", status=0, meta_code=None)
    if not f".{parts.hostname or ''}".endswith(_MEDIA_HOSTS):
        log.warning("whatsapp_media_host_unknown")
        raise GraphError("media_read", status=0, meta_code=None)
    try:
        async with egress_client(timeout=GRAPH_TIMEOUT_S, follow_redirects=False) as http:
            capped = await read_capped(
                http,
                http.build_request("GET", str(url), headers={"Authorization": f"Bearer {token}"}),
                max_bytes=max_bytes,
                deadline_s=GRAPH_TIMEOUT_S,
            )
    except (httpx.HTTPError, TimeoutError) as exc:
        log.warning("whatsapp_media_unread", extra={"error": type(exc).__name__})
        raise GraphError("media_download", status=0, meta_code=None) from exc
    if capped.overflowed:
        return None
    if capped.response.status_code != 200:
        raise GraphError("media_download", status=capped.response.status_code, meta_code=None)
    return capped.response.content


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


__all__ = [
    "GRAPH_BASE",
    "PIN_MISMATCH_CODE",
    "TEMPLATE_EXISTS_SUBCODE",
    "TOKEN_EXPIRED_CODE",
    "TRY_AGAIN_CODES",
    "GraphError",
    "HeldTemplate",
    "MessageParts",
    "PhoneInfo",
    "TokenInfo",
    "business_profile",
    "components",
    "create_code_template",
    "create_template",
    "download_media",
    "dumps",
    "edit_template",
    "error_code",
    "exchange_code",
    "find_template",
    "first_phone_number_id",
    "mark_read",
    "phone_info",
    "register_number",
    "send_message",
    "set_pin",
    "subscribe_app",
    "template_status",
    "token_info",
    "token_refused",
    "unsubscribe_app",
    "update_business_profile",
    "upload_picture",
]
