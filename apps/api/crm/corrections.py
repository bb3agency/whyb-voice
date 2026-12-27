"""A captured detail of a lead that a person corrected on the lead's page.

`leads.data` holds one value per detail and every later call is merged over it, so what a
person wrote needs a mark the merge can ask about. The mark is the lead's own timeline row
(`lead_events`): who, when and WHICH detail, never the value, because `lead_events` holds no
prose (its erasure exemption rests on that). A column beside `data` would say the same twice
and be one more place for both erasures to empty.

What stands over a correction:

* **A call: nothing.** A call's reading is a transcription and the person read it. What a
  later call said instead is shown beside the correction (`standing`), never written over it.
* **A form the lead filled in since: the form.** They typed it themselves, and unlike a
  call's reading it is kept nowhere else. The timeline says so (`replaced_by_a_form`).
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.extraction import ExtractionField, coerce_value

from apps.api.core.errors import ProblemError
from apps.api.crm.captured import humanised
from apps.api.crm.schemas import CapturedFieldOut, CorrectionOut
from apps.api.db.base import uuid7

#: The `kind`s of the timeline's `note` rows a correction writes; `crm.service._project_event`
#: reads them.
CORRECTED_KIND: Final = "detail_corrected"
REPLACED_KIND: Final = "detail_replaced"

#: Each detail's latest mark on one lead: the correction stands while that is what it is.
_LATEST_MARKS: Final = (
    "(SELECT DISTINCT ON (e.payload->>'key') e.payload->>'key' AS key, "
    "e.payload->>'kind' AS kind, e.actor, e.created_at FROM lead_events e "
    f"WHERE e.lead_id = {{lead}} AND e.type = 'note' "
    f"AND e.payload->>'kind' IN ('{CORRECTED_KIND}', '{REPLACED_KIND}') "
    "ORDER BY e.payload->>'key', e.created_at DESC, e.id DESC)"
)

#: For an upsert into `leads`: the details of the row already there that a person corrected,
#: with the values they gave them, to lay over whatever the merge made.
CORRECTED_VALUES_SQL: Final = (
    "(SELECT COALESCE(jsonb_object_agg(m.key, leads.data -> m.key), '{}'::jsonb) FROM "
    + _LATEST_MARKS.format(lead="leads.id")
    + f" m WHERE m.kind = '{CORRECTED_KIND}')"
)
CORRECTED_KEYS_SQL: Final = (
    "ARRAY(SELECT m.key FROM "
    + _LATEST_MARKS.format(lead="leads.id")
    + f" m WHERE m.kind = '{CORRECTED_KIND}')"
)

_REFUSALS: Final[Mapping[str, str]] = {
    "number": "Type a number, such as 4500000 or 45 lakh.",
    "bool": "Choose yes or no.",
    "enum": "Choose one of this detail's choices.",
    "date": "Pick a day.",
    "text": "A phone number cannot be kept under this detail. Put it under Other number.",
}


@dataclass(frozen=True, slots=True)
class _Mark:
    key: str
    by: str | None
    at: datetime


async def corrected_keys(session: AsyncSession, lead_id: UUID) -> set[str]:
    """The details of this lead whose value is a person's, not a call's."""
    return {mark.key for mark in await _marks(session, lead_id)}


async def _marks(session: AsyncSession, lead_id: UUID) -> list[_Mark]:
    rows = await session.execute(
        text(
            "SELECT m.key, u.name, m.created_at FROM "
            + _LATEST_MARKS.format(lead=":lid")
            # Through `memberships` (RLS'd), so a person no longer on this account is not named.
            + " m LEFT JOIN memberships ms ON CAST(ms.user_id AS text) = m.actor "
            "LEFT JOIN users u ON u.id = ms.user_id "
            f"WHERE m.kind = '{CORRECTED_KIND}'"
        ),
        {"lid": lead_id},
    )
    return [_Mark(key=r[0], by=r[1], at=r[2]) for r in rows]


async def standing(session: AsyncSession, lead_id: UUID) -> dict[str, CorrectionOut]:
    """Each corrected detail: what the person wrote, who and when, and what the newest call
    since said instead, if one did."""
    marks = await _marks(session, lead_id)
    if not marks:
        return {}
    data = (
        await session.scalar(
            text("SELECT data FROM leads WHERE id = :lid AND deleted_at IS NULL"), {"lid": lead_id}
        )
    ) or {}
    heard = {
        r[0]: (r[1], r[2])
        for r in await session.execute(
            text(
                "SELECT DISTINCT ON (k.key) k.key, ce.data -> k.key, c.id "
                "FROM unnest(CAST(:keys AS text[]), CAST(:ats AS timestamptz[])) AS k(key, at) "
                "JOIN calls c ON c.lead_id = :lid "
                "AND COALESCE(c.started_at, c.created_at) > k.at "
                "JOIN call_extractions ce ON ce.call_id = c.id AND ce.tenant_id = c.tenant_id "
                "WHERE COALESCE(ce.data ->> k.key, '') <> '' "
                "ORDER BY k.key, COALESCE(c.started_at, c.created_at) DESC, c.id DESC"
            ),
            {"lid": lead_id, "keys": [m.key for m in marks], "ats": [m.at for m in marks]},
        )
    }
    out: dict[str, CorrectionOut] = {}
    for mark in marks:
        value = data.get(mark.key)
        said, call_id = heard.get(mark.key, (None, None))
        differs = said is not None and said != value
        out[mark.key] = CorrectionOut(
            value=value,
            by=mark.by,
            at=mark.at,
            heard=said if differs else None,
            heard_call_id=call_id if differs else None,
        )
    return out


def with_corrections(
    fields: list[CapturedFieldOut], corrections: Mapping[str, CorrectionOut]
) -> list[CapturedFieldOut]:
    """`fields` with each corrected one saying so."""
    return [
        field.model_copy(update={"correction": corrections[field.key]})
        if field.key in corrections
        else field
        for field in fields
    ]


def typed_value(field: CapturedFieldOut, typed: str | None) -> Any:
    """What a person typed, as a value of the detail's type; None takes the detail away.
    Raises with what to type instead when it is not one."""
    given = (typed or "").replace("\x00", "").strip()
    if not given:
        return None
    # Not validated: a form's own key ("Budget Range") is not in the shape a schema's must be.
    spec = ExtractionField.model_construct(
        key=field.key,
        label=field.label,
        type=field.type,
        enum_values=list(field.choices),
        reason=field._reason,
    )
    value, refused = coerce_value(spec, given)
    if value is None and refused is None and field.type == "text":
        # A model's "none" means the caller did not say; a person who types it means it.
        return given
    if value is None:
        raise ProblemError.business_rule(
            "detail_not_usable",
            "That does not fit this detail.",
            remediation=_REFUSALS[field.type],
        )
    return value


async def correct(
    session: AsyncSession,
    lead_id: UUID,
    field: CapturedFieldOut,
    *,
    typed: str | None,
    expected: Any,
    actor: str,
) -> bool:
    """Set one detail to what a person typed. True when it changed.

    `expected` is the value the person saw: a colleague's correction, a form or a call that
    changed it meanwhile answers 409 rather than being written over unseen.
    """
    value = typed_value(field, typed)
    row = (
        await session.execute(
            text("SELECT data FROM leads WHERE id = :lid AND deleted_at IS NULL FOR UPDATE"),
            {"lid": lead_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Lead")
    held = (row[0] or {}).get(field.key)
    if held != expected:
        raise ProblemError.conflict(
            "detail_changed",
            "This detail changed while you were typing.",
            remediation="Look at the new value, then correct it again if it is still wrong.",
        )
    if held == value:
        return False
    await session.execute(
        text(
            "UPDATE leads SET data = COALESCE(data, '{}'::jsonb) || CAST(:detail AS jsonb), "
            "data_said = NULLIF(data_said - CAST(:key AS text), '{}'::jsonb), updated_at = now() "
            "WHERE id = :lid"
        ),
        {
            "lid": lead_id,
            "key": field.key,
            "detail": json.dumps({field.key: value}, ensure_ascii=False),
        },
    )
    await _mark(
        session, lead_id, kind=CORRECTED_KIND, key=field.key, label=field.label, actor=actor
    )
    return True


async def replaced_by_a_form(
    session: AsyncSession, lead_id: UUID, *, held: Mapping[str, Any], form: Mapping[str, Any]
) -> None:
    """Say on the timeline which corrected details (`held`, as they stood) a form the lead
    filled in since has replaced."""
    for key, value in held.items():
        if key in form and form[key] != value:
            label = humanised(key)
            await _mark(session, lead_id, kind=REPLACED_KIND, key=key, label=label, actor="system")


async def _mark(
    session: AsyncSession, lead_id: UUID, *, kind: str, key: str, label: str, actor: str
) -> None:
    # The label is the business's own name for the detail, as the screen shows it; the caller's
    # answer never goes here.
    await session.execute(
        text(
            "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, created_at, "
            "updated_at) SELECT :id, tenant_id, id, 'note', CAST(:payload AS jsonb), :actor, "
            "now(), now() FROM leads WHERE id = :lid"
        ),
        {
            "id": uuid7(),
            "lid": lead_id,
            "payload": json.dumps({"kind": kind, "key": key, "label": label}, ensure_ascii=False),
            "actor": actor,
        },
    )


async def corrected_before_a_form(
    session: AsyncSession, *, agent_id: UUID, phone_e164: str
) -> dict[str, Any]:
    """The corrected details of the lead a form is about to be merged into, as they stand.
    Locks the lead, so a correction saved meanwhile is either seen here or lands after it."""
    row = (
        await session.execute(
            text(
                "SELECT id, data FROM leads WHERE agent_id = :aid AND phone_e164 = :phone "
                "FOR UPDATE"
            ),
            {"aid": agent_id, "phone": phone_e164},
        )
    ).first()
    if row is None:
        return {}
    keys = await corrected_keys(session, row[0])
    return {key: (row[1] or {}).get(key) for key in keys}


__all__ = [
    "CORRECTED_KEYS_SQL",
    "CORRECTED_KIND",
    "CORRECTED_VALUES_SQL",
    "REPLACED_KIND",
    "correct",
    "corrected_before_a_form",
    "corrected_keys",
    "replaced_by_a_form",
    "standing",
    "typed_value",
    "with_corrections",
]
