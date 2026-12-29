"""Our own copy of every offered voice (D-1330): one sample for each language an agent speaks, made
once, and what a play button plays."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from apps.api.agents.hosted_voices import record_preview, record_sample
from apps.api.core.errors import ProblemError
from apps.api.db.session import admin_session, untenanted_session
from apps.api.engine.catalogue import PreviewAudio
from apps.api.main import app
from apps.workers import storage, voice_samples
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.first_words_audio_test import _tenant
from tests.hosted_voice_fakes import CatalogueRows, HostingEngine, selected
from whyb_shared.engine import ByokVoiceTuning


class _Speaks(HostingEngine):
    def __init__(self) -> None:
        super().__init__()
        self.asked: list[tuple[str, str | None]] = []
        self.dumb: set[str] = set()

    async def preview_own_key_voice(
        self,
        *,
        voice_id: str,
        text: str | None,
        language: str | None,
        tuning: ByokVoiceTuning | None = None,
    ) -> PreviewAudio:
        self.asked.append((voice_id, language))
        if voice_id in self.dumb:
            raise ProblemError(kind="dependency", code="engine_rejected", title="no", detail="no")
        return PreviewAudio(
            data=f"{voice_id} in {language}".encode(),
            content_type="audio/wav",
            speech_level_db=-20.0,
        )


@pytest.fixture
def speaks(monkeypatch: pytest.MonkeyPatch) -> Iterator[_Speaks]:
    engine = _Speaks()
    shelf: dict[str, bytes] = {}

    async def store(*, key: str, data: bytes, content_type: str) -> str:
        shelf[key] = data
        return key

    async def read(key: str) -> bytes | None:
        return shelf.get(key)

    monkeypatch.setattr(voice_samples, "get_engine", lambda: engine)
    monkeypatch.setattr(voice_samples, "store_voice_preview", store)
    monkeypatch.setattr(storage, "store_voice_preview", store)
    monkeypatch.setattr(storage, "read_voice_preview", read)
    yield engine


async def _held(voice_id: str) -> tuple[list[str], str | None, bool]:
    """The languages held, the voice's own preview, and whether its level is known."""
    async with admin_session() as session:
        languages = await session.scalars(
            text("SELECT language FROM platform_voice_samples WHERE voice_id = :v ORDER BY 1"),
            {"v": voice_id},
        )
        key, at = (
            await session.execute(
                text(
                    "SELECT preview_object_key, speech_level_at FROM platform_voice_catalog "
                    "WHERE voice_id = :v"
                ),
                {"v": voice_id},
            )
        ).one()
    return list(languages), key, at is not None


