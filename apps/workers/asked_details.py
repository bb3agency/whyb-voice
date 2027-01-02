"""The reading of which step asks each detail a job's calls note (`agents/asked_details`).

Queued by every save of a campaign's or a line's script. Code settles what it can: a detail a step
names as its own, or whose words its instruction holds (`script_lint.unasked_details`). One small
request reads the rest against the steps, in any language the steps or the details are written in,
and the answer is kept with what it was read from. Nothing is asked where nothing is open, where
the same steps were read before, or where Pip may not read this account.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Final, cast
from uuid import UUID

from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_script import CallScript

from apps.api.agents.asked_details import (
    ASKED_KEY,
    AskedRead,
    HolderKind,
    keep_reading,
    steps_digest,
)
from apps.api.agents.script_lint import LintContext, unasked_details
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError, ask_json
from apps.workers.script_context import holder_context

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

log = get_logger(__name__)

TIMEOUT_S: Final = 30.0
INSTRUCTION: Final = (
    f"You read the steps of a phone call script of an AI voice agent for {BUSINESS_FRAME}, and "
    "the details its owner wants noted. Return JSON: found, one per detail, with detail, its "
    "number, and step, the number of the step whose question finds it out, or 0 when none does. "
    "Judge by meaning in whatever language they are written: asking when they plan to buy finds "
    "out the timeline. A step that only mentions the thing, and asks nothing of it, does not "
    "find it out. Return ONLY JSON."
)
_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_asked_details",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "found": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "detail": {"type": "integer"},
                            "step": {"type": "integer"},
                        },
                        "required": ["detail", "step"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["found"],
            "additionalProperties": False,
        },
    },
}


def request_text(script: CallScript, details: list[str]) -> str:
    steps = [
        f"{n}. {s.name}: {' '.join(s.instruction.split())} "
        + " / ".join(turn for said in s.examples.values() for turn in said.turns)
        for n, s in enumerate(script.stages, 1)
    ]
    listed = [f"{n}. {d}" for n, d in enumerate(details, 1)]
    return "\n".join(["The steps:", *steps, "The details:", *listed])


def parsed(raw: dict[str, Any], script: CallScript, details: list[str]) -> dict[str, bool]:
    """Whether a step asks each detail; refused unless every one is answered for."""
    found: dict[str, bool] = {}
    rows = raw.get("found")
    for row in rows if isinstance(rows, list) else []:
        detail, step = (row.get("detail"), row.get("step")) if isinstance(row, dict) else (0, 0)
        if not isinstance(detail, int) or not isinstance(step, int):
            continue
        if 1 <= detail <= len(details) and 0 <= step <= len(script.stages):
            found[details[detail - 1]] = step > 0
    if set(found) != set(details):
        raise UnusableAnswerError("found: give every detail its number once")
    return found


async def read_steps(
    script: CallScript,
    lint: LintContext,
    held: AskedRead,
    *,
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
) -> tuple[AskedRead, JsonAnswer[dict[str, bool]] | ProblemError | None]:
    """`held` with what no step's own words show read by its meaning, and what that cost; None
    where nothing was open. A refused reading leaves `held`."""
    wanted = tuple(c for c in lint.collect if c not in lint.judged)
    details = held.unread(script, unasked_details(script, wanted, lint.call_back))
    if not details:
        return held, None
    try:
        answer = await ask_json(
            request_text(script, details),
            INSTRUCTION,
            parse=lambda raw: parsed(raw, script, details),
            json_format=_FORMAT,
            tenant_leg=tenant_leg,
            quota_exhausted=quota_exhausted,
            max_tokens=400,
            task="asked_details",
            timeout_s=timeout_s,
        )
    except ProblemError as refused:
        log.info("asked_details_unread", extra={"reason": refused.code})
        return held, refused
    now = held.asked if held.of == steps_digest(script) else ()
    return AskedRead(steps_digest(script), (*now, *answer.value.items())), answer


async def read_asked_details(_ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, holder_id = UUID(str(payload["tenant_id"])), UUID(str(payload["holder_id"]))
    kind = cast(HolderKind, payload["kind"])
    from apps.workers.script_writer import meter

    async with tenant_session(tenant_id) as session:
        if not await account_content_may_reach_models(session, tenant_id=tenant_id):
            return "not_allowed"
    try:
        context = await holder_context(tenant_id, kind, holder_id, asked=False)
    except ProblemError:
        return "gone"
    script = context.saved
    if script is None or script.raw_override is not None or context.quota_exhausted:
        return "nothing_to_read"
    reading, answer = await read_steps(
        script,
        context.lint(),
        context.asked_read,
        tenant_leg=context.tenant_leg,
        quota_exhausted=False,
        timeout_s=TIMEOUT_S,
    )
    if answer is None:
        return "nothing_to_read"
    async with tenant_session(tenant_id) as session:
        await meter(session, tenant_id, [answer])
        if isinstance(answer, ProblemError):
            return "unread"
        kept = {"of": reading.of, "asked": dict(reading.asked)}
        await keep_reading(session, kind, holder_id, ASKED_KEY, kept)
    return "read"


__all__ = ["INSTRUCTION", "parsed", "read_asked_details", "read_steps", "request_text"]
