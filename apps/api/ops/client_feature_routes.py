"""`GET /v1/ops/client-features`: the console's Client features page (`ops/client_features`).

A read of words, setting keys and counts of clients, on `platform:config` as the settings it names.
What stands on the page is switched through `PUT /v1/ops/config/{key}`.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends

from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.ops import client_features as cf

router = APIRouter(prefix="/v1/ops/client-features", tags=["ops"])


class StartingOptionOut(Strict):
    value: bool | int | str
    label: str


class StartingOnlyWithOut(Strict):
    key: str
    values: list[bool | int | str]


class StartingValueOut(Strict):
    #: The setting, whose value, version token and write are `/v1/ops/config`'s.
    key: str
    label: str
    options: list[StartingOptionOut]
    #: Shown only while that setting holds one of these; null: always.
    only_with: StartingOnlyWithOut | None
    #: Stands beside the one before it where there is room.
    beside: bool


class ClientFeatureOut(Strict):
    id: str
    label: str
    line: str
    #: The setting that is this feature's switch.
    master: str
    starting: list[StartingValueOut]
    #: Clients it did its work for within `days`; null when they could not be counted now.
    used_by: int | None
    #: What must be done before it can be switched on; null when nothing.
    waits_for: str | None


class ClientFeatureGroupOut(Strict):
    id: str
    label: str
    features: list[ClientFeatureOut]


class ClientFeaturesOut(Strict):
    days: int
    groups: list[ClientFeatureGroupOut]


def _starting(start: cf.Start) -> StartingValueOut:
    return StartingValueOut(
        key=start.key,
        label=start.label,
        options=[
            StartingOptionOut(value=value, label=label) for value, label in cf.options_of(start)
        ],
        only_with=None
        if start.only_with is None
        else StartingOnlyWithOut(key=start.only_with[0], values=list(start.only_with[1])),
        beside=start.beside,
    )


@router.get(
    "",
    response_model=ClientFeaturesOut,
    openapi_extra=permission_meta("platform:config"),
    summary="What clients can use: each feature's switch, starting values and how many use it",
)
async def read_client_features(
    _: Annotated[Principal, Depends(requires("platform:config", realm="admin"))],
) -> ClientFeaturesOut:
    counts = await cf.used_by(datetime.now(UTC))
    return ClientFeaturesOut(
        days=cf.USED_WITHIN_DAYS,
        groups=[
            ClientFeatureGroupOut(
                id=group.id,
                label=group.label,
                features=[
                    ClientFeatureOut(
                        id=feature.id,
                        label=feature.label,
                        line=feature.line,
                        master=feature.master,
                        starting=[_starting(start) for start in feature.starts],
                        used_by=None if counts is None else counts[feature.id],
                        waits_for=cf.waits_for(feature),
                    )
                    for feature in group.features
                ],
            )
            for group in cf.groups()
        ],
    )


__all__ = ["router"]
