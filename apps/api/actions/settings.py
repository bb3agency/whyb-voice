"""An action as named settings, so two of them can be compared and one laid over another.

`setups` compares an agent's action with the business's set-up; `jobs` lays what a campaign or
line changed over its agent's action. Both must name a setting the same way.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from uuid import UUID

from apps.api.actions import service
from apps.api.actions.service import Configured


def settings_of(one: Configured) -> dict[str, Any]:
    """Its config one by one, read through the kind's model so a setting an older release never
    wrote equals that setting's default."""
    return {
        "provider": one.provider,
        "description": one.description,
        "trigger": one.trigger,
        "pre_call_message": one.pre_call_message or None,
        "credential_id": None if one.credential_id is None else str(one.credential_id),
        "params": service.normal_params(one.params),
        **{f"config.{k}": v for k, v in service.normal_config(one.kind, one.config).items()},
    }


def differences(mine: Mapping[str, Any], shared: Mapping[str, Any]) -> list[str]:
    return sorted(k for k in {*mine, *shared} if mine.get(k) != shared.get(k))


def arguments(settings: Mapping[str, Any], *, kind: str, name: str) -> dict[str, Any]:
    """`settings_of` back into the arguments `service` writes an action from."""
    credential = settings["credential_id"]
    return {
        "kind": kind,
        "name": name,
        **{k: settings[k] for k in ("provider", "description", "trigger", "pre_call_message")},
        "credential_id": None if credential is None else UUID(credential),
        "params": settings["params"],
        "config": {
            k.removeprefix("config."): v for k, v in settings.items() if k.startswith("config.")
        },
    }


__all__ = ["arguments", "differences", "settings_of"]
