"""DigiLocker, asked directly: the government's own platform, with nobody in between (D-1213).

Written from two official documents of the National e-Governance Division, linked from
https://apisetu.gov.in/digilocker and read 26 Dec 2026 (VERIFIED-VENDOR-DOCS). "MP" below is
"Requester - Meri Pehchaan API Specification" v2.4 (9 Sep 2026); "RQ" is "Requester API
Specification" v1.12 (20 Sep 2023).

MP AND NOT RQ, because MP answers with exactly what we want. Its `scope=openid` with
`acr=aadhaar` or `acr=pan` (MP p.6) returns the account's name and the verified record's
number inside the sign-in's own `id_token`, the Aadhaar already masked. RQ has no such answer:
a masked Aadhaar would mean downloading the e-Aadhaar XML (RQ p.19), a full identity record
whose layout that document does not give. With MP no document is ever requested.

  authorize  GET  {BASE}/1/authorize   MP p.4-7: `response_type` code, `client_id`,
             `redirect_uri` ("the exact URI registered"), `state`, `code_challenge` (S256,
             no padding) with `code_challenge_method`, `purpose` and `service_name` (both
             shown on the consent page; letters, digits, spaces, underscores), `scope`,
             `acr`, `consent_valid_till`, `prompt` login ("forces a fresh login"). It returns
             `code` and `state`, or `error`, `error_description` and `state`.
  token      POST {BASE}/2/token       MP p.7-9: form `code`, `grant_type`
             authorization_code, `client_id`, `client_secret`, `redirect_uri`,
             `code_verifier`; answers `access_token`, `expires_in`, `scope`, `id_token`.
             Errors are given as 400 and 401 only.
  revoke     POST {BASE}/1/revoke      MP p.13, RQ p.10: Basic auth, form `token`,
             `token_type_hint`; "if applicable, other tokens based on the same
             authorisation grant" go with it. RQ: 200, for an invalid token too.
  issuers    POST {BASE}/1/pull/issuers  MP p.31-33: `clientid`, `ts`, `hmac`. Needs no
             person, so it is how the console asks whether our credentials are good.

THE CLAIM NAMES COME FROM A SAMPLE. MP lists no claims: `given_name`, `masked_aadhaar`,
`pan_number`, `aud`, `iss`, `exp` and `jti` are read from the token printed on p.8-9. An answer
without them verifies nobody and raises `digilocker_answer_unreadable` (OPERATIONS gate K-2).

THE TOKEN'S SIGNATURE IS NOT CHECKED: neither document says where DigiLocker's keys are. It
comes from the token endpoint over TLS in exchange for our secret, which OpenID Connect Core
§3.1.3.7 item 6 allows in place of the signature, and it is passed nowhere else
(`authn/google.py` does the same).

WHAT LEAVES THIS MODULE is a `VerificationOutcome`. The token carries the date of birth, phone,
email and DigiLocker id, and for a PAN the full number: they are read past in memory, and never
stored or logged. The access token is used for nothing and revoked before we answer.
"""

from __future__ import annotations

import base64
import hashlib
import re
import time
from collections.abc import Callable
from typing import Any, Final, Literal
from urllib.parse import urlencode

import httpx
import jwt

from apps.api.compliance.kyc_consent import CONSENT_PURPOSE
from apps.api.compliance.kyc_providers.base import IdDocument, VerificationOutcome
from apps.api.core.alerting import alert
from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import digilocker_return_address
from apps.api.core.logging import get_logger
from apps.api.integrations.egress_guard import egress_client

log = get_logger(__name__)

BASE_URL: Final = "https://digilocker.meripehchaan.gov.in/public/oauth2"
AUTHORIZE_URL: Final = f"{BASE_URL}/1/authorize"
TOKEN_URL: Final = f"{BASE_URL}/2/token"
REVOKE_URL: Final = f"{BASE_URL}/1/revoke"
ISSUERS_URL: Final = f"{BASE_URL}/1/pull/issuers"
TIMEOUT_S: Final = 10.0

#: The sample token's issuer, and the host MP's token endpoint is on. Which one a live answer
#: names is UNKNOWN until the first one is seen.
ISSUERS: Final = frozenset(
    {"https://api.digitallocker.gov.in", "https://digilocker.meripehchaan.gov.in"}
)
#: Clock skew tolerated on the token's `exp`.
LEEWAY_S: Final = 60
#: How long the owner's consent is asked to last. Access ends at the revoke, a moment later;
#: this bounds it if that is lost. MP p.6 wants "UNIX (or POSIX) format and the IST time
#: zone", which can be read as the plain instant or as one 5½ hours on, and a day is in the
#: future either way.
CONSENT_LASTS_S: Final = 24 * 3600
_IST_OFFSET_S: Final = 19_800

