"""Who fills a WhatsApp message's details, and how they follow when the owner changes it (D-1162).

A DETAIL HAS A PLACE FOR LIFE. `whatsapp_templates.variables` lists every detail the message has
had, in order, and its body names each one in use by that place, so a removed detail leaves a gap
(`{{1}} ... {{3}}`). Everything that fills the message keeps its values by place: an agent's
action, a Follow-up (whose running copies are frozen with their values), a payment link, the
messages to callers, a team alert. Meta numbers blanks 1, 2, 3 without gaps, so the numbering is
closed up only where words or values leave for Meta (`for_meta`, `fit`). A value therefore never
moves to another detail, whatever the owner removes.

An agent's WhatsApp action is the one that can ask the caller for a detail, so it follows each
change: it stops collecting a removed detail and collects an added one (`follow`). The others hold
fixed values, so a message they use takes no NEW detail: nothing could fill it.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.whatsapp import graph

_BLANK_RE: Final = re.compile(r"\{\{\s*(\d+)\s*\}\}")


def in_use(body: str) -> list[int]:
    """The places of the details standing in the words, lowest first."""
    return sorted({int(n) for n in _BLANK_RE.findall(body)})


def closed_up(body: str) -> str:
    """The words with their blanks numbered 1, 2, 3, as Meta takes them."""
    number = {place: i for i, place in enumerate(in_use(body), start=1)}
    return _BLANK_RE.sub(lambda m: "{{" + str(number[int(m[1])]) + "}}", body)


def opened_out(body: str, places: Sequence[int]) -> str:
    """Meta's words with each blank back at its own place."""
    return _BLANK_RE.sub(
        lambda m: "{{" + str(places[int(m[1]) - 1]) + "}}" if int(m[1]) <= len(places) else m[0],
        body,
    )


def for_meta(parts: graph.MessageParts) -> graph.MessageParts:
    """`parts` with an example for every place, as Meta takes them: closed up, the examples of
    the details in use alone."""
    return replace(
        parts,
        body=closed_up(parts.body),
        examples=tuple(parts.examples[place - 1] for place in in_use(parts.body)),
    )


def fit(body: str, places: int, values: Sequence[str]) -> list[str] | None:
    """The values Meta's blanks take, in order, from one value per place or one per detail in
    use; None when there are neither, which no sender should guess at."""
    used = in_use(body)
    if len(values) == places and (not used or used[-1] <= places):
        return [values[place - 1] for place in used]
    return list(values) if len(values) == len(used) else None


async def values_for(
    session: AsyncSession,
    *,
    credential_id: UUID | None,
    name: str,
    language: str | None,
    values: Sequence[str],
) -> list[str] | None:
    """`fit` for a message named by its sender. Unchanged for a key the owner pasted, whose
    account's messages we do not hold."""
    row = (
        await session.execute(
            text(
                "SELECT t.body, jsonb_array_length(t.variables) FROM whatsapp_templates t "
                "JOIN whatsapp_accounts a ON a.id = t.account_id "
                "WHERE a.credential_id = :c AND a.status <> 'disconnected' "
                "AND t.name = :n AND t.language = :l"
            ),
            {"c": credential_id, "n": name, "l": language or "en"},
        )
    ).first()
    return list(values) if row is None else fit(str(row[0]), int(row[1]), values)


@dataclass(frozen=True, slots=True)
class Message:
    """One message as its users name it."""

    template_id: UUID
    credential_id: UUID | None
    name: str
    language: str


_NAMED: Final = (
    "credential_id = :c AND config ->> 'template' = :n "
    "AND coalesce(config ->> 'language', 'en') = :l"
)


async def holds_fixed_values(session: AsyncSession, message: Message) -> bool:
    """Whether a Follow-up, a payment link or a team alert sends this message. Each holds one
    value per detail it knew, so none can fill a detail added now."""
    found = await session.execute(
        text(
            "SELECT EXISTS (SELECT 1 FROM follow_ups f WHERE f.draft::text LIKE :tid "
            "OR EXISTS (SELECT 1 FROM follow_up_versions v WHERE v.follow_up_id = f.id "
            "AND v.steps::text LIKE :tid)) "
            "OR EXISTS (SELECT 1 FROM action_tools WHERE kind = 'payment_link' "
            "AND config -> 'message' ->> 'credential_id' = CAST(:c AS text) "
            "AND config -> 'message' ->> 'template' = :n "
            "AND coalesce(config -> 'message' ->> 'language', 'en') = :l) "
            "OR EXISTS (SELECT 1 FROM job_actions "
            "WHERE settings -> 'config.message' ->> 'credential_id' = CAST(:c AS text) "
            "AND settings -> 'config.message' ->> 'template' = :n "
            "AND coalesce(settings -> 'config.message' ->> 'language', 'en') = :l) "
            "OR EXISTS (SELECT 1 FROM team_alert_contacts WHERE removed_at IS NULL "
            "AND whatsapp_credential_id = :c AND whatsapp_template = :n "
            "AND coalesce(whatsapp_language, 'en') = :l)"
        ),
        {
            "tid": f"%{message.template_id}%",
            "c": message.credential_id,
            "n": message.name,
            "l": message.language,
        },
    )
    return bool(found.scalar_one())


