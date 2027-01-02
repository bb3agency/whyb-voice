"""The script checks on a campaign's or an inbound line's saved script, where the owner meets
them: Save and Keep warn, Put it live and Start refuse (script rebuild DESIGN §3.4).

`script_checks.run` decides what is wrong; this module only reads the holder's script and the
context every path checks it against (`script_heal.holder_lint_context`) and applies the
severity. A Save or a Keep is never refused on a check: the owner's own words are kept, the
findings are what the holder's checks endpoint shows, and Pip repairs what it can
(`script_heal.queue_after_save`). Putting the script on calls is refused while a `block`
check finds something, with the lines named, because those faults are wrong on every call
that hears them.

A draft's test call is not refused: it is how an owner hears what it does, and it reaches only
them. A line or campaign already on calls goes on saying the last script that went live while a
newer one is refused (`agents/script_on_calls`), so its test call would play an owner the script
they had just replaced: it is held, and says what to fix (`older_script_reason`, D-1372).
"""

from __future__ import annotations

import dataclasses
from typing import TYPE_CHECKING, Final, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript
from whyb_shared.opening_notices import OpeningNotices

from apps.api.agents import script_checks
from apps.api.agents.heard_opening import HeardOpeningOut, heard_openings
from apps.api.agents.prompt_size import SCRIPT_TARGET_CHARS, PromptSize
from apps.api.agents.script_heal import HolderKind, holder_lint_context, table_of
from apps.api.agents.script_lint import LintContext, plain
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger

if TYPE_CHECKING:
    from apps.api.agents.script_builder import JobMeasured

log = get_logger(__name__)

#: The refusal's code, and the launch checklist's rule name for the same refusal.
SCRIPT_NEEDS_FIX: Final = "script_needs_fix"
#: Lines named in a refusal; the checks endpoint lists every one.
_NAMED_IN_REFUSAL: Final = 3


class ScriptCheckOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The registered check (`script_checks.CHECKS`).
    check: str
    #: The line's path in the script JSON, steps by their place in the list
    #: (`stages.2.examples.te-IN.turns.0`, `stages.0.procedure.1.action`).
    path: str
    #: The `id` of the step `path` is in, for an editor that keys steps by id; null for a
    #: place outside the steps (an opening, the whole script).
    stage_id: str | None
    #: Where it is and what to change, in the owner's words ("Step 3: ...").
    message: str
    #: What to change in the line, without the place ("opens with the reaction ...").
    detail: str
    #: The line it is about, as the owner saved it; "" for a place that is not one line.
    #: Named `line`, not `text`: `text` is the transcript field hard rule 5 guards.
    line: str
    #: `block` stops Put it live and Start; `warn` never stops anything.
    severity: Literal["block", "warn"]


class ScriptSizeOut(BaseModel):
    """How long the saved script is against its target, in characters, as a publish would
    send it (`script_builder.job_size`). The target never refuses anything."""

    model_config = ConfigDict(extra="forbid")

    #: The script as the engine receives it (`PromptSize.script_chars`).
    script_chars: int
    #: `prompt_size.SCRIPT_TARGET_CHARS`.
    target_chars: int
    over_target: bool


class ScriptChecksOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    findings: list[ScriptCheckOut]
    #: Whether Put it live (and Start) would refuse this script now.
    blocks_live: bool
    #: Null while there is no script, or when it cannot be measured now.
    size: ScriptSizeOut | None = None
    #: The openings a notice switched on makes other words than were typed, as a caller hears them
    #: (`heard_opening`). Empty too when the script cannot be composed now.
    heard: list[HeardOpeningOut] = []


