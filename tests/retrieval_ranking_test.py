"""Which passage comes first when a question is searched by its words alone.

That is what answers a call when the account has Pip off, and whenever the search by meaning is
late. Two labelled sets of 24 facts each (`tests/fixtures/*_gloss_corpus.json`, invented
businesses) are published together as one client's English knowledge and asked in English and in
romanised Telugu and Hindi, the way speech-to-text writes them.
"""

from __future__ import annotations

import json
import pathlib
import uuid
from typing import Any

from apps.api.db.session import tenant_session
from apps.api.kb import service as kb_service
from apps.api.retrieval.embedding import (
    EMBEDDING_DIMS,
    EMBEDDING_MODEL,
    QuestionVector,
    vector_literal,
)
from apps.api.retrieval.pgvector import PgVectorRetriever
from sqlalchemy import text
from tests.kb_workflow_test import _tenant_with_published_agent
from whyb_shared.retrieval import RetrievalRequest

_FIXTURES = pathlib.Path(__file__).parent / "fixtures"

#: recall@1 and recall@3 by form, one question below what was measured on 27 Dec 2026. Raise,
#: never lower. In brackets, `ts_rank_cd`, which ranking by rarity replaced:
#:   English           0.85 / 0.96   (0.75 / 0.90)
#:   romanised Telugu  0.75 / 0.83   (0.62 / 0.79)
#:   romanised Hindi   0.88 / 1.00   (0.83 / 0.92)
FLOORS = {"en": (0.83, 0.93), "te_roman": (0.70, 0.79), "hi_roman": (0.83, 0.95)}


async def _tenant() -> uuid.UUID:
    tenant_id, _agent = await _tenant_with_published_agent()
    return uuid.UUID(str(tenant_id))


async def _publish(tenant_id: uuid.UUID, name: str, body: str) -> uuid.UUID:
    async with tenant_session(tenant_id) as session:
        filed = await kb_service.submit_source(session, tenant_id=tenant_id, name=name, body=body)
        source_id = uuid.UUID(str(filed["id"]))
        await kb_service.approve_source(session, source_id=source_id, approved_by=None)
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
    return source_id


async def _found(
    tenant_id: uuid.UUID, question: str, *, asked: QuestionVector | None = None, k: int = 4
) -> list[str]:
    async with tenant_session(tenant_id) as session:
        store = PgVectorRetriever(session, words_only=asked is None, asked=asked)
        found = await store.retrieve(
            RetrievalRequest(tenant_id=tenant_id, question=question, k=k, tier="t3")
        )
    return [p.text for p in found.passages]


def _set(name: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = json.loads((_FIXTURES / name).read_text(encoding="utf-8"))
    return rows


async def test_the_words_alone_find_the_passage_that_answers() -> None:
    tenant_id = await _tenant()
    facts = [*_set("telugu_gloss_corpus.json"), *_set("hindi_gloss_corpus.json")]
    for n, fact in enumerate(facts):
        await _publish(tenant_id, f"Note {n}", fact["passage_en"])
    ranks: dict[str, list[int]] = {form: [] for form in FLOORS}
    for fact in facts:
        roman = "te_roman" if "query_tenglish" in fact else "hi_roman"
        for form, question in (
            ("en", fact["query_en"]),
            (roman, fact.get("query_tenglish") or fact["query_hinglish"]),
        ):
            found = await _found(tenant_id, question)
            hits = [n for n, t in enumerate(found, 1) if t == fact["passage_en"]]
            ranks[form].append(hits[0] if hits else 99)
    got = {
        form: (sum(r <= 1 for r in rs) / len(rs), sum(r <= 3 for r in rs) / len(rs))
        for form, rs in ranks.items()
    }
    for form, (first, third) in FLOORS.items():
        assert got[form][0] >= first and got[form][1] >= third, got


async def test_a_word_few_passages_hold_outranks_words_they_all_hold() -> None:
    tenant_id = await _tenant()
    for item in ("sofa", "carpet", "curtain", "mattress"):
        words = f"We clean every {item} at your home. Home cleaning of a {item} is charged at home."
        await _publish(tenant_id, f"About {item} care", words)
    await _publish(tenant_id, "Chimney", "A chimney is cleaned once in six months.")
    [first, *_rest] = await _found(tenant_id, "Do you clean at home, cleaning a chimney at home?")
    assert "chimney" in first


async def test_of_two_passages_that_answer_alike_the_newer_comes_first() -> None:
    """An owner sends this year's list under a new name and leaves last year's live."""
    tenant_id = await _tenant()
    for year, price in (("one", 300), ("two", 350), ("three", 400), ("four", 450)):
        await _publish(tenant_id, f"List {year}", f"Haircut: Rs {price}")
    found = await _found(tenant_id, "How much is a haircut?")
    assert [t.rsplit(" ", 1)[1] for t in found] == ["450", "400", "350", "300"]


async def test_one_shared_word_does_not_outrank_what_the_meaning_found() -> None:
    """A question in one script over knowledge in another shares a stray word with some passage,
    and that one word took it past the passage that answers."""
    tenant_id = await _tenant()

    def toward(at: int) -> list[float]:
        """Further from the question the higher `at` is."""
        return [1.0, 0.1 * at, *([0.0] * (EMBEDDING_DIMS - 2))]

    bodies = ["We close at nine.", *(f"Shelf {n} holds paint." for n in range(12))]
    for at, body in enumerate([*bodies, "WhatsApp us your order."]):
        source_id = await _publish(tenant_id, f"Note {at}", body)
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE kb_chunks SET embedding = CAST(:v AS vector), embed_model = :m, "
                    "embed_dim = :d, embed_state = 'ready' WHERE source_id = :s"
                ),
                {
                    "v": vector_literal(toward(at)),
                    "m": EMBEDDING_MODEL,
                    "d": EMBEDDING_DIMS,
                    "s": source_id,
                },
            )
    question = "whatsapp zzqa zzqb zzqc zzqd zzqe"  # one word of six is the business's own
    found = await _found(tenant_id, question, asked=QuestionVector(vector=toward(0)))
    assert found[0] == "We close at nine."
