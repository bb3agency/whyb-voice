"""What an erased account wrote about its own business, deleted with the account (D-1231).

`retention.execute_tenant_erasure` calls this last of its database arms, and the hourly pass
over accounts already erased (`account_closure._clear_erased_accounts`) calls it for one erased
by a release that kept these.

DELETED where nothing that stays refers to the row, EMPTIED where something does: a campaign and
an agent are what the billed calls hang on, a script version is what an experiment's record names,
and a follow-up is what its append-only versions name. Three append-only records hold words too, and
the database lets go of them only once the account is marked erased: `erase_fixed_words`.

Every statement is scoped by RLS, and running it all again changes nothing.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.db.result import rowcount_of
from apps.workers import storage

#: Written over a script version's words, whose column takes no NULL.
EMPTIED_MARK: Final = "[erased]"
ERASED_AGENT: Final = "Erased agent"
ERASED_CAMPAIGN: Final = "Erased campaign"
ERASED_FOLLOW_UP: Final = "Erased follow-up"
ERASED_TEST: Final = "Erased test"

#: Is there anything here for `erase_account_words` to do? One statement, because the hourly pass
#: asks it of every account ever erased. An agent, a campaign and a follow-up are known to be
#: emptied by their name, which one statement below writes together with the rest.
_HOLDS_WORDS_SQL: Final = """
SELECT EXISTS (SELECT 1 FROM kb_sources)
  OR EXISTS (SELECT 1 FROM kb_sites)
  OR EXISTS (SELECT 1 FROM business_profiles)
  OR EXISTS (SELECT 1 FROM prompt_versions WHERE body <> :mark)
  OR EXISTS (SELECT 1 FROM agents WHERE name <> :agent OR knowledge_pack_sha256 IS NOT NULL)
  OR EXISTS (SELECT 1 FROM campaigns WHERE name <> :campaign OR archive_reason <> :mark)
  OR EXISTS (SELECT 1 FROM carrier_compliance_applications WHERE document_filename IS NOT NULL)
  OR EXISTS (SELECT 1 FROM follow_ups WHERE name <> :follow_up)
  OR EXISTS (SELECT 1 FROM extraction_schemas)
  OR EXISTS (SELECT 1 FROM knowledge_gaps)
  OR EXISTS (SELECT 1 FROM agent_speech_heals)
  OR EXISTS (SELECT 1 FROM script_line_changes)
  OR EXISTS (SELECT 1 FROM lead_field_drafts)
  OR EXISTS (SELECT 1 FROM lead_saved_views)
  OR EXISTS (SELECT 1 FROM agent_config_versions WHERE composed_prompt <> :mark)
  OR EXISTS (SELECT 1 FROM audit_reasons WHERE reason <> :mark)
  OR EXISTS (SELECT 1 FROM follow_up_versions WHERE steps <> '[]'::jsonb
     OR trigger <> '{}'::jsonb OR settings <> '{}'::jsonb)
