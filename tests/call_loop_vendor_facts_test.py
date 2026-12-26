"""What the call loop and the api both state about a vendor is one value.

The loop is deployed apart and imports nothing of `apps/api`, so an address, an API version or a
voice's range the api also holds is written in both. The loop's are read out of its source here:
its dependencies are not installed beside the api's.
"""

from __future__ import annotations

import ast
import tomllib
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest
from apps.api.agents import models as voice_dials
from apps.api.engine import cartesia_voices, gnani_voices, koyal_voices, sarvam_voices
from apps.api.ops import secret_probes
from whyb_shared.config import Settings

LOOP = Path(__file__).resolve().parents[1] / "apps" / "voice-worker"


def _values(path: Path) -> dict[str, Any]:
    """Every literal a module or its settings class names."""
    found: dict[str, Any] = {}
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value:
            try:
                found[node.target.id] = ast.literal_eval(node.value)
            except ValueError:
                continue
    return found


SETTINGS = _values(LOOP / "voice_worker" / "settings.py")
PROVIDERS = _values(LOOP / "voice_worker" / "providers.py")


@pytest.mark.parametrize(
    ("setting", "base"),
    [
        ("hearing_url", sarvam_voices.BASE_URL),
        ("hearing_http_url", sarvam_voices.BASE_URL),
        ("sarvam_speech_url", sarvam_voices.BASE_URL),
        ("sarvam_speech_http_url", sarvam_voices.BASE_URL),
        ("cartesia_speech_url", cartesia_voices.BASE_URL),
        ("cartesia_speech_http_url", cartesia_voices.BASE_URL),
        ("gnani_speech_url", gnani_voices.BASE_URL),
        ("gnani_speech_http_url", gnani_voices.BASE_URL),
        ("koyal_speech_url", koyal_voices.BASE_URL),
        ("koyal_speech_http_url", koyal_voices.BASE_URL),
    ],
)
def test_the_loop_and_the_api_ask_a_vendor_at_one_address(setting: str, base: str) -> None:
    assert urlsplit(SETTINGS[setting]).hostname == urlsplit(base).hostname


def test_one_version_of_the_studio_voice_api_is_asked_for_everywhere() -> None:
    assert PROVIDERS["_CARTESIA_VERSION"] == cartesia_voices.API_VERSION
    probes = Path(secret_probes.__file__).read_text(encoding="utf-8")
    assert f'"Cartesia-Version": "{cartesia_voices.API_VERSION}"' in probes


def test_every_speed_and_volume_an_owner_may_set_is_one_the_loop_passes_on() -> None:
    """The loop clamps what it is told, so a wider dial would move and change nothing."""
    for low, high, taken in (
        (
            voice_dials.STUDIO_VOICE_SPEED_MIN,
            voice_dials.STUDIO_VOICE_SPEED_MAX,
            PROVIDERS["_CARTESIA_SPEED"],
        ),
        (
            voice_dials.STUDIO_VOICE_VOLUME_MIN,
            voice_dials.STUDIO_VOICE_VOLUME_MAX,
            PROVIDERS["_CARTESIA_VOLUME"],
        ),
        (
            voice_dials.CLEAR_VOICE_SPEED_MIN,
            voice_dials.CLEAR_VOICE_SPEED_MAX,
            PROVIDERS["_SARVAM_SPEED"],
        ),
    ):
        assert Decimal(str(taken[0])) <= low and high <= Decimal(str(taken[1]))


def test_the_deploy_file_names_the_secret_set_the_api_writes_to() -> None:
    deploy = tomllib.loads((LOOP / "pcc-deploy.toml").read_text(encoding="utf-8"))
    assert deploy["secret_set"] == Settings.model_fields["pipecat_cloud_env_set"].default
