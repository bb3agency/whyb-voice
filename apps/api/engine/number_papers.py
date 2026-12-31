"""A client's business documents at the company a phone number is rented from (D-1117).

An Indian number is rented in the name of the business that uses it, and the company renting it
out checks that business first. Each account of ours takes the documents its own way:

* **Plivo**: one request files the application with its files, and its state is read back
  (`own-loop-findings/2026-12-03/plivo/numbers_compliance.md`, "Create a Compliance Application").
  Which files it wants is asked each time (`Requirements`), because its pages disagree: the API
  page lists a registration certificate AND a GST certificate, the guide for our kind of account
  (`https://www.plivo.com/docs/numbers/india-kyc-platform-partners.md`, read 19 Dec 2026) "any
  one" of a GST certificate, a Certificate of Incorporation or a Udyam certificate. So what we
  hold of the list is sent, and Plivo decides.
* **Exotel**: no request does it. Exotel checks the
  ACCOUNT's own company and keeps its numbers in its own name (`own-loop-findings/2026-12-03/
  exotel/kyc-verification.md`, `ownership-of-landline-exophones.md`). A person does what is
  needed there and records the outcome.

Vendor shapes stay here. Files are read from our encrypted store by the caller, live in memory for
the one request, and are never logged.
"""

from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal, Protocol
from urllib.parse import quote

from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.engine.carrier_refusals import plivo_papers_refusal
from apps.api.engine.plivo_subaccounts import subaccount_of
from apps.api.engine.vendor_http import EngineRejectedError, listed_rows, one_record
from apps.api.reliability.call_claims import callback_address

#: Whose desk a client's documents go to.
PapersAccount = Literal["plivo", "exotel"]
#: `none`: never sent. `sending`: handed over, and the answer has not been read yet.
PapersStatus = Literal[
    "none", "sending", "submitted", "accepted", "rejected", "suspended", "expired", "unknown"
]
#: The two certificates a business can prove itself with, and the documents that are each.
CertificateKind = Literal["registration", "gst"]
CERTIFICATES: Final[dict[CertificateKind, frozenset[str]]] = {
    "registration": frozenset({"incorporation", "udyam"}),
    "gst": frozenset({"gst"}),
}

ACCOUNT_NAMES: Final[dict[PapersAccount, str]] = {
    "plivo": "Plivo",
    "exotel": "Exotel",
}

#: The accounts that take documents by request; a person files them with the others.
TAKES_PAPERS: Final[frozenset[PapersAccount]] = frozenset({"plivo"})

#: Landline numbers (022, 080, ...): the ones for a business's own service and transactional
#: calls. 140 is for promotional calls and 160 for banks (`numbers_rent-india-numbers.md`,
#: "Rent Numbers After Approval").
PLIVO_NUMBER_TYPE: Final = "local"

_STATUSES: Final[dict[str, PapersStatus]] = {
    "submitted": "submitted",
    "accepted": "accepted",
    "rejected": "rejected",
    "suspended": "suspended",
    "expired": "expired",
}
_NOTE_MAX: Final = 1000


def papers_account() -> PapersAccount:
    """Where a client's documents go: the carrier account its new number is rented on."""
    return get_settings().carrier


@dataclass(frozen=True, slots=True)
class Paper:
    """One certificate of the business, decrypted for this request only."""

    #: `gst`, `incorporation` or `udyam`.
    kind: str
    filename: str
    content_type: str
    data: bytes


@dataclass(frozen=True, slots=True)
class BusinessPapers:
    legal_name: str
    owner_name: str
    gstin: str | None
    papers: tuple[Paper, ...]


@dataclass(frozen=True, slots=True)
class WantedPaper:
    """One certificate the account asks for."""

    name: str
    certificate: CertificateKind
    #: The documents of ours that are it: `CERTIFICATES[certificate]`, or fewer where the account
    #: asks for one of them by name.
    kinds: frozenset[str]


@dataclass(frozen=True, slots=True)
class PapersState:
    """Where an application stands, in our words."""

    status: PapersStatus
    #: The account's own id for it, which renting a number quotes.
    ref: str | None = None
    #: Why it was turned down, in the account's words. For operators only: it names vendors.
    note: str | None = None