"""


@dataclass(frozen=True, slots=True)
class ErasedWords:
    """Counts for the certificate."""

    sources: int
    documents: int
    packs: int
    script_versions: int


async def holds_account_words(session: AsyncSession) -> bool:
    return bool(
        await session.scalar(
            text(_HOLDS_WORDS_SQL),
            {
                "mark": EMPTIED_MARK,
                "agent": ERASED_AGENT,
                "campaign": ERASED_CAMPAIGN,
                "follow_up": ERASED_FOLLOW_UP,
            },
        )
    )


async def _erase_packs(session: AsyncSession, *, tenant_id: UUID) -> int:
    """The sealed copies of the approved knowledge an earlier product answered calls from.

    By the account's whole prefix, so a superseded pack no row names goes too. Listed only for an
    account whose agents were given one: an object store that does not answer must not hold up the
    erasure of an account that has nothing there. The pointer is cleared after the objects, so a
    refusal part-way leaves it for the next try.
    """
    held = await session.scalar(
        text("SELECT EXISTS (SELECT 1 FROM agents WHERE knowledge_pack_sha256 IS NOT NULL)")
    )
    if not held:
        return 0
    packs = await storage.keys_under(storage.knowledge_pack_tenant_prefix(tenant_id=tenant_id))
    if packs:
        await storage.delete_objects(packs)
    await session.execute(
        text(
            "UPDATE agents SET knowledge_pack_sha256 = NULL, updated_at = now() "
            "WHERE knowledge_pack_sha256 IS NOT NULL"
        )
    )
    return len(packs)


async def erase_account_words(session: AsyncSession, *, tenant_id: UUID) -> ErasedWords:
    """Delete one erased account's knowledge and every copy of its words that can go.

    The external search index is emptied by the caller first (`purge_tenant_index`): it is
    addressed through this account, and its ledger names the documents deleted here.
    """
    packs = await _erase_packs(session, tenant_id=tenant_id)
    documents = await session.scalar(text("SELECT count(*) FROM kb_documents"))
    # Documents, search chunks with their vectors, upload rows and each campaign's and line's
    # link to a source go with their source.
    sources = await session.execute(text("DELETE FROM kb_sources"))
    # The websites those pages were found on, and what each says in short.
    await session.execute(text("DELETE FROM kb_sites"))
    await session.execute(text("DELETE FROM kb_index_documents"))
    # What callers asked that the agents could not answer, with the owner's answer to it. The
    # callers' words were emptied with their calls; the topic and the answer are left.
    await session.execute(text("DELETE FROM knowledge_gap_occurrences"))
    await session.execute(text("DELETE FROM knowledge_gaps"))
    await session.execute(text("DELETE FROM business_profiles"))

    # The lines written into an agent's script by a repair, and what an owner changed in one.
    await session.execute(text("DELETE FROM agent_speech_heals"))
    await session.execute(text("DELETE FROM script_line_changes"))
    # The details the account chose to collect, drafts of them, and its saved lists.
    await session.execute(text("DELETE FROM extraction_schemas"))
    await session.execute(text("DELETE FROM lead_field_drafts"))
    await session.execute(text("DELETE FROM lead_saved_views"))

    scripts = await session.execute(
        text(
            "UPDATE prompt_versions SET body = :mark, compiled_t0_context = NULL, notes = NULL, "
            "structured_script = NULL, updated_at = now() "
            "WHERE body <> :mark OR compiled_t0_context IS NOT NULL OR notes IS NOT NULL "
            "OR structured_script IS NOT NULL"
        ),
        {"mark": EMPTIED_MARK},
    )
    # The two notice sentences stay: they are our record of what each agent was ready to tell a
    # caller about being an AI and about the recording.
    await session.execute(
        text(
            "UPDATE agents SET name = :name, script_draft = NULL, script_draft_saved_at = NULL, "
            "script_proposal = NULL, business_hours = NULL, escalation_config = NULL, "
            "handoff_enabled = false, handoff_trigger = NULL, nudge_phrase = NULL, "
            "filler_lines = NULL, business_outcomes = NULL, business_outcomes_draft = NULL, "
            "field_suggestions = NULL, field_suggestions_dismissed = '[]'::jsonb, "
            "caller_help = NULL, caller_help_dismissed = '[]'::jsonb, urgent_enabled = false, "
            "urgent_signs = NULL, urgent_judgement = NULL, urgent_help_number = NULL, "
            "updated_at = now()"
        ),
        {"name": ERASED_AGENT},
    )
    await session.execute(
        text(
            "UPDATE campaigns SET name = :name, purpose = NULL, goal = NULL, main_task = NULL, "
            "script = NULL, script_proposal = NULL, script_before_pip = NULL, "
            "script_request = NULL, script_heal_fixed = '{}'::jsonb, opening_b = NULL, "
            "opening_test_result = NULL, extraction_fields = '[]'::jsonb, "
            "retired_fields = '[]'::jsonb, business_outcomes = NULL, "
            "business_outcomes_draft = NULL, field_suggestions = NULL, "
            "field_suggestions_dismissed = '[]'::jsonb, step_outcomes_pip = NULL, "
            "settings_overrides = NULL, team_alert_rule = NULL, "
            # Why one of us put it away, as `audit_reasons` below. The database asks for words.
            "archive_reason = CASE WHEN archive_reason IS NOT NULL THEN :mark END, "
            "updated_at = now()"
        ),
        {"name": ERASED_CAMPAIGN, "mark": EMPTIED_MARK},
    )
    # The paper itself is deleted with the account's files; its name can be a person's.
    await session.execute(
        text(
            "UPDATE carrier_compliance_applications SET document_filename = NULL, "
            "updated_at = now() WHERE document_filename IS NOT NULL"
        )
    )
    await session.execute(
        text(
            "UPDATE follow_ups SET name = :name, draft = NULL, trigger = '{}'::jsonb, "
            "settings = '{}'::jsonb, updated_at = now()"
        ),
        {"name": ERASED_FOLLOW_UP},
    )
    # Whom its bookings were with, and the calendar they were kept in: its id is an email address.
    await session.execute(
        text(
            "UPDATE appointments SET with_whom = NULL, calendar_id = NULL, event_id = NULL, "
            "event_etag = NULL, updated_at = now() "
            "WHERE coalesce(with_whom, calendar_id, event_id) IS NOT NULL"
        )
    )
    await session.execute(
        text("UPDATE prompt_experiments SET name = :name, updated_at = now()"),
        {"name": ERASED_TEST},
    )
    # Where the account's records were sent, and which field of its form or sheet held what.
    await session.execute(
        text(
            "UPDATE outbound_webhooks SET active = false, url = NULL, mapping = NULL, "
            "updated_at = now()"
        )
    )
    await session.execute(text("UPDATE inbound_webhooks SET mapping = NULL, updated_at = now()"))
    await session.execute(
        text(
            "UPDATE organizations SET intake = NULL, starter_plans = '{}'::jsonb, "
            "profile_wording = '{}'::jsonb, core_field_labels = '{}'::jsonb, "
            "lead_stage_labels = '{}'::jsonb, contact_import_columns = '[]'::jsonb, "
            "suggested_words = '{}'::jsonb, own_words = '{}'::jsonb, "
            "default_nudge_phrase = NULL, default_filler_lines = NULL, "
            "test_numbers = '{}'::text[], suggested_business_type_reason = NULL "
            "WHERE id = :tid"
        ),
        {"tid": tenant_id},
    )
    return ErasedWords(
        sources=int(rowcount_of(sources) or 0),
        documents=int(documents or 0),
        packs=packs,
        script_versions=int(rowcount_of(scripts) or 0),
    )


async def erase_fixed_words(session: AsyncSession) -> int:
    """Take the account's words out of the records that are written once, and say of how many
    (D-1236), with what our admins typed about it (D-1251). Only once `organizations.deleted_at`
    is set: their triggers refuse every other change (migrations e6b3f0a7d215, b7e2c9a4d6f3). The
    rows stay, empty, because the attestations and the runs that name them are append-only."""
    prompts = await session.execute(
        text(
            "UPDATE agent_config_versions SET composed_prompt = :mark, opening_line = :mark, "
            "model_config = '{}'::jsonb WHERE composed_prompt <> :mark"
        ),
        {"mark": EMPTIED_MARK},
    )
    steps = await session.execute(
        text(
            "UPDATE follow_up_versions SET steps = '[]'::jsonb, trigger = '{}'::jsonb, "
            "settings = '{}'::jsonb WHERE steps <> '[]'::jsonb OR trigger <> '{}'::jsonb "
            "OR settings <> '{}'::jsonb"
        )
    )
    reasons = await session.execute(
        text("UPDATE audit_reasons SET reason = :mark WHERE reason <> :mark"),
        {"mark": EMPTIED_MARK},
    )
    return sum(int(rowcount_of(done) or 0) for done in (prompts, steps, reasons))


__all__ = [
    "EMPTIED_MARK",
    "ERASED_AGENT",
    "ERASED_CAMPAIGN",
    "ERASED_FOLLOW_UP",
    "ERASED_TEST",
    "ErasedWords",
    "erase_account_words",
    "erase_fixed_words",
    "holds_account_words",
]
