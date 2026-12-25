"""After a `PLATFORM_KEK` rotation the console says when the outgoing key may go. What a caller's
rows are filed under is made with that key, and a voice owner's signed consent is sealed with it:
gone too early, an erasure by number finds none of the first and nobody can open the second.
"""

from __future__ import annotations

import base64
import json
import uuid

import pytest
from apps.api.agents import voice_consent
from apps.api.compliance.caller_ref import caller_refs
from apps.api.core.envelope import KekRing, build_ring, seal_bytes
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.insights.service_test import _tenant
from apps.api.ops import secret_service
from apps.api.ops.secret_service import (
    count_tenant_credential_keks,
    count_voice_consent_keks,
    rewrap_tenant_credentials,
)
from apps.api.retrieval import caller_refile
from apps.api.retrieval.caller_erasure import erase_subject_vectors
from apps.workers import storage
from sqlalchemy import text

pytestmark = pytest.mark.anyio

CALLER = "+919800011122"
OUR_LINE = "+911140000000"


def _kek(seed: bytes) -> str:
    return base64.b64encode(seed * 32).decode()


def _ring(active: bytes, retired: bytes | None = None) -> KekRing:
    return build_ring(kek=_kek(active), retired=_kek(retired) if retired else None, app_env="prod")


async def _call(tenant: uuid.UUID, agent: uuid.UUID, *, caller: str | None) -> uuid.UUID:
    call = uuid7()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, started_at, ended_at, duration_s, created_at, updated_at) "
                "VALUES (:id, :t, :a, :ecid, 'inbound', 'completed', :caller, :line, now(), "
                "now(), 60, now(), now())"
            ),
            {
                "id": call,
                "t": tenant,
                "a": agent,
                "ecid": f"kr-{uuid.uuid4().hex}",
                "caller": caller,
                "line": OUR_LINE if caller else None,
            },
        )
    return call


async def _rows(
    tenant: uuid.UUID, agent: uuid.UUID, call: uuid.UUID, ring: KekRing, *, many: int = 1
) -> None:
    """`many` lines of one call and one remembered fact, filed under the caller's number."""
    ref = caller_refs(tenant, CALLER, ring=ring)[0]
    params = {"t": tenant, "a": agent, "c": call, "ref": ref, "kek": ring.active.kek_id}
    async with tenant_session(tenant) as session:
        for idx in range(many):
            await session.execute(
                text(
                    "INSERT INTO caller_chunks (id, tenant_id, subject_kind, subject_id, idx, "
                    "call_id, agent_id, subject_ref, subject_ref_kek_id, retention_category, "
                    "occurred_at, content_sha256) VALUES (:id, :t, 'call_summary', :c, :idx, :c, "
                    ":a, :ref, :kek, 'transcript', now(), 'x')"
                ),
                {**params, "id": uuid7(), "idx": idx},
            )
        await session.execute(
            text(
                "INSERT INTO caller_memories (id, tenant_id, agent_id, subject_ref, "
                "subject_ref_kek_id, fact, source_call_id, occurred_at) VALUES (:id, :t, :a, "
                ":ref, :kek, 'likes mornings', :c, now())"
            ),
            {**params, "id": uuid7()},
        )


async def test_a_callers_rows_keep_the_outgoing_key_until_they_are_filed_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, agent = await _tenant()
    call = await _call(tenant, agent, caller=CALLER)
    await _rows(tenant, agent, call, _ring(b"\x81"))
    rotating = _ring(b"\x82", retired=b"\x81")

    before = await count_tenant_credential_keks(ring=rotating, tenant_ids=[tenant])
    assert before.pending == 2, "the console would say the outgoing key can go"

    moved = await rewrap_tenant_credentials(ring=rotating, tenant_ids=[tenant])
    assert moved.rewrapped == 2 and moved.complete and moved.unreadable == ()
    after = await count_tenant_credential_keks(ring=rotating, tenant_ids=[tenant])
    assert after.pending == 0 and after.total == before.total - 2

    # The outgoing key is gone, and a person who asks to be forgotten is still found by number.
    settled = _ring(b"\x82")
    monkeypatch.setattr("apps.api.compliance.caller_ref.kek_ring", lambda: settled)
    async with tenant_session(tenant) as session:
        gone = await erase_subject_vectors(session, tenant_id=tenant, phone=CALLER)
    assert (gone.vectors, gone.memories) == (1, 1)