class NumberPapers(Protocol):
    account: PapersAccount

    async def wanted(self) -> Sequence[WantedPaper]: ...

    # `account_ref` on each: the business's own sub-account at the account (D-1126), which its
    # application is filed for and read from; None for the account itself. An account without
    # sub-accounts ignores it.

    async def find(
        self, business: BusinessPapers, *, marker: str, account_ref: str | None = None
    ) -> PapersState | None:
        """An application of this business already there, so a lost answer is never sent twice."""
        ...

    async def send(
        self,
        business: BusinessPapers,
        *,
        marker: str,
        rejected_ref: str | None,
        account_ref: str | None = None,
    ) -> PapersState:
        """File it, or file it again over one that was rejected."""
        ...

    async def read(self, ref: str, *, account_ref: str | None = None) -> PapersState | None:
        """None when the account holds no such application any more."""
        ...

    async def link(
        self, e164: str, ref: str, *, account_ref: str | None = None, move: bool = False
    ) -> bool:
        """Put a number the account already holds under this business's application. One outside
        the business's sub-account is moved in first when `move`, else left where it is and
        False: once linked there it can never leave, so only a person asks for that."""
        ...


def application_not_accepted() -> ProblemError:
    """No number is rented in India before the business it is for has been accepted."""
    return ProblemError.business_rule(
        "number_application_not_accepted",
        "The phone company has not accepted this business's documents yet, so a number cannot "
        "be rented for it.",
        remediation="Open New numbers, send its documents and wait until they are accepted.",
    )


def _refused(detail: str, remediation: str) -> ProblemError:
    return ProblemError.business_rule("number_papers_refused", detail, remediation=remediation)


def _not_taken(exc: EngineRejectedError, account: PapersAccount) -> ProblemError:
    """A filing the account turned down at once. Its own sentence is in the log and not here
    (`EngineRejectedError`)."""
    if not exc.request_refused:
        raise exc
    return _refused(
        f"{ACCOUNT_NAMES[account]} did not take the application. Nothing was filed.",
        "Check that the business name is exactly the one on the certificates and that each file "
        "is clear and complete, then send again.",
    )


def _unusable(what: str) -> ProblemError:
    return ProblemError(
        kind="dependency",
        code="engine_bad_response",
        title="The phone company returned an unusable answer",
        detail=what,
        failure_stage="CORE_LOGIC",
    )


def _state(row: dict[str, Any], id_key: str) -> PapersState:
    ref, note = row.get(id_key), row.get("rejection_reason")
    return PapersState(
        status=_STATUSES.get(str(row.get("status") or "").lower(), "unknown"),
        ref=str(ref) if ref else None,
        note=str(note)[:_NOTE_MAX] if note else None,
    )


Request = Callable[..., Awaitable[dict[str, Any]]]
#: Moves a number the main account holds into a sub-account (`PlivoCarrier.move_into`).
Move = Callable[[str, str], Awaitable[None]]


def _plivo_callback(marker: str) -> dict[str, str]:
    """Where Plivo says an application's status changed: "HTTPS only", signed with V3, and with
    no field naming whose it is (plivo.com/docs/numbers/compliance, read 11 Dec 2026), so the
    address names it, by the alias it is filed under. Only on the first filing: a correction
    keeps the application, and the page does not say a PATCH takes the field. Without an HTTPS
    address of ours, or our key, none is given and the quarter-hourly reading alone decides."""
    base = get_settings().webhook_base_url
    if not base.startswith("https://"):
        return {}
    try:
        url = callback_address(base, "plivo", "papers", application=marker)
    except ProblemError:
        return {}
    return {"callback_url": url, "callback_method": "POST"}


def _filed_for(account_ref: str | None) -> dict[str, str]:
    """Get and List take `subaccount`: an Auth ID reads only what was filed for it. Left out for
    one filed on the main account, where an empty value would hide one filed before D-1126."""
    return {"subaccount": account_ref} if account_ref else {}


#: The certificates a Plivo document type can name, each as its name spells it.
_NAMED: Final[dict[str, re.Pattern[str]]] = {
    "gst": re.compile(r"gst|goods and services", re.IGNORECASE),
    "incorporation": re.compile(r"incorporation|\bcin\b|\bcoi\b", re.IGNORECASE),
    "udyam": re.compile(r"udyam|\bmsme\b", re.IGNORECASE),
}
#: A name that says only that the business is registered is met by either of these.
_REGISTERED: Final = re.compile(r"registration|business certificate", re.IGNORECASE)


