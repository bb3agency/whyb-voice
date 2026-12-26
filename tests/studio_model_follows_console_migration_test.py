"""`f3a9c1d7e584`: agents given a Studio voice by the code follow the console's model, and only
where nobody hears a difference. The statement is the migration's own."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import create_engine, text
from tests.conftest import create_org_with_receptionist

pytestmark = pytest.mark.anyio

_FILE = next(Path("alembic/versions").glob("f3a9c1d7e584_*.py"))
_KEY = "own_stack_studio_tts_model"


def _statement() -> str:
    spec = importlib.util.spec_from_file_location("studio_follows", _FILE)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return str(module._FOLLOW)


@pytest.mark.parametrize(
    ("console", "held", "voice", "after"),
    [
        (None, "sonic-3.6", "byok:asha", None),
        ("sonic-3.6", "sonic-3.6", "byok:asha", None),
        ("sonic-3.5", "sonic-3.6", "byok:asha", "sonic-3.6"),
        (None, "sonic-3.5", "byok:asha", "sonic-3.5"),
        (None, "sonic-3.6", "anushka", "sonic-3.6"),
    ],
)
async def test_an_agent_follows_only_where_it_sounds_the_same(
    console: str | None, held: str, voice: str, after: str | None
) -> None:
    from apps.api.core.settings import get_settings

    created: dict[str, Any] = await create_org_with_receptionist(
        name="Studio Voices",
        slug=f"studio-{held[-1]}-{voice[:4].strip(':')}-{(console or 'none')[-1]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    settings = get_settings()
    engine = create_engine(settings.alembic_database_url or settings.database_url)
    try:
        with engine.connect() as connection:
            ids = {"t": str(created["id"]), "a": created["agent_id"]}
            connection.execute(text("SELECT set_config('app.tenant_id', :t, true)"), ids)
            connection.execute(
                text(
                    "UPDATE agents SET engine_voice_id = :v, studio_voice_model = :m WHERE id = :a"
                ),
                {**ids, "v": voice, "m": held},
            )
            connection.execute(text("DELETE FROM platform_settings WHERE key = :k"), {"k": _KEY})
            if console is not None:
                connection.execute(
                    text(
                        "INSERT INTO platform_settings (key, value, updated_by, note) SELECT :k, "
                        "to_jsonb(CAST(:v AS text)), (SELECT id FROM admin_users LIMIT 1), 'test'"
                    ),
                    {"k": _KEY, "v": console},
                )
            connection.execute(text(_statement()))
            now = connection.execute(
                text("SELECT studio_voice_model FROM agents WHERE id = :a"), ids
            ).scalar_one()
            # Nothing of this is kept: other tests share the setting.
            connection.rollback()
    finally:
        engine.dispose()
    assert now == after
