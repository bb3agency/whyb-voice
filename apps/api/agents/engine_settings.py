"""A live hosted agent's call settings, compared with what a publish would send and repaired.

The drift sweep (`workers/engine_reconciliation.py`) reads the script back through
`agents/publishing.engine_drift_for`, which reports and never repairs: a script edited in the
vendor's console may be somebody's emergency fix. The settings here are different. Each is a
value OUR row decides and nobody edits for a good reason: the voice and model chosen, the call
cap, the language and the client's own call settings. So they are put back, and the sweep alarms
naming which ones moved.

The config compared against is the one a publish RIGHT NOW would send, built by the same
`service._to_config` and `handoff.spec_for` the publish uses, for `engine_drift_for`'s reason:
a second rendering would drift on the field nobody looks at. An experiment arm is compared
with its own config (`service._variant_config`): it differs from its agent in its script.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import AgentConfig, EngineAgentRef

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine

if TYPE_CHECKING:
    from apps.api.agents.service import AgentRow

log = get_logger(__name__)

#: Our name for each setting an adapter may report as drifted. The sweep and its alarm
#: carry these labels and never a vendor field name (hard rule 2).
AGENT_SETTING_LABELS: Final[frozenset[str]] = frozenset(
    {
        "voice",
        # How a Studio voice sounds: speed, volume, emotion, model, pronunciation dictionary.
        "voice_tuning",
        # How fast the agent talks on a Clear voice (D-884).
        "speaking_speed",
        "model",
        "language",
        "max_call_seconds",
        "machine_detection",
        # The line is released when the agent ends the call (D-749), unless the client
        # switched it off (D-751).
        "end_call_on_finish",
        # The opening waits for the person who picked up to speak (D-871), and how long it waits
        # through silence (D-901).
        "opening_waits_for_caller",
        "opening_wait",
        # The silence that ends the caller's turn (D-751), and the turn mode that makes it so.
        "turn_silence",
        # Whether a reply may start before the caller has finished (D-852).
        "early_answers",
        # How a caller interrupts.
        "interruptions",
        # How adventurous the wording is (D-911).
        "temperature",
        # The longest reply, in tokens: the agent's own or the console's (D-769).
        "reply_length",
        # The client's call settings (founder decisions F3, F9): the "are you still there?"
        # prompt, hanging up after silence, filler lines and the background office sound.
        "silence_prompt",
        "end_after_silence",
        "filler_lines",
        "filler_timing",
        "background_sound",
        # Asking an unanswered question again: the client's call setting (D-907), 5 s unless
        # changed (D-835).
        "reask_wait",
    }
)


@runtime_checkable
class ReconcilesAgentSettings(Protocol):
    """An adapter that can compare a live agent's call settings with a config and repair
    them (`PipecatEngine`)."""

    async def settings_drift(self, ref: EngineAgentRef, cfg: AgentConfig) -> list[str]:
        """The labels (`AGENT_SETTING_LABELS`) whose live value differs from `cfg`'s."""
        ...

    async def repair_settings(
        self, ref: EngineAgentRef, cfg: AgentConfig, drifted: Sequence[str]
    ) -> None:
        """Rewrite exactly the drifted settings from `cfg`, leaving the script alone."""
        ...


@dataclass(frozen=True, slots=True)
class SettingsCheck:
    #: Our labels (`agents/engine_settings.AGENT_SETTING_LABELS`) that differed.
    drifted: tuple[str, ...]
    #: Every drifted setting was written back.
    repaired: bool


async def _arm_config(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent: AgentRow,
    engine_agent_ref: str,
) -> AgentConfig | None:
    """The config a running arm's publish sends, as the script drift sweep builds it
    (`publishing.engine_drift_for`); None when no running arm names the ref any more."""
    from apps.api.agents.handoff import spec_for
    from apps.api.agents.publishing import _ARM_BY_ENGINE_REF_SQL
    from apps.api.agents.service import _variant_config

    arm = (
        await session.execute(
            text(_ARM_BY_ENGINE_REF_SQL), {"aid": agent["id"], "ref": engine_agent_ref}
        )
    ).first()
    if arm is None:
        return None
    handoff, _duty = await spec_for(session, dict(agent))
    return _variant_config(
        tenant_id,
        agent,
        UUID(str(arm[0])),
        str(arm[1]),
        str(arm[3]),
        str(arm[2]),
        engine=get_engine(),
        handoff=handoff,
    )