def _kinds_named(name: str) -> frozenset[str]:
    """Which certificates of ours a document type's name is, or none we collect. A name that
    spells one out ("Udyam Registration Certificate") is that one alone."""
    named = frozenset(kind for kind, spelt in _NAMED.items() if spelt.search(name))
    if not named and _REGISTERED.search(name):
        return CERTIFICATES["registration"]
    return named


class PlivoPapers:
    account: PapersAccount = "plivo"

    _PATH: Final = "/PhoneNumber/Compliance/"

    def __init__(self, request: Request, move: Move | None = None) -> None:
        self._request = request
        self._move = move

    async def _types(self) -> list[tuple[dict[str, Any], frozenset[str]]]:
        """The document types it wants a file for, each with the certificates of ours it is."""
        found = await self._request(
            "GET",
            f"{self._PATH}Requirements",
            route="/PhoneNumber/Compliance/Requirements",
            params={
                "country_iso": "IN",
                "number_type": PLIVO_NUMBER_TYPE,
                "user_type": "business",
            },
        )
        types: list[tuple[dict[str, Any], frozenset[str]]] = []
        for row in found.get("document_types") or ():
            if not isinstance(row, dict) or not row.get("document_type_id"):
                continue
            name = str(row.get("name") or "")
            if kinds := _kinds_named(name):
                types.append((row, kinds))
            elif row.get("proof_required"):
                raise _refused(
                    f"Plivo now also asks for something we do not collect: {name}.",
                    "File this one in Plivo's console, then record it here.",
                )
        if not types:
            raise _unusable("Plivo did not say which documents it needs.")
        return types

    async def wanted(self) -> Sequence[WantedPaper]:
        return [
            WantedPaper(
                name=str(row["name"]),
                certificate="gst" if kinds == CERTIFICATES["gst"] else "registration",
                kinds=kinds,
            )
            for row, kinds in await self._types()
        ]

    def _fields(self, row: dict[str, Any], business: BusinessPapers) -> dict[str, str]:
        filled: dict[str, str] = {}
        for field in row.get("required_fields") or ():
            name = str(field.get("field_name") or "")
            if name == "business_name":
                filled[name] = business.legal_name
            elif field.get("required"):
                raise _refused(
                    "Plivo now also asks for something we do not collect: "
                    f"{field.get('friendly_name') or name}.",
                    "File this one in Plivo's console, then record it here.",
                )
        return filled

    async def send(
        self,
        business: BusinessPapers,
        *,
        marker: str,
        rejected_ref: str | None,
        account_ref: str | None = None,
    ) -> PapersState:
        documents: list[dict[str, Any]] = []
        files: dict[str, tuple[str, bytes, str]] = {}
        unsent = list(business.papers)
        # The type that takes the fewest kinds first, so one that takes either certificate does
        # not use up the only one another type can take. Each paper goes once: "Submitting the
        # same file for both document slots will be rejected" (`numbers/compliance.md`).
        for row, kinds in sorted(await self._types(), key=lambda one: len(one[1])):
            paper = next((p for p in unsent if p.kind in kinds), None)
            if paper is None:
                continue
            unsent.remove(paper)
            files[f"documents[{len(documents)}].file"] = (
                paper.filename,
                paper.data,
                paper.content_type,
            )
            documents.append(
                {
                    "document_type_id": row["document_type_id"],
                    "data_fields": self._fields(row, business),
                }
            )
        if not documents:
            raise _refused(
                "We hold none of the certificates Plivo asks for.",
                "Ask the client for one, then send again.",
            )
        end_user: dict[str, Any] = {"name": business.legal_name, "country": "IN"}
        body: dict[str, Any] = {"alias": marker, "end_user": end_user, "documents": documents}
        if rejected_ref is None:
            end_user["type"] = "business"
            body |= {
                "country_iso": "IN",
                "number_type": PLIVO_NUMBER_TYPE,
                **_plivo_callback(marker),
                # Filed for the business's own sub-account with our main credentials
                # (`https://www.plivo.com/docs/numbers/compliance.md`, Create, read 11 Dec 2026).
                **({"subaccount": account_ref} if account_ref else {}),
            }
            method, path, route = "POST", self._PATH, "/PhoneNumber/Compliance/"
        else:
            # Only a rejected one is corrected, with every file again ("Documents are fully
            # replaced"). `subaccount` "cannot be changed. Leave it out", so it is.
            method, path = "PATCH", f"{self._PATH}{quote(rejected_ref, safe='')}"
            route = "/PhoneNumber/Compliance/{id}"
        try:
            answered = await self._request(
                method,
                path,
                route=route,
                data={"data": json.dumps(body)},
                files=files,
                refusal=plivo_papers_refusal,
            )
        except EngineRejectedError as exc:
            raise _not_taken(exc, self.account) from exc
        ref = answered.get("compliance_id") or rejected_ref
        if not ref:
            raise _unusable(
                "Plivo took the application without naming it. Check it, do not resend."
            )
        return PapersState(status="submitted", ref=str(ref))

    async def find(
        self, business: BusinessPapers, *, marker: str, account_ref: str | None = None
    ) -> PapersState | None:
        found = await self._request(
            "GET",
            self._PATH,
            route="/PhoneNumber/Compliance/",
            params={"alias": marker, "limit": 20, **_filed_for(account_ref)},
        )
        for row in listed_rows(found, "compliances"):
            if row.get("alias") == marker:
                return _state(row, "compliance_id")
        return None

    async def read(self, ref: str, *, account_ref: str | None = None) -> PapersState | None:
        found = await self._request(
            "GET",
            f"{self._PATH}{quote(ref, safe='')}",
            route="/PhoneNumber/Compliance/{id}",
            params=_filed_for(account_ref),
            absent_is_success=True,
        )
        held = one_record(found, "compliance")
        return _state(held["compliance"], "compliance_id") if held else None

    async def link(
        self, e164: str, ref: str, *, account_ref: str | None = None, move: bool = False
    ) -> bool:
        """An application filed for a sub-account "can be linked only to that subaccount's
        numbers" (compliance.md, Bulk Link), and a number linked to one "can't move to another
        subaccount or back to your main account" (account-phone-numbers.md, Update)."""
        if account_ref is not None:
            number = "".join(ch for ch in e164 if ch.isdigit())
            row = await self._request(
                "GET", f"/Number/{number}/", route="/Number/{number}/", absent_is_success=True
            )
            if not row:
                raise _refused(
                    "Plivo does not hold this number, so it cannot be put in the client's name.",
                    "Rent it again or record the number Plivo holds, then try again.",
                )
            if subaccount_of(row) != account_ref:
                if not move:
                    return False
                if self._move is None:
                    raise _refused(
                        "This number is not in the client's own account at the phone company.",
                        "Move it there in the phone company's console, then try again.",
                    )
                await self._move(e164, account_ref)
        answered = await self._request(
            "POST",
            f"{self._PATH}Link/",
            route="/PhoneNumber/Compliance/Link/",
            json={"numbers": [{"number": e164, "compliance_application_id": ref}]},
        )
        report = answered.get("report") or []
        if not report or report[0].get("status") != "success":
            raise _refused(
                "Plivo did not put this number in the client's name.",
                "Check the number and the client's application in Plivo's console, then try again.",
            )
        return True


_INSTALLED: dict[PapersAccount, NumberPapers] = {}


def number_papers(account: PapersAccount) -> NumberPapers | None:
    """The desk that takes documents by request; None where a person files them."""
    if account in _INSTALLED:
        return _INSTALLED[account]
    if account == "plivo":
        from apps.api.engine.carriers import PlivoCarrier, carrier

        plivo = carrier("plivo")
        assert isinstance(plivo, PlivoCarrier)
        return PlivoPapers(plivo.request, plivo.move_into)
    return None


def install_number_papers(desk: NumberPapers | None) -> None:
    """Test seam: a desk over a stand-in, or none."""
    _INSTALLED.clear()
    if desk is not None:
        _INSTALLED[desk.account] = desk


__all__ = [
    "ACCOUNT_NAMES",
    "CERTIFICATES",
    "PLIVO_NUMBER_TYPE",
    "TAKES_PAPERS",
    "BusinessPapers",
    "CertificateKind",
    "NumberPapers",
    "Paper",
    "PapersAccount",
    "PapersState",
    "PapersStatus",
    "PlivoPapers",
    "WantedPaper",
    "application_not_accepted",
    "install_number_papers",
    "number_papers",
    "papers_account",
]