async def _holder(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> tuple[UUID, UUID, CallScript | None]:
    """The holder's tenant, agent and saved script."""
    row = (
        await session.execute(
            text(f"SELECT tenant_id, agent_id, script FROM {table_of(kind)} WHERE id = :h"),
            {"h": holder_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign" if kind == "campaign" else "Inbound line")
    script = CallScript.model_validate(row[2]) if row[2] else None
    return UUID(str(row[0])), UUID(str(row[1])), script


async def lint_context_of(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> LintContext:
    """What the checks read beside the holder's script."""
    _tenant_id, agent_id, _script = await _holder(session, kind, holder_id)
    return await holder_lint_context(session, kind, holder_id, agent_id)


async def holder_findings(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> list[script_checks.Finding]:
    """Every check's findings on the holder's saved script, [] while it has none, and what
    stops the second opening a campaign is testing."""
    _tenant_id, agent_id, script = await _holder(session, kind, holder_id)
    found: list[script_checks.Finding] = []
    if script is not None:
        lint = await holder_lint_context(session, kind, holder_id, agent_id)
        found = script_checks.run(script, lint)
    if kind == "campaign":
        second = (
            await session.execute(
                text("SELECT opening_b FROM campaigns WHERE id = :h"), {"h": holder_id}
            )
        ).scalar_one_or_none()
        found += await second_opening_blocks(session, holder_id, str(second or ""))
    return found


def _stage_id(script: CallScript | None, path: str) -> str | None:
    parts = path.split(".")
    if script is None or parts[0] != "stages" or len(parts) < 2 or not parts[1].isdigit():
        return None
    index = int(parts[1])
    return script.stages[index].id if index < len(script.stages) else None


def size_out(size: PromptSize | None) -> ScriptSizeOut | None:
    if size is None:
        return None
    return ScriptSizeOut(
        script_chars=size.script_chars,
        target_chars=SCRIPT_TARGET_CHARS,
        over_target=size.over_target,
    )


def checks_out(
    findings: list[script_checks.Finding],
    script: CallScript | None = None,
    size: PromptSize | None = None,
    heard: list[HeardOpeningOut] | None = None,
) -> ScriptChecksOut:
    return ScriptChecksOut(
        findings=[
            ScriptCheckOut(
                check=f.check,
                path=f.path,
                stage_id=_stage_id(script, f.path),
                message=plain(f.text),
                detail=f.problem,
                line=f.line,
                severity=f.severity,
            )
            for f in findings
        ],
        blocks_live=bool(script_checks.blocking(findings)),
        size=size_out(size),
        heard=heard or [],
    )


async def _measured(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, tenant_id: UUID, script: CallScript
) -> JobMeasured | None:
    """The saved script measured as Put it live or Start would send it. A config the publish
    path refuses for another reason leaves the size unknown: the findings are still worth
    showing, and that refusal is Put it live's to state, in its own words."""
    from apps.api.agents.script_builder import job_measured

    try:
        return await job_measured(
            session, kind=kind, tenant_id=tenant_id, job_id=holder_id, script=script
        )
    except ProblemError as exc:
        log.info("script_size_unmeasured", extra={"holder_id": str(holder_id), "code": exc.code})
        return None


async def holder_checks(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> ScriptChecksOut:
    """The checks endpoint's answer: every finding on the holder's saved script, and its
    size against the target."""
    tenant_id, agent_id, script = await _holder(session, kind, holder_id)
    if script is None:
        return checks_out([])
    lint = await holder_lint_context(session, kind, holder_id, agent_id)
    sent = await _measured(session, kind, holder_id, tenant_id, script)
    return checks_out(
        script_checks.run(script, lint),
        script,
        sent.size if sent is not None else None,
        heard_openings(sent.config, script) if sent is not None else None,
    )


def refusal_reason(blocking: list[script_checks.Finding]) -> str:
    """The lines that stop the script going on calls, in the owner's words."""
    named = "; ".join(plain(f.text) for f in blocking[:_NAMED_IN_REFUSAL])
    more = len(blocking) - _NAMED_IN_REFUSAL
    return f"{named}{f' (and {more} more)' if more > 0 else ''}"


async def blocking_findings(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> list[script_checks.Finding]:
    return script_checks.blocking(await holder_findings(session, kind, holder_id))


async def older_script_reason(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> str | None:
    """Why a test call would not say the holder's newest script, with the lines to fix; None when
    it would."""
    from apps.api.agents.script_on_calls import kept_on_calls

    if await kept_on_calls(session, kind, holder_id) is None:
        return None
    blocking = await blocking_findings(session, kind, holder_id)
    return f"Your newest script is not on calls yet. Fix this first: {refusal_reason(blocking)}"


async def second_opening_blocks(
    session: AsyncSession, campaign_id: UUID, line: str
) -> list[script_checks.Finding]:
    """What would go wrong on every call that opens with `line`, the second opening a
    campaign tests on half its people: the checks that stop its own opening going live, read
    on this one in its place. It is a column of its own, so no check of the script sees it."""
    if not line.strip():
        return []
    _tenant_id, agent_id, script = await _holder(session, "campaign", campaign_id)
    lint = await holder_lint_context(session, "campaign", campaign_id, agent_id)
    opening = (script or CallScript(schema_version=2)).model_copy(
        update={
            "raw_override": None,
            "opening_line": line.strip(),
            "opening_notices": OpeningNotices(),
        }
    )
    return [
        dataclasses.replace(f, path="second_opening_line")
        for f in script_checks.blocking(script_checks.run(opening, lint, ["opening_line"]))
    ]


async def refuse_if_blocked(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> None:
    """Refuse putting the holder's saved script on calls while a `block` check faults it."""
    blocking = await blocking_findings(session, kind, holder_id)
    if not blocking:
        return
    raise ProblemError.business_rule(
        SCRIPT_NEEDS_FIX,
        f"Some lines would go wrong on every call: {refusal_reason(blocking)}",
        remediation="Change those lines, then put it live again. Your saved script is kept.",
    )


__all__ = [
    "SCRIPT_NEEDS_FIX",
    "ScriptCheckOut",
    "ScriptChecksOut",
    "ScriptSizeOut",
    "blocking_findings",
    "checks_out",
    "holder_checks",
    "holder_findings",
    "older_script_reason",
    "refusal_reason",
    "refuse_if_blocked",
    "second_opening_blocks",
    "size_out",
]