async def check_agent_settings(
    *, tenant_id: UUID, agent_id: UUID, engine_agent_ref: str
) -> SettingsCheck | None:
    """Compare one live vendor agent's settings with ours and repair any that moved.

    None when the engine has no such settings, the vendor agent is not one the agent holds
    (`reconciliation.route_holder`), or the agent or the vendor could not be read
    (not evidence of drift; the next tick asks again)."""
    from apps.api.agents.business_only import business_row
    from apps.api.agents.handoff import spec_for
    from apps.api.agents.reconciliation import route_holder
    from apps.api.agents.service import _load_agent, _to_config, campaign_config, line_config
    from apps.api.healer.protection import healer_holds_line

    engine = get_engine()
    settings = engine if isinstance(engine, ReconcilesAgentSettings) else None
    if settings is None:
        return None
    try:
        async with tenant_session(tenant_id) as session:
            if await healer_holds_line(session, agent_id=agent_id):
                # The healer changed the hand-over and the line state on purpose (D-701);
                # a repair here would undo its hold. Its restoring publish rewrites both.
                return None
            row = await _load_agent(session, tenant_id, agent_id)
            holder = await route_holder(
                session, agent_id=agent_id, engine_agent_ref=engine_agent_ref
            )
            if holder is None or holder.kind == "retiring":
                # Nothing of the agent's names this vendor agent (D-1019): an agent ref or a
                # holder's given back and awaiting deletion. Repaired from the agent's config
                # it would be made to speak as something it no longer is.
                log.info("engine_settings_check_not_held", extra={"agent_id": str(agent_id)})
                return None
            if holder.kind == "line" and holder.holder_id is not None:
                # A line's engine agent (D-997) holds the line's config, not the agent's: a
                # repair from the agent's would switch its switched-off actions back on.
                config = await line_config(
                    session, tenant_id=tenant_id, line_id=holder.holder_id, agent=row
                )
            elif holder.kind == "campaign" and holder.holder_id is not None:
                # A campaign's engine agent (D-1003) holds the campaign's settings over the
                # agent's defaults: a repair from the agent's would undo them.
                config = await campaign_config(
                    session, tenant_id=tenant_id, campaign_id=holder.holder_id, agent=row
                )
            elif holder.kind == "arm":
                # An arm holds its own script, so no steps and its own [BUSINESS] line
                # (`service._variant_config`); compared with the agent's, both read as drift
                # and the repair wrote the agent's steps onto the arm under test.
                arm = await _arm_config(
                    session, tenant_id=tenant_id, agent=row, engine_agent_ref=engine_agent_ref
                )
                if arm is None:
                    log.info("engine_settings_check_not_held", extra={"agent_id": str(agent_id)})
                    return None
                config = arm
            else:
                # The agent or its test copy, which holds "Just the business" when it was
                # last published as that.
                held = (
                    await business_row(session, tenant_id=tenant_id, agent=row)
                    if holder.business_only
                    else row
                )
                handoff, _duty = await spec_for(session, dict(row))
                config = _to_config(tenant_id, held, engine=engine, handoff=handoff)
        drifted = await settings.settings_drift(engine_agent_ref, config)
    except ProblemError as exc:
        log.info(
            "engine_settings_check_skipped",
            extra={"agent_id": str(agent_id), "reason": exc.code},
        )
        return None
    if not drifted:
        return SettingsCheck(drifted=(), repaired=False)
    try:
        await settings.repair_settings(engine_agent_ref, config, drifted)
    except ProblemError as exc:
        log.warning(
            "engine_settings_repair_failed",
            extra={"agent_id": str(agent_id), "reason": exc.code},
        )
        return SettingsCheck(drifted=tuple(drifted), repaired=False)
    return SettingsCheck(drifted=tuple(drifted), repaired=True)


__all__ = [
    "AGENT_SETTING_LABELS",
    "ReconcilesAgentSettings",
    "SettingsCheck",
    "check_agent_settings",
]
