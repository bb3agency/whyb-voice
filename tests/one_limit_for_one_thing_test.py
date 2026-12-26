"""The same thing is taken with the same limits wherever a person gives it.

A business name, a person's own name and a typed phone number each reach the server through
several routes. Two ceilings mean a value one screen saved is refused by the next one.
"""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.actions.routes import TestActionIn
from apps.api.admin.operator_routes import OperatorCreateIn
from apps.api.admin.routes import CreateOrgIn, EditTenantIn, InviteIn, OwnerIn
from apps.api.agents.trial_call_routes import TrialCallIn
from apps.api.authn.routes import InviteAcceptWithPasswordIn
from apps.api.authn.self_serve_routes import SignupCompleteIn
from apps.api.campaigns.routes import ContactIn
from apps.api.compliance.dnc_routes import CheckIn
from apps.api.compliance.subject_phone import SubjectPhone
from apps.api.core.schemas import TYPED_PHONE_MAX
from apps.api.crm.one_call import OneCallIn
from apps.api.ingest.service import normalize_phone
from apps.api.public_api.schemas import PublicPlaceCallIn
from apps.api.tenancy.models import BUSINESS_NAME_MAX, BUSINESS_NAME_MIN, PERSON_NAME_MAX
from apps.api.tenancy.signup import clean_business_name
from apps.api.tenancy.signup_routes import SignupIn
from pydantic import BaseModel, TypeAdapter


def _bound(model: type[BaseModel], field: str, name: str) -> Any:
    schema = model.model_json_schema()["properties"][field]
    for part in (schema, *schema.get("anyOf", [])):
        if name in part:
            return part[name]
    return None


@pytest.mark.parametrize(
    ("model", "field"), [(SignupIn, "business_name"), (CreateOrgIn, "name"), (EditTenantIn, "name")]
)
def test_a_business_name_is_as_long_wherever_it_is_given(
    model: type[BaseModel], field: str
) -> None:
    assert _bound(model, field, "minLength") == BUSINESS_NAME_MIN
    assert _bound(model, field, "maxLength") == BUSINESS_NAME_MAX
    assert clean_business_name("a" * BUSINESS_NAME_MAX)


@pytest.mark.parametrize(
    "model", [OwnerIn, InviteIn, OperatorCreateIn, InviteAcceptWithPasswordIn, SignupCompleteIn]
)
def test_a_person_s_name_is_as_long_wherever_it_is_given(model: type[BaseModel]) -> None:
    assert _bound(model, "name", "maxLength") == PERSON_NAME_MAX


@pytest.mark.parametrize(
    ("model", "field"),
    [
        (ContactIn, "phone"),
        (CheckIn, "phone"),
        (TrialCallIn, "number"),
        (OneCallIn, "phone"),
        (PublicPlaceCallIn, "phone"),
        (TestActionIn, "test_phone"),
    ],
)
def test_a_typed_phone_number_is_as_long_wherever_it_is_given(
    model: type[BaseModel], field: str
) -> None:
    assert _bound(model, field, "maxLength") == TYPED_PHONE_MAX
    assert TypeAdapter(SubjectPhone).json_schema()["maxLength"] == TYPED_PHONE_MAX


def test_a_number_copied_with_its_spaces_fits() -> None:
    """The shapes `normalize_phone` reads are the ones the limit has to let through."""
    pasted = "+91 (0) 90000 - 00001"
    assert normalize_phone(pasted) == "+919000000001"
    assert len(pasted) > 20
    assert CheckIn(phone=pasted).phone == pasted