_PAN: Final = re.compile(r"[A-Z]{5}[0-9]{4}[A-Z]")
#: `xxxxxxx1234` in the sample: a mask, then exactly the last four digits. A longer run of
#: digits is not a masked number and is refused.
_MASKED_AADHAAR: Final = re.compile(r"[Xx*\- ]+([0-9]{4})")
_ANSWER_ID: Final = re.compile(r"(?=.*[A-Za-z-])[A-Za-z0-9._-]{8,64}")
_NAME_MAX: Final = 200

#: Why a run ended without an identity, in our words. The client's screen has a sentence and a
#: next step for each (`lib/api/verifyBusiness.ts`).
CANCELLED: Final = "consent_denied"
LATE: Final = "link_expired"
NO_DOCUMENT: Final = "document_unavailable"
REFUSED: Final = "provider_refused"
UNREACHABLE: Final = "provider_unreachable"
NOT_SET_UP: Final = "provider_setup"

CredentialCheck = Literal["accepted", "refused", "unreachable"]


def pkce_challenge(verifier: str) -> str:
    """MP p.5: Base64URL, without padding, of the verifier's SHA-256."""
    digest = hashlib.sha256(verifier.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def return_error_reason(error: str) -> str:
    """What the `error` DigiLocker sent the browser back with means. MP p.7: "an error code as
    per the OAuth 2.0 spec", where `access_denied` is the owner saying no (RFC 6749 §4.1.2.1)."""
    return CANCELLED if error == "access_denied" else REFUSED


class DigiLocker:
    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        transport: httpx.AsyncBaseTransport | None = None,
        now: Callable[[], float] = time.time,
    ) -> None:
        self._client_id = client_id
        self._client_secret = client_secret
        self._transport = transport
        self._now = now

    @property
    def name(self) -> str:
        return "digilocker"

    @property
    def contract_verified(self) -> bool:
        return True

    def _http(self) -> httpx.AsyncClient:
        if self._transport is not None:
            return httpx.AsyncClient(transport=self._transport, timeout=TIMEOUT_S)
        return egress_client(timeout=TIMEOUT_S, follow_redirects=False)

    def authorize_url(self, *, state: str, code_verifier: str, id_document: IdDocument) -> str:
        params = {
            "response_type": "code",
            "client_id": self._client_id,
            "redirect_uri": digilocker_return_address(),
            "state": state,
            "code_challenge": pkce_challenge(code_verifier),
            "code_challenge_method": "S256",
            "purpose": CONSENT_PURPOSE,
            "service_name": PRODUCT,
            "scope": "openid",
            "acr": id_document,
            "consent_valid_till": str(int(self._now()) + CONSENT_LASTS_S),
            # A browser already signed in to DigiLocker may belong to somebody else.
            "prompt": "login",
        }
        return f"{AUTHORIZE_URL}?{urlencode(params)}"

    async def exchange(
        self, *, provider_ref: str, code: str, code_verifier: str, id_document: IdDocument
    ) -> VerificationOutcome:
        async with self._http() as http:
            try:
                response = await http.post(
                    TOKEN_URL,
                    data={
                        "code": code,
                        "grant_type": "authorization_code",
                        "client_id": self._client_id,
                        "client_secret": self._client_secret,
                        "redirect_uri": digilocker_return_address(),
                        "code_verifier": code_verifier,
                    },
                )
            except httpx.HTTPError as exc:
                # Not asked again: the code may have arrived, and it works once.
                log.warning("digilocker_unreachable", extra={"error": type(exc).__name__})
                return _ended(provider_ref, UNREACHABLE)
            body = _json_object(response)
            if response.status_code != 200:
                return _ended(provider_ref, _refusal(response.status_code, body))
            await self._revoke(http, body)
        return self._read(provider_ref, body, id_document)

    async def _revoke(self, http: httpx.AsyncClient, body: dict[str, Any]) -> None:
        """Give back every token of the answer. One that cannot be given back ends by itself
        (`expires_in`, 3600 seconds in the sample), so the owner is not held up over it."""
        for hint in ("access_token", "refresh_token"):
            token = body.get(hint)
            if not isinstance(token, str) or not token:
                continue
            try:
                answer = await http.post(
                    REVOKE_URL,
                    data={"token": token, "token_type_hint": hint},
                    auth=httpx.BasicAuth(self._client_id, self._client_secret),
                )
                said = str(answer.status_code)
            except httpx.HTTPError as exc:
                said = type(exc).__name__
            if said != "200":
                log.warning("digilocker_token_not_revoked", extra={"hint": hint, "said": said})

    def _read(
        self, provider_ref: str, body: dict[str, Any], id_document: IdDocument
    ) -> VerificationOutcome:
        claims = self._claims(body.get("id_token"))
        name = " ".join(str(claims.get("given_name") or "").split()) if claims else ""
        if claims is None or not name or len(name) > _NAME_MAX or name.isdigit():
            alert("ROUTE_HANDLER", "digilocker_answer_unreadable")
            return _ended(provider_ref, REFUSED)
        masked = _masked(claims, id_document)
        if masked is None:
            return _ended(provider_ref, NO_DOCUMENT)
        answer_id = claims.get("jti")
        return VerificationOutcome(
            provider_ref=provider_ref,
            verified=True,
            verified_name=name,
            masked_id=masked,
            provider_answer_id=answer_id
            if isinstance(answer_id, str) and _ANSWER_ID.fullmatch(answer_id)
            else None,
        )

    def _claims(self, id_token: object) -> dict[str, Any] | None:
        """The token's claims, or None when it is not an answer to US that is still good."""
        if not isinstance(id_token, str):
            log.warning("digilocker_answer_rejected", extra={"failed": "missing"})
            return None
        try:
            claims: dict[str, Any] = jwt.decode(id_token, options={"verify_signature": False})
        except jwt.PyJWTError:
            log.warning("digilocker_answer_rejected", extra={"failed": "shape"})
            return None
        aud = claims.get("aud")
        exp = claims.get("exp")
        checks = {
            "iss": claims.get("iss") in ISSUERS,
            "aud": (aud if isinstance(aud, list) else [aud]) == [self._client_id],
            "exp": isinstance(exp, int | float) and exp + LEEWAY_S > self._now(),
        }
        failed = [check for check, ok in checks.items() if not ok]
        if failed:
            # Which check, never what the token said.
            log.warning("digilocker_answer_rejected", extra={"failed": ",".join(failed)})
            return None
        return claims

    async def check_credentials(self) -> CredentialCheck:
        """Whether DigiLocker takes our client ID and secret, by asking for its public list of
        issuers. `ts` is asked for in "UNIX (or POSIX) format in IST time zone" (MP p.31); the
        plain instant goes first, and the other reading only if the timestamp is what it
        objects to."""
        now = int(self._now())
        async with self._http() as http:
            for ts in (now, now + _IST_OFFSET_S):
                signed = f"{self._client_secret}{self._client_id}{ts}".encode()
                try:
                    response = await http.post(
                        ISSUERS_URL,
                        data={
                            "clientid": self._client_id,
                            "ts": str(ts),
                            "hmac": hashlib.sha256(signed).hexdigest(),
                        },
                    )
                except httpx.HTTPError as exc:
                    log.warning("digilocker_unreachable", extra={"error": type(exc).__name__})
                    return "unreachable"
                if response.status_code == 200:
                    return "accepted"
                if response.status_code not in (400, 401):
                    return "unreachable"
                said = str(_json_object(response).get("error_description") or "").lower()
                if "timestamp" not in said:
                    return "refused"
        return "refused"