async def test_a_voice_speaks_each_language_we_offer_once_and_never_again(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    voice = await hosted_rows.add("byok", vendor_id="vs-two", state="disabled")
    async with admin_session() as session:
        await session.execute(
            text(
                "UPDATE platform_voice_catalog SET languages = array_append(languages, 'sv-SE') "
                "WHERE voice_id = :v"
            ),
            {"v": voice},
        )
    assert await voice_samples.make_voice_samples({}, {"voice_id": voice}) == 3
    languages, preview, measured = await _held(voice)
    assert languages == ["en-IN", "hi-IN", "te-IN"], "not one we do not offer"
    # Played when nobody names a language: the voice's own, which this one's accent says is Hindi.
    assert preview == storage.voice_sample_key(voice, "hi-IN") and measured
    speaks.asked.clear()
    assert await voice_samples.make_voice_samples({}, {"voice_id": voice}) == 0
    assert speaks.asked == []


async def test_a_clip_an_operator_uploaded_stays_the_voices_own(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    voice = await hosted_rows.add("byok", vendor_id="vs-upload", preview=True)
    before = (await _held(voice))[1]
    assert await voice_samples.make_voice_samples({}, {"voice_id": voice}) == 3
    assert (await _held(voice))[1] == before


async def test_only_voices_an_operator_added_are_spoken_and_a_refusal_is_tried_again(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    read_only = await hosted_rows.add("byok", vendor_id="vs-synced", origin="synced")
    archived = await hosted_rows.add("byok", vendor_id="vs-archived", state="archived")
    gone = await hosted_rows.add("byok", vendor_id="vs-gone", withdrawn=True)
    for voice in (read_only, archived, gone):
        assert await voice_samples.make_voice_samples({}, {"voice_id": voice}) == 0
    assert speaks.asked == []
    refused = await hosted_rows.add("byok", vendor_id="vs-refused")
    speaks.dumb = {"vs-refused"}
    assert await voice_samples.make_voice_samples({}, {"voice_id": refused}) == 0
    assert (await _held(refused))[0] == []
    speaks.dumb = set()
    assert await voice_samples.make_voice_samples({}, {"voice_id": refused}) >= 1


async def test_the_sweep_makes_what_is_missing(speaks: _Speaks, hosted_rows: CatalogueRows) -> None:
    voice = await hosted_rows.add("byok", vendor_id="vs-swept")
    for _ in range(40):
        if (await _held(voice))[0] or not await voice_samples.sweep_voice_samples({}):
            break
    assert (await _held(voice))[0]


async def test_nothing_is_spoken_where_no_engine_hosts_voices(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(voice_samples, "get_engine", lambda: object())
    assert await voice_samples.sweep_voice_samples({}) == 0


def _http() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def test_play_gives_our_copy_in_the_language_asked_and_asks_no_provider(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    _tenant_id, _agent_id, headers = await _tenant()
    voice = await hosted_rows.add("byok", vendor_id="vs-play")
    await voice_samples.make_voice_samples({}, {"voice_id": voice})
    speaks.asked.clear()
    path = "/v1/agents/engine-catalogue/preview"
    async with _http() as client:

        async def play(**query: str) -> Any:
            return await client.get(path, headers=headers, params={"voice_id": voice, **query})

        telugu, hindi = await play(language="te-IN"), await play(language="hi-IN")
        # One nobody asked us to make plays the voice's own.
        other = await play(language="mr-IN")
        plain = await play()
    assert (telugu.content, hindi.content) == (b"vs-play in te-IN", b"vs-play in hi-IN")
    assert other.content == plain.content and other.status_code == 200
    assert speaks.asked == []


async def test_adding_and_enabling_a_voice_ask_for_its_samples_at_once(
    monkeypatch: pytest.MonkeyPatch, hosted_rows: CatalogueRows
) -> None:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    head = {"Authorization": f"Bearer dev:admin:{admin_id}"}
    voice = await hosted_rows.add("byok", origin="synced", state="disabled")

    async def owed() -> int:
        async with admin_session() as session:
            count = await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = 'make_voice_samples' "
                    "AND payload->>'voice_id' = :v"
                ),
                {"v": voice},
            )
        return int(count or 0)

    with selected(HostingEngine()):
        async with _http() as client:
            added = await client.post(
                "/v1/ops/voices/hosted", headers=head, json={"voice_id": voice}
            )
            assert added.status_code == 201, added.text
            assert await owed() == 1
            on = await client.patch(
                "/v1/ops/voices/hosted", headers=head, json={"voice_id": voice, "state": "enabled"}
            )
            off = await client.patch(
                "/v1/ops/voices/hosted", headers=head, json={"voice_id": voice, "state": "disabled"}
            )
    assert (on.status_code, off.status_code) == (200, 200), on.text
    assert await owed() == 2


async def test_a_client_hears_the_operators_upload_in_the_voices_own_language(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    _tenant_id, _agent_id, headers = await _tenant()
    voice = await hosted_rows.add("byok", vendor_id="vs-own-clip", preview=True)
    await storage.store_voice_preview(
        key=(await _held(voice))[1] or "", data=b"uploaded", content_type="audio/mpeg"
    )
    await voice_samples.make_voice_samples({}, {"voice_id": voice})
    async with _http() as client:
        heard = {
            language: (
                await client.get(
                    "/v1/agents/engine-catalogue/preview",
                    headers=headers,
                    params={"voice_id": voice, "language": language},
                )
            ).content
            for language in ("hi-IN", "te-IN")
        }
    assert heard == {"hi-IN": b"uploaded", "te-IN": b"vs-own-clip in te-IN"}


async def test_a_clip_an_operator_gives_while_ours_is_being_made_is_kept(
    speaks: _Speaks, hosted_rows: CatalogueRows, monkeypatch: pytest.MonkeyPatch
) -> None:
    voice = await hosted_rows.add("byok", vendor_id="vs-race")
    speak = speaks.preview_own_key_voice

    async def slowly(**asked: Any) -> PreviewAudio:
        audio = await speak(**asked)
        async with admin_session() as session:
            given = {"voice_id": voice, "object_key": "given", "content_type": "audio/mpeg"}
            await record_sample(session, language="hi-IN", **given)
            await record_preview(session, source="upload", **given)
        return audio

    monkeypatch.setattr(speaks, "preview_own_key_voice", slowly)
    await voice_samples.make_voice_samples({}, {"voice_id": voice})
    assert (await _held(voice))[1] == "given"
    async with admin_session() as session:
        key = await session.scalar(
            text(
                "SELECT object_key FROM platform_voice_samples "
                "WHERE voice_id = :v AND language = 'hi-IN'"
            ),
            {"v": voice},
        )
    assert key == "given"
