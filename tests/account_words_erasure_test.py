"""An erased account's own words go with it (D-1231, `workers/account_words.py`).

One phrase is planted everywhere an account keeps what it wrote about its business, the account is
erased, and every table that carries a tenant is then read for that phrase, so a place nobody
thought of here is found too when it is planted.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from uuid import UUID

import pytest
from apps.api.compliance import tenant_erasure
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import account_closure, storage
from apps.workers.account_words import erase_account_words, holds_account_words
from apps.workers.fleet_walk import WalkCursor
from apps.workers.retention import clear_erased_account, execute_tenant_erasure
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from tests.conftest import create_org_with_receptionist

pytestmark = pytest.mark.anyio

WORDS = "biryani served only on Sundays"
SHA = "a" * 64
#: Written once (hard rule 4), and emptied of its words only for an erased account (D-1236, D-1251).
WRITTEN_ONCE = {
    "audit_reasons": "UPDATE audit_reasons SET reason = '[erased]'",
    "agent_config_versions": "UPDATE agent_config_versions SET composed_prompt = '[erased]', "
    "opening_line = '[erased]', model_config = '{}'::jsonb",
    "follow_up_versions": "UPDATE follow_up_versions SET steps = '[]'::jsonb, "
    "trigger = '{}'::jsonb, settings = '{}'::jsonb",
}

_PLANT = (
    "INSERT INTO kb_sources (id, tenant_id, agent_id, kind, name, status, version, approved_at, "
    "published_at, is_active, created_at, updated_at) VALUES "
    "(:live, :t, :a, 'text', :w, 'approved', 1, now(), now(), true, now(), now()), "
    "(:draft, :t, :a, 'text', :w || ' 2', 'pending_approval', 1, NULL, NULL, false, now(), now())",
    "INSERT INTO kb_documents (id, tenant_id, source_id, idx, title, content, created_at, "
    "updated_at) SELECT gen_random_uuid(), :t, id, 0, :w, :w, now(), now() FROM kb_sources",
    "INSERT INTO kb_sites (id, tenant_id, home_url, host, state, detail, pages_wanted, digest, "
    "digest_state) VALUES (gen_random_uuid(), :t, 'https://kitchen.example/', 'kitchen.example', "
    "'ready', :w, 15, jsonb_build_object('about', CAST(:w AS text)), 'ready')",
    "INSERT INTO business_profiles (id, tenant_id, booking_rules, services) "
    "VALUES (gen_random_uuid(), :t, :w, jsonb_build_array(CAST(:w AS text))) "
    "ON CONFLICT (tenant_id) DO UPDATE SET booking_rules = :w",
    "INSERT INTO prompt_versions (id, tenant_id, agent_id, version, body, compiled_t0_context, "
    "notes, structured_script, created_at, updated_at) VALUES (:pv, :t, :a, 77, :w, :w, :w, "
    "jsonb_build_object('opening', CAST(:w AS text)), now(), now())",
    "INSERT INTO prompt_experiments (id, tenant_id, agent_id, name, conversion_metric, "
    "started_at) VALUES (:px, :t, :a, :w, 'lead_won', now())",
    # It refers to the script version, which therefore has to stay as a row.
    "INSERT INTO prompt_experiment_variants (id, tenant_id, experiment_id, label, "
    "prompt_version_id, disclosure_line, weight_bp) VALUES (gen_random_uuid(), :t, :px, 'A', "
    ":pv, 'I am an AI assistant.', 5000)",
    "UPDATE agents SET name = :w, live_prompt_id = :pv, "
    "script_draft = jsonb_build_object('x', CAST(:w AS text)), "
    "script_proposal = jsonb_build_object('x', CAST(:w AS text)), handoff_trigger = :w, "
    "business_hours = jsonb_build_object('x', CAST(:w AS text)), nudge_phrase = :w, "
    "filler_lines = ARRAY[:w], business_outcomes = jsonb_build_array(CAST(:w AS text)), "
    "field_suggestions = jsonb_build_array(CAST(:w AS text)), "
    "caller_help = jsonb_build_object('x', CAST(:w AS text)), urgent_help_number = :w, "
    "urgent_signs = jsonb_build_array(jsonb_build_object('text', CAST(:w AS text), 'by', 'ai')), "
    "urgent_judgement = jsonb_build_object('reason', CAST(:w AS text)) WHERE id = :a",
    "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status, purpose, goal, "
    "main_task, script, script_proposal, script_before_pip, opening_b, settings_overrides, "
    "extraction_fields, field_suggestions, script_request, opening_test_result, retired_fields, "
    "business_outcomes) "
    "VALUES (:c, :t, :a, :w, 'service', 'completed', :w, :w, :w, "
    "jsonb_build_object('x', CAST(:w AS text)), jsonb_build_object('x', CAST(:w AS text)), "
    "jsonb_build_object('x', CAST(:w AS text)), :w, jsonb_build_object('x', CAST(:w AS text)), "
    "jsonb_build_array(CAST(:w AS text)), jsonb_build_array(CAST(:w AS text)), :w, "
    "jsonb_build_object('x', CAST(:w AS text)), jsonb_build_array(CAST(:w AS text)), "
    "jsonb_build_array(CAST(:w AS text)))",
    "UPDATE campaigns SET archived_at = now(), archived_by_realm = 'admin', archive_reason = :w "
    "WHERE id = :c",
    "INSERT INTO follow_ups (id, tenant_id, name, trigger, settings, draft) VALUES (:f, :t, :w, "
    "jsonb_build_object('x', CAST(:w AS text)), jsonb_build_object('x', CAST(:w AS text)), "
    "jsonb_build_array(CAST(:w AS text)))",
    "INSERT INTO follow_up_versions (id, tenant_id, follow_up_id, number, steps, trigger, "
    "settings) VALUES (gen_random_uuid(), :t, :f, 1, jsonb_build_array(CAST(:w AS text)), "
    "'{}'::jsonb, '{}'::jsonb)",
    "INSERT INTO agent_config_versions (id, tenant_id, agent_id, prompt_sha256, "
    "model_config_sha256, composed_prompt, opening_line, model_config) VALUES "
    "(gen_random_uuid(), :t, :a, :sha, :sha, :w, :w, '{}'::jsonb)",
    "INSERT INTO extraction_schemas (id, tenant_id, agent_id, version, fields, created_at, "
    "updated_at) VALUES (gen_random_uuid(), :t, :a, 88, jsonb_build_array(CAST(:w AS text)), "
    "now(), now())",
    "INSERT INTO knowledge_gaps (id, tenant_id, agent_id, topic_key, topic_label, "
    "example_question_redacted, example_answer_redacted, top_signal, first_seen_at, last_seen_at, "
    "status, resolution, created_at, updated_at) VALUES (gen_random_uuid(), :t, :a, 'k', :w, "
    "'q', 'a', 'dont_know', now(), now(), 'taught', :w, now(), now())",
    "INSERT INTO agent_speech_heals (id, tenant_id, agent_id, kinds, block, habits, baseline) "
    "VALUES (gen_random_uuid(), :t, :a, ARRAY['long'], :w, '[]'::jsonb, '{}'::jsonb)",
    "INSERT INTO script_line_changes (tenant_id, agent_id, target, stage_index, before_text, "
    "after_text) VALUES (:t, :a, 'script', 0, :w, :w)",
    "INSERT INTO lead_field_drafts (id, tenant_id, fields) "
    "VALUES (gen_random_uuid(), :t, jsonb_build_array(CAST(:w AS text)))",
    "INSERT INTO lead_saved_views (id, tenant_id, user_id, name) "
    "VALUES (gen_random_uuid(), :t, :u, :w)",
    "INSERT INTO outbound_webhooks (id, tenant_id, kind, url, secret_ref, events, mapping, "
    "created_at, updated_at) VALUES (gen_random_uuid(), :t, 'webhook', :w, 'r', "
    "ARRAY['lead.created'], jsonb_build_object('x', CAST(:w AS text)), now(), now())",
    "INSERT INTO appointments (id, tenant_id, starts_at, ends_at, source, with_whom, calendar_id, "
    "event_id) VALUES (gen_random_uuid(), :t, now(), now() + interval '30 minutes', 'typed', :w, "
    ":w, :w)",
    "UPDATE organizations SET profile_wording = jsonb_build_object('x', CAST(:w AS text)), "
    "starter_plans = jsonb_build_object('x', CAST(:w AS text)), default_nudge_phrase = :w, "
    "default_filler_lines = ARRAY[:w], suggested_business_type_reason = :w, "
    "core_field_labels = jsonb_build_object('x', CAST(:w AS text)), "
    "lead_stage_labels = jsonb_build_object('x', CAST(:w AS text)), "
    "contact_import_columns = jsonb_build_array(CAST(:w AS text)) WHERE id = :t",
)


async def _account() -> UUID:
    """A closed client whose every screen says the phrase."""
    created = await create_org_with_receptionist(
        name="Sunday Kitchen",
        slug=f"words-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, user_id = UUID(str(created["id"])), uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:u, :e)"),
            {"u": user_id, "e": f"{user_id.hex}@example.in"},
        )
    values = {
        "t": tenant_id,
        "a": UUID(str(created["agent_id"])),
        "u": user_id,
        "w": WORDS,
        "sha": SHA,
        **{key: uuid.uuid4() for key in ("live", "draft", "pv", "px", "c", "f")},
    }
    async with tenant_session(tenant_id) as session:
        for statement in _PLANT:
            await session.execute(text(statement), values)
        await session.execute(
            text("UPDATE organizations SET status = 'churned', closed_at = now() WHERE id = :t"),
            values,
        )
        admin = Principal(realm="admin", user_id=uuid.uuid4(), tenant_id=None, role="superadmin")
        await write_audit(
            session,
            action="tenant.closed",
            actor=admin,
            tenant_id=tenant_id,
            summary={"reason": WORDS},
        )
    return tenant_id


async def _erase(tenant_id: UUID) -> dict[str, object]:
    request_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO tenant_erasure_requests (id, tenant_id, reason, requested_at, "
                "created_at) VALUES (:id, :t, 'engagement ended', now(), now())"
            ),
            {"id": request_id, "t": tenant_id},
        )
    payload = {"tenant_id": str(tenant_id), "request_id": str(request_id)}
    assert "tenant erased" in await execute_tenant_erasure({}, payload)
    # A re-driven copy of the job finds the work done.
    assert await execute_tenant_erasure({}, payload) == "already_completed"
    async with tenant_session(tenant_id) as session:
        proof = await session.scalar(
            text("SELECT proof FROM tenant_erasure_requests WHERE id = :id"), {"id": request_id}
        )
    document = tenant_erasure.certificate(proof)
    assert document is not None
    return document


async def _tables_that_say_it(tenant_id: UUID) -> set[str]:
    async with tenant_session(tenant_id) as session:
        tables = (
            await session.execute(
                text(
                    "SELECT c.table_name FROM information_schema.columns c "
                    "JOIN information_schema.tables t USING (table_schema, table_name) "
                    "WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' "
                    "AND t.table_type = 'BASE TABLE' ORDER BY 1"
                )
            )
        ).scalars()
        found = set()
        for table, own in [*((name, "tenant_id") for name in tables), ("organizations", "id")]:
            said = await session.scalar(
                text(
                    f'SELECT EXISTS (SELECT 1 FROM "{table}" r WHERE r.{own} = :t '
                    "AND position(:w in row_to_json(r)::text) > 0)"
                ),
                {"t": tenant_id, "w": WORDS},
            )
            if said:
                found.add(str(table))
    return found


@pytest.fixture
def packs(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, list[str]]]:
    """An object store holding only sealed packs, by prefix."""
    held: dict[str, list[str]] = {}

    async def keys_under(prefix: str, **_: object) -> list[str]:
        return [key for keys in held.values() for key in keys if key.startswith(prefix)]

    async def delete_objects(keys: list[str]) -> None:
        for name in held:
            held[name] = [key for key in held[name] if key not in keys]

    monkeypatch.setattr(storage, "keys_under", keys_under)
    monkeypatch.setattr(storage, "delete_objects", delete_objects)
    yield held


async def test_nothing_an_erased_account_wrote_is_left() -> None:
    tenant_id = await _account()
    before = await _tables_that_say_it(tenant_id)
    assert {"kb_documents", "prompt_versions", "campaigns", "agents", "organizations"} <= before

    document = await _erase(tenant_id)

    assert await _tables_that_say_it(tenant_id) == set()
    actions = document["actions"]
    assert isinstance(actions, dict)
    assert "2 knowledge source(s) deleted" in actions["kb_sources"]
    assert "2 document(s)" in actions["kb_sources"]
    assert "emptied" in actions["agent_scripts"]
    assert actions["published_versions"].startswith("4 record(s)"), "with the built-in one"
    async with tenant_session(tenant_id) as session:
        # The rows the calls and the experiment's record hang on stay.
        kept = (
            await session.execute(
                text(
                    "SELECT (SELECT count(*) FROM campaigns), (SELECT count(*) FROM agents), "
                    "(SELECT count(*) FROM prompt_experiment_variants)"
                )
            )
        ).one()
        assert await holds_account_words(session) is False
    assert min(kept) >= 1


async def test_another_accounts_knowledge_is_untouched() -> None:
    erased, neighbour = await _account(), await _account()
    before = await _tables_that_say_it(neighbour)
    await _erase(erased)
    assert await _tables_that_say_it(neighbour) == before


async def test_the_sealed_packs_go_and_a_neighbours_stay(packs: dict[str, list[str]]) -> None:
    tenant_id = await _account()
    agent_id, other = uuid.uuid4(), uuid.uuid4()
    # Two, because a superseded pack was never removed and no row names it.
    packs["mine"] = [f"knowledge-packs/{tenant_id}/{agent_id}/{c * 64}.json" for c in "ab"]
    packs["theirs"] = [f"knowledge-packs/{other}/{agent_id}/{SHA}.json"]
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE agents SET knowledge_pack_sha256 = :sha"), {"sha": SHA})

    document = await _erase(tenant_id)

    assert packs["mine"] == []
    assert len(packs["theirs"]) == 1
    actions = document["actions"]
    assert isinstance(actions, dict)
    assert "2 sealed knowledge pack(s)" in actions["kb_sources"]


async def test_the_name_of_a_paper_goes_with_the_paper(packs: dict[str, list[str]]) -> None:
    """FAILS IF: what the business called a file it gave the phone company outlives the file."""
    tenant_id = await _account()
    packs["mine"] = [f"carrier-compliance/{tenant_id}/{uuid.uuid4()}/document.pdf"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO carrier_compliance_applications (id, tenant_id, carrier, "
                "document_filename) VALUES (gen_random_uuid(), :t, 'plivo', :w)"
            ),
            {"t": tenant_id, "w": WORDS},
        )

    await _erase(tenant_id)

    assert packs["mine"] == []
    assert await _tables_that_say_it(tenant_id) == set()


async def test_a_store_that_refuses_leaves_the_packs_named_for_the_next_try(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _account()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE agents SET knowledge_pack_sha256 = :sha"), {"sha": SHA})

    async def down(prefix: str, **_: object) -> list[str]:
        raise storage.StorageUnavailableError("the object store did not answer")

    monkeypatch.setattr(storage, "keys_under", down)
    with pytest.raises(storage.StorageUnavailableError):
        async with tenant_session(tenant_id) as session:
            await erase_account_words(session, tenant_id=tenant_id)
    assert "kb_documents" in await _tables_that_say_it(tenant_id)
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(knowledge_pack_sha256) FROM agents"))


async def test_an_account_erased_before_this_is_finished_by_the_hourly_pass() -> None:
    tenant_id, still_open = await _account(), await _account()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET deleted_at = now() WHERE id = :t"), {"t": tenant_id}
        )
    await WalkCursor(account_closure.ERASED_WALK).reached_key(str(UUID(int=tenant_id.int - 1)))

    await account_closure.sweep_due_erasures({})

    assert await _tables_that_say_it(tenant_id) == set()
    assert "kb_documents" in await _tables_that_say_it(still_open)
    async with tenant_session(tenant_id) as session:
        assert (await clear_erased_account(session, tenant_id=tenant_id))["knowledge"] == 0


@pytest.mark.parametrize("table", sorted(WRITTEN_ONCE))
async def test_the_words_leave_a_fixed_record_only_with_the_whole_account(table: str) -> None:
    """The database holds the line, not the caller: an open account's record cannot be emptied, and
    an erased one's can only be emptied, whole, and never deleted or given other words."""
    tenant_id = await _account()

    async def tried(statement: str) -> int:
        async with tenant_session(tenant_id) as session:
            return rowcount_of(await session.execute(text(statement)))

    with pytest.raises(DBAPIError, match="append-only"):
        await tried(WRITTEN_ONCE[table])

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET deleted_at = now() WHERE id = :t"), {"t": tenant_id}
        )
    words = {
        "audit_reasons": "UPDATE audit_reasons SET reason = 'other'",
        "agent_config_versions": "UPDATE agent_config_versions SET composed_prompt = 'other'",
        "follow_up_versions": "UPDATE follow_up_versions SET steps = '[\"other\"]'::jsonb",
    }[table]
    moved = {
        "audit_reasons": ", created_at = '2020-01-01'",
        "agent_config_versions": ", prompt_sha256 = repeat('b', 64)",
        "follow_up_versions": ", number = 9",
    }[table]
    for refused in (words, WRITTEN_ONCE[table] + moved, f"DELETE FROM {table}"):
        with pytest.raises(DBAPIError, match="append-only"):
            await tried(refused)
    assert await tried(WRITTEN_ONCE[table]) >= 1
    assert table not in await _tables_that_say_it(tenant_id)
