"""What a passage is about: the heading it stands under goes with it to the agent and the search.

A price list says "Visit charge: Rs 300" under one machine and "Visit charge: Rs 250" under the
next. Cut into passages, or carried an item at a time, the line has to keep its heading or an
agent reads out the wrong price. The business here is invented.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from apps.api.agents.hot_facts import candidates_of, flat, search_keys
from apps.api.db.session import tenant_session
from apps.api.kb import service as kb_service
from apps.api.kb.headings import read
from apps.api.kb.models import EMBED_PENDING, EMBED_READY
from apps.api.kb.service import LiveChunk, chunk_text
from apps.api.retrieval.pgvector import PgVectorRetriever
from apps.api.teach.facts import FACTS_SOURCE_NAME
from apps.api.worker import in_call_knowledge
from apps.workers import kb_embeddings
from sqlalchemy import text
from tests.kb_workflow_test import _tenant_with_published_agent
from whyb_shared.retrieval import RetrievalRequest

_MACHINES = (
    "Split air conditioner",
    "Window air conditioner",
    "Front load washing machine",
    "Top load washing machine",
    "Single door refrigerator",
    "Double door refrigerator",
    "Microwave oven",
    "Water purifier",
    "Storage geyser",
    "Instant geyser",
)
_ROWS = (
    "Visit charge",
    "General service",
    "Deep cleaning",
    "Installation",
    "Removal",
    "Motor replacement",
    "Yearly contract",
)


def _price(machine: int, row: int) -> str:
    return f"Rs {200 + machine * 100 + row * 11}"


def _rates(*, blank_lines: bool) -> str:
    """The list as its owner types it, or as a PDF gives it: no blank line anywhere."""
    gap = "\n\n" if blank_lines else "\n"
    return gap.join(
        name + gap + "\n".join(f"{row}: {_price(m, r)}" for r, row in enumerate(_ROWS))
        for m, name in enumerate(_MACHINES)
    )


def _live(source: str, body: str) -> list[LiveChunk]:
    return [LiveChunk(source, c, None, datetime.now(UTC)) for c in chunk_text(body)]


async def _publish(tenant_id: uuid.UUID, name: str, body: str) -> uuid.UUID:
    async with tenant_session(tenant_id) as session:
        submitted = await kb_service.submit_source(
            session, tenant_id=tenant_id, name=name, body=body
        )
        source_id = uuid.UUID(str(submitted["id"]))
        await kb_service.approve_source(session, source_id=source_id, approved_by=None)
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
    return source_id


async def _tenant() -> uuid.UUID:
    tenant_id, _agent = await _tenant_with_published_agent()
    return uuid.UUID(str(tenant_id))


# --- reading the headings ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("passages", "under"),
    [
        (["Refunds\n\nNo refund after 7 days.", "A bill is needed."], [None, "Refunds"]),
        (["Split AC\nVisit: Rs 300", "Gas: Rs 3\nWindow AC\nVisit: Rs 4", "Gas: Rs 5"],
         [None, "Split AC", "Window AC"]),
        (["1 BHK\n\nRent: Rs 10,000", "2 BHK\n\nRent: Rs 15,000", "Deposit: Rs 30,000"],
         [None, None, "2 BHK"]),
        # A heading that comes back under each branch is inside the branch.
        (["Lake Road branch\n\nTimings\n\n9 to 5.", "Lunch 1 to 2.", "Hill Road branch\n\n"
          "Timings\n\n10 to 6.", "Lunch 2 to 3."],
         [None, "Lake Road branch, Timings", None, "Hill Road branch, Timings"]),
        (["Do you deliver?\nYes.", "Is there a fee?\nNo.", "Ask us first."],
         [None, None, "Is there a fee?"]),
        # Names in a list title nothing, and nor does a sentence a PDF broke across lines.
        (["Hair spa\n\nFacial\n\nThreading\n\nWaxing", "We accept UPI."], [None, None]),
        (["The desk is open from\nMonday and the staff\nDoctor Rao will see you\non time.",
          "Come early."], [None, None]),
    ],
)  # fmt: skip
def test_the_heading_a_passage_goes_on_under(passages: list[str], under: list[str | None]) -> None:
    assert [p.under for p in read(passages)] == under


# --- what an agent knows by heart -------------------------------------------------------


@pytest.mark.parametrize("blank_lines", [True, False])
def test_every_price_an_agent_carries_says_what_it_is_the_price_of(blank_lines: bool) -> None:
    listed = _live("Repair rates", _rates(blank_lines=blank_lines))
    carried = [c.text for c in candidates_of(listed)]
    for m, machine in enumerate(_MACHINES):
        for r, row in enumerate(_ROWS):
            [line] = [c for c in carried if f"{row}: {_price(m, r)}" in c]
            before = line[: line.index(f"{row}: {_price(m, r)}")]
            named = [name for name in _MACHINES if name in before]
            assert named and before.rindex(machine) == max(before.rindex(n) for n in named), line


def test_the_same_line_under_two_headings_is_two_facts() -> None:
    carried = candidates_of(_live("Rates", "Split AC\n\nVisit: Rs 300\n\nGeyser\n\nVisit: Rs 300"))
    assert [c.text for c in carried] == ["Split AC: Visit: Rs 300", "Geyser: Visit: Rs 300"]
    keys = search_keys(_live("Rates", "Split AC\n\nVisit: Rs 300"))
    assert keys["Split AC: Visit: Rs 300"].headings == "Rates Split AC"


def test_an_answer_keeps_its_question() -> None:
    asked = "Do you deliver on Sunday?\n\nYes, before noon.\n\nIs there a fee?\n\nNo."
    assert [c.text for c in candidates_of(_live("Common questions", asked))] == [
        "Common questions, Do you deliver on Sunday? Yes, before noon.",
        "Common questions, Is there a fee? No.",
    ]


def test_a_short_fact_is_a_fact_and_a_list_of_names_is_carried() -> None:
    taught = _live(FACTS_SOURCE_NAME, "Free parking available\n\nWe do home visits\n\nVisit: Rs 9")
    assert [c.text for c in candidates_of(taught)] == [
        "Free parking available",
        "We do home visits",
        "Visit: Rs 9",
    ]
    note = candidates_of(_live("Home visits", "We come to your house"))
    assert [c.text for c in note] == ["Home visits: We come to your house"]
    offered = "What we do\n\nHair spa\n\nFacial\n\nThreading\n\nWe accept UPI and cards."
    [listed, paid] = [c.text for c in candidates_of(_live("Salon", offered))]
    assert listed == "Salon: What we do. Hair spa. Facial. Threading"
    assert paid == "Salon: We accept UPI and cards."


def test_a_sentence_broken_at_the_edge_of_a_page_is_one_sentence() -> None:
    page = (
        "The visit charge is returned only when the machine\n"
        "Cannot be repaired by our engineer on the same day\n"
        "or the next one. Bills are needed.\nCash: yes\nCards: no"
    )
    said = flat(page)
    assert "the machine Cannot be repaired by our engineer on the same day or the next" in said
    assert said.endswith("Bills are needed. Cash: yes. Cards: no")


# --- the search -------------------------------------------------------------------------


async def _asked(tenant_id: uuid.UUID, question: str, k: int = 4) -> list[str]:
    async with tenant_session(tenant_id) as session:
        found = await PgVectorRetriever(session, words_only=True).retrieve(
            RetrievalRequest(tenant_id=tenant_id, question=question, k=k, tier="t3")
        )
    return [p.text for p in found.passages]


@pytest.mark.parametrize("blank_lines", [True, False])
async def test_a_price_found_by_its_heading_says_whose_price_it_is(blank_lines: bool) -> None:
    """Answerable: a passage that holds the price after the machine it is the price of."""
    tenant_id = await _tenant()
    await _publish(tenant_id, "Repair rates", _rates(blank_lines=blank_lines))
    answerable = 0
    asked = [(m, r) for m in range(len(_MACHINES)) for r in range(len(_ROWS))]
    for m, r in asked:
        wanted = f"{_ROWS[r]}: {_price(m, r)}"
        found = await _asked(tenant_id, f"What is the {_ROWS[r]} for a {_MACHINES[m]}?", k=4)
        for passage in found:
            before = passage.partition(wanted)[0] if wanted in passage else ""
            last = max(_MACHINES, key=before.rfind)
            if before.rfind(_MACHINES[m]) >= 0 and last == _MACHINES[m]:
                answerable += 1
                break
    assert answerable == len(asked), f"{answerable}/{len(asked)}"


async def test_what_was_published_before_headings_were_kept_gets_them() -> None:
    tenant_id = await _tenant()
    source_id = await _publish(tenant_id, "Repair rates", _rates(blank_lines=False))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE kb_documents SET meta = NULL WHERE source_id = :s"), {"s": source_id}
        )
        await session.execute(
            text(
                "UPDATE kb_chunks c SET tsv = to_tsvector('english', d.content || ' ' || d.title),"
                " embed_state = :r FROM kb_documents d WHERE d.id = c.document_id"
            ),
            {"r": EMBED_READY},
        )
    async with tenant_session(tenant_id) as session:
        assert await kb_service.refresh_projection_keys(session, tenant_id=tenant_id, limit=50) > 0
        assert await kb_service.refresh_projection_keys(session, tenant_id=tenant_id, limit=50) == 0
        rows = (
            await session.execute(
                text(
                    "SELECT d.meta->>'heading', c.embed_state FROM kb_documents d "
                    "JOIN kb_chunks c ON c.document_id = d.id WHERE d.source_id = :s"
                ),
                {"s": source_id},
            )
        ).all()
        claimed = (
            await session.execute(
                text(kb_embeddings._CLAIM_SQL.replace("d.gloss_state <> 'pending'", "true")),
                {
                    "model": kb_embeddings.EMBEDDING_MODEL,
                    "dim": kb_embeddings.EMBEDDING_DIMS,
                    "set_aside": [],
                    "limit": 50,
                },
            )
        ).all()
    headed = [r for r in rows if r[0]]
    assert headed and all(state == EMBED_PENDING for _heading, state in headed)
    assert {f"Repair rates, {h}" for h, _state in headed} <= {r[3] for r in claimed}


async def test_the_lines_of_a_passage_stay_apart_when_an_agent_is_handed_them() -> None:
    tenant_id = await _tenant()
    await _publish(tenant_id, "Rates", "Water wash: Rs 100\nPuncture repair: Rs 60")
    answer = await in_call_knowledge.search_knowledge(
        tenant_id=tenant_id, question="What does a puncture repair cost?"
    )
    assert answer["facts"] == "Rates: Water wash: Rs 100. Puncture repair: Rs 60"
