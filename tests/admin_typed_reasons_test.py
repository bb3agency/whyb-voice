"""A reason an operator must type is words, not spaces: it is what a client reads for why
their account closed, their request was declined or their fee excused, and what an audit row
keeps."""

from __future__ import annotations

import uuid

import pytest
from apps.api.admin.closure_routes import CloseIn
from apps.api.admin.routes import RejectIn
from apps.api.announcements.schemas import AnnouncementIn, AnnouncementUpdateIn
from apps.api.billing.payment_routes import RefundIn
from apps.api.billing.platform_fee_routes import (
    ManualFeePaymentIn,
    WaiverIn,
    fee_waiver_confirmation,
)
from apps.api.compliance.tenant_erasure_routes import TenantErasureIn
from apps.api.main import app
from apps.api.ops.config_routes import RateCardCancelIn
from apps.api.ops.engine_switch_routes import EngineSwitchIn
from apps.api.ops.loop_place_routes import LoopMoveIn
from apps.api.tenancy.call_lines_routes import DeclineIn
from apps.api.tenancy.client_request_routes import DeclineRequestIn
from httpx import ASGITransport, AsyncClient
from pydantic import BaseModel, ValidationError
from tests.adversarial_pass_test import _make_org
from tests.impersonation_grant_test import _make_admin


@pytest.mark.parametrize(
    ("form", "field"),
    [
        (CloseIn, "reason"),
        (TenantErasureIn, "reason"),
        (RejectIn, "reason"),
        (DeclineIn, "reason"),
        (DeclineRequestIn, "reason"),
        (WaiverIn, "reason"),
        (ManualFeePaymentIn, "reference"),
        (RefundIn, "reason"),
        (EngineSwitchIn, "reason"),
        (LoopMoveIn, "reason"),
    ],
)
def test_spaces_are_no_reason_and_the_words_are_kept_without_them(
    form: type[BaseModel], field: str
) -> None:
    with pytest.raises(ValidationError) as refused:
        form.model_validate({field: " " * 5})
    assert (field,) in {error["loc"] for error in refused.value.errors()}
    # The other fields are missing here, so only this one's own errors are read.
    try:
        kept = getattr(form.model_validate({field: "  Asked by phone  "}), field)
    except ValidationError as missing:
        assert (field,) not in {error["loc"] for error in missing.errors()}
    else:
        assert kept == "Asked by phone"


def test_an_emptied_link_label_is_no_label() -> None:
    """The form sends the emptied box as "", which the table refuses without a link."""
    for form in (AnnouncementIn, AnnouncementUpdateIn):
        assert form.model_validate({"message": "Hello", "link_label": "  "}).link_label is None


@pytest.mark.parametrize("at", ["9999-12-31T23:59:59Z", "0001-01-01T00:00:00+14:00"])
def test_a_time_with_no_india_time_is_refused(at: str) -> None:
    with pytest.raises(ValidationError) as refused:
        RateCardCancelIn.model_validate({"effective_from": at, "reason": "Typed wrong"})
    assert refused.value.errors()[0]["loc"] == ("effective_from",)


async def test_a_blank_reason_for_excusing_the_fee_is_refused_and_not_an_error() -> None:
    org = await _make_org()
    tenant_id = uuid.UUID(str(org["id"]))
    _admin, token = await _make_admin("superadmin")
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Confirm-Action": fee_waiver_confirmation(tenant_id),
    }
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        for reason, status in (("     ", 422), ("  First month on us  ", 200)):
            saved = await http.put(
                f"/v1/admin/tenants/{tenant_id}/platform-fee/waiver",
                headers=headers,
                json={"reason": reason},
            )
            assert saved.status_code == status, saved.text
        assert saved.json()["waiver"]["reason"] == "First month on us"