async def test_a_row_whose_call_holds_no_number_stays_counted_and_is_not_called_unreadable() -> (
    None
):
    tenant, agent = await _tenant()
    call = await _call(tenant, agent, caller=None)
    await _rows(tenant, agent, call, _ring(b"\x83"))
    rotating = _ring(b"\x84", retired=b"\x83")

    moved = await rewrap_tenant_credentials(ring=rotating, tenant_ids=[tenant])

    assert moved.rewrapped == 0 and moved.unreadable == () and moved.complete
    left = await count_tenant_credential_keks(ring=rotating, tenant_ids=[tenant])
    assert left.pending == 2


async def test_a_client_with_more_rows_than_the_time_allows_goes_on_in_the_next_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(caller_refile, "REFILE_BATCH", 2)
    tenant, agent = await _tenant()
    call = await _call(tenant, agent, caller=CALLER)
    await _rows(tenant, agent, call, _ring(b"\x85"), many=5)
    rotating = _ring(b"\x86", retired=b"\x85")

    first = await rewrap_tenant_credentials(ring=rotating, tenant_ids=[tenant], budget_s=0.0)
    assert first.rewrapped == 2 and not first.complete, "a part was reported as the whole"

    second = await rewrap_tenant_credentials(ring=rotating, tenant_ids=[tenant])
    assert second.rewrapped == 4 and second.complete


async def test_the_place_a_run_left_off_survives_a_client_it_could_not_finish(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The run after goes on with that client, not with the first one again."""
    monkeypatch.setattr(caller_refile, "REFILE_BATCH", 1)
    done, busy = sorted([(await _tenant()), (await _tenant())], key=lambda one: str(one[0]))
    call = await _call(busy[0], busy[1], caller=CALLER)
    await _rows(busy[0], busy[1], call, _ring(b"\x87"), many=3)
    rotating = _ring(b"\x88", retired=b"\x87")

    async def directory() -> list[uuid.UUID]:
        return [done[0], busy[0]]

    monkeypatch.setattr(secret_service, "_tenant_directory", directory)
    await secret_service._keep_rewrap_after(rotating.active.kek_id, done[0])
    result = await rewrap_tenant_credentials(ring=rotating, budget_s=0.0)

    assert not result.complete
    assert await secret_service._rewrap_after(rotating.active.kek_id) == str(done[0])
    await secret_service._keep_rewrap_after(rotating.active.kek_id, None)


class _Catalogue:
    def __init__(self, rows: list[tuple[str, str]]) -> None:
        self._rows = rows

    async def execute(self, *_: object, **__: object) -> _Catalogue:
        return self

    def all(self) -> list[tuple[str, str]]:
        return self._rows


async def test_a_signed_consent_still_under_the_outgoing_key_is_counted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    old = _ring(b"\x89")
    paper = voice_consent._packed(
        seal_bytes(b"%PDF-signed", context="voice_consent:v1", ring=old), {"filename": "c.pdf"}
    )
    assert json.loads(paper)["kek_id"] == old.active.kek_id

    async def read(key: str) -> bytes | None:
        if key == "down":
            raise storage.StorageUnavailableError("store down")
        return paper if key == "kept" else None

    monkeypatch.setattr(storage, "read_voice_consent", read)
    rotating = _ring(b"\x8a", retired=b"\x89")

    async def counted(rows: list[tuple[str, str]], ring: KekRing) -> tuple[int, int, bool]:
        found = await count_voice_consent_keks(_Catalogue(rows), ring=ring)  # type: ignore[arg-type]
        return found.total, found.pending, found.complete

    assert await counted([("v1", "kept"), ("v2", "gone")], rotating) == (1, 1, True)
    assert await counted([("v1", "down")], rotating) == (0, 0, False)
    assert await counted([("v1", "kept")], _ring(b"\x8a")) == (0, 0, True)