def _param(label: str, example: str, taken: set[str], place: int) -> dict[str, Any]:
    """What an agent collects to fill a detail it did not know, as the Actions screen makes it
    (`WhatsAppMessage.paramsFor`): a fact of the business is always the same, any other is asked
    of the caller or taken from the call."""
    slug = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:40].rstrip("_")
    name = slug if re.match(r"[a-z]", slug) else f"detail_{place}"
    if name in taken:
        name = f"{name}_{place}"
    fixed = label.startswith("Your ") and bool(example)
    return {
        "name": name,
        "source": "static" if fixed else "ai",
        "value": example if fixed else None,
        "lead_var": None,
        "type": "string",
        "description": f"{label}, for example {example}." if example else f"{label}.",
        "required": True,
    }


def _followed(
    config: dict[str, Any],
    params: list[dict[str, Any]],
    *,
    before: Sequence[int],
    after: Sequence[int],
    details: Sequence[dict[str, str]],
) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    """An action's settings for the message as it now is, or None when they need no change."""
    names = [str(n) for n in config.get("body_params") or []]
    if len(names) != len(before):
        # Set up by hand in a way we did not make; `fit` still guards what it sends.
        return None
    held = dict(zip(before, names, strict=True))
    if list(before) == list(after):
        return None
    kept = {held[place] for place in after if place in held}
    others = {config.get("recipient_param"), config.get("header_param")}
    gone = set(names) - kept - others
    out = [p for p in params if p.get("name") not in gone]
    taken = {str(p.get("name")) for p in out}
    ordered: list[str] = []
    for place in after:
        if place not in held:
            detail = details[place - 1]
            made = _param(str(detail["label"]), str(detail["example"]), taken, place)
            out.append(made)
            taken.add(made["name"])
            held[place] = made["name"]
        ordered.append(held[place])
    return {**config, "body_params": ordered}, out


async def follow(
    session: AsyncSession,
    message: Message,
    *,
    before: Sequence[int],
    after: Sequence[int],
    details: Sequence[dict[str, str]],
) -> list[UUID]:
    """Bring every WhatsApp action that sends this message, and the business's own set-up of
    each, to its new details. Returns the agents whose live actions must be synced."""
    # Local: `actions.service` reaches this package.
    from apps.api.actions import jobs

    agents: list[UUID] = []
    # Read before the agents' own rows move, because a job's version is laid over them.
    versions = await jobs.own_versions(session, kind="whatsapp")
    for table, owner in (("action_setups", "NULL"), ("action_tools", "agent_id")):
        rows = (
            await session.execute(
                text(
                    f"SELECT id, {owner} AS agent_id, config, params FROM {table} "
                    f"WHERE kind = 'whatsapp' AND {_NAMED} ORDER BY id FOR UPDATE"
                ),
                {"c": message.credential_id, "n": message.name, "l": message.language},
            )
        ).all()
        for row in rows:
            changed = _followed(
                dict(row.config or {}),
                list(row.params or []),
                before=before,
                after=after,
                details=details,
            )
            if changed is None:
                continue
            config, params = changed
            await session.execute(
                text(
                    f"UPDATE {table} SET config = CAST(:config AS jsonb), "
                    "params = CAST(:params AS jsonb), updated_at = now() WHERE id = :id"
                ),
                {"id": row.id, "config": graph.dumps(config), "params": graph.dumps(params)},
            )
            if row.agent_id is not None:
                agents.append(UUID(str(row.agent_id)))
    for job, one in versions:
        tool = one.tool
        moved = None
        if (tool.credential_id, tool.config.get("template"), tool.config.get("language")) == (
            message.credential_id,
            message.name,
            message.language,
        ):
            moved = _followed(tool.config, tool.params, before=before, after=after, details=details)
        # One that sends another message keeps it whole, though its agent's details moved.
        config, params = moved or (tool.config, tool.params)
        if moved is not None or tool.agent_id in agents:
            await jobs.keep_as(session, job=job, was=one, config=config, params=params)
            agents.append(tool.agent_id)
    return list(dict.fromkeys(agents))


__all__ = [
    "Message",
    "closed_up",
    "fit",
    "follow",
    "for_meta",
    "holds_fixed_values",
    "in_use",
    "opened_out",
    "values_for",
]