def _ended(provider_ref: str, reason: str) -> VerificationOutcome:
    return VerificationOutcome(provider_ref=provider_ref, verified=False, failure_reason=reason)


def _refusal(status: int, body: dict[str, Any]) -> str:
    """Why the token endpoint gave none. MP names its codes for the refresh call only (p.13);
    `invalid_client` is our own credentials, `invalid_grant` a code spent or out of time."""
    error = body.get("error")
    known = error if error in _TOKEN_ERRORS else "unnamed"
    log.warning("digilocker_exchange_refused", extra={"status": status, "error": known})
    if error in _OUR_FAULT:
        alert("ROUTE_HANDLER", "digilocker_credentials_refused")
        return NOT_SET_UP
    if status >= 500:
        return UNREACHABLE
    return LATE if error == "invalid_grant" else REFUSED


_OUR_FAULT: Final = ("invalid_client", "unauthorized_client")
_TOKEN_ERRORS: Final = (*_OUR_FAULT, "invalid_grant", "invalid_grant_type", "unexpected_error")


def _masked(claims: dict[str, Any], id_document: IdDocument) -> str | None:
    if id_document == "aadhaar":
        shown = _MASKED_AADHAAR.fullmatch(str(claims.get("masked_aadhaar") or "").strip())
        return f"XXXX-XXXX-{shown[1]}" if shown else None
    pan = str(claims.get("pan_number") or "").strip().upper()
    return f"XXXXX{pan[5:9]}X" if _PAN.fullmatch(pan) else None


def _json_object(response: httpx.Response) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


__all__ = [
    "AUTHORIZE_URL",
    "CANCELLED",
    "ISSUERS_URL",
    "LATE",
    "NOT_SET_UP",
    "NO_DOCUMENT",
    "REFUSED",
    "REVOKE_URL",
    "TOKEN_URL",
    "UNREACHABLE",
    "CredentialCheck",
    "DigiLocker",
    "pkce_challenge",
    "return_error_reason",
]
