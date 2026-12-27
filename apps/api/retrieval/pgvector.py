"""T3 — hybrid retrieval over `kb_chunks` in the Postgres we already run (D-502).

WHAT THIS SERVES. The dashboard copilot, CRM semantic search, and the search an agent makes on a
call. The call buys the question's vector itself and runs a second search on the words alone,
because a caller hears the wait (`worker/in_call_knowledge.py`). Nothing here is imported by
voice-runtime, and `tests/kb_tiers_test.py` pins its routes so none appears there by accident.

--------------------------------------------------------------------------------
THE QUERY: ONE STATEMENT, TWO ARMS, RECIPROCAL RANK FUSION
--------------------------------------------------------------------------------
A dense arm (`embedding <=> $q`, cosine) and a sparse arm (the words, by idf), each to
`_ARM_DEPTH`, fused by RRF at `k = 60` and cut to the caller's `k`. One statement and one
round trip, which is the shape the bake-off measured (§2.1) — so the numbers in that
document describe THIS query rather than a relative of it.

**RRF RATHER THAN A WEIGHTED SCORE BLEND, and the reason is that the two arms are not
commensurable.** Cosine distance and a sum of idf are different quantities on different
scales with different distributions; any weighted sum of them has two magic constants that
have never been tuned on this corpus and would silently favour one arm as the corpus grows.
RRF reads only the RANK each arm assigned, so it needs no normalisation and no tuning.
`k = 60` is Cormack/Clarke/Buettcher (SIGIR 2009) and every mainstream default, and it is
the constant the bake-off's own harness used.

**THE SPARSE ARM IS WHY THIS IS HYBRID AND NOT "SEMANTIC SEARCH".** Dense-only retrieval
misses exact tokens — a price, a phone extension, a drug name, a scheme called
"Aarogyasri" — because an embedding of a rare proper noun is not close to an embedding of a
question about it. The sparse arm carries the chunk's ENGLISH GLOSS as well as its original
text (D-489), which is the whole reason a Tenglish question can reach a Telugu-script chunk
at all.

**AN UNEMBEDDED CHUNK STILL ANSWERS.** `embedding IS NULL` until the sweep reaches it, so
the dense arm simply has fewer rows to rank and the sparse arm answers alone. That is a
weaker result and never a wrong one, and it is what lets publishing be independent of a
provider being up.

--------------------------------------------------------------------------------
HOW RLS AND THE INDEX INTERACT — THE FINDING THAT MADE pgvector VIABLE
--------------------------------------------------------------------------------
Every query here runs inside the CALLER's tenant session, so `kb_chunks`' FORCEd
`tenant_isolation` policy is applied by the planner as an extra qualification. RLS therefore
makes every vector query a FILTERED vector query, which is normally pgvector's weak spot:
before 0.8.0 an HNSW scan walks the graph and the filter is applied to whatever the walk
produced, so a scoped query can silently return fewer rows than asked for.

**It cannot happen here, because the graph is never walked.** `scope` is read by both arms and by
the final join, so Postgres materialises it: one read of the tenant's rows through the
`(tenant_id, ...)` btree, then an EXACT distance to each. pgvector's own advice for a filter that
keeps a small share of the table is this ("exact nearest neighbor search, which provides perfect
recall"; README, "Filtering"), and it holds whatever version the server has, so neither
`hnsw.ef_search` nor `hnsw.iterative_scan` is set: they would tune an index this statement does
not use.

THE COST IS THE TENANT'S OWN SIZE, not the table's. Measured 27 Dec 2026 with 200 clients and
32,000 passages in the table: 150 passages 5 ms at the median and 8 ms at the 95th percentile,
2,000 passages 54 and 94 ms, inside the 0.9 s a caller is kept
(`worker/in_call_knowledge.FULL_SEARCH_S`). A client of tens of thousands of passages is where
an approximate index would begin to pay for the answers it misses.

--------------------------------------------------------------------------------
HARD RULES
--------------------------------------------------------------------------------
Rule 1: the statement runs under the caller's RLS session AND re-states `tenant_id` as a
predicate — belt over braces, defending the one mistake RLS cannot see, a caller passing
tenant A's id on tenant B's session. Rule 6: no question, no passage and no chunk text ever
reaches a log line; ids, counts and our own vocabulary only. Rule 7: the question's
embedding is metered before it can be forgotten, and is not bought at all unless its price
is billable.
"""

from __future__ import annotations

import time
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.retrieval import (
    Passage,
    Provenance,
    RetrievalCapabilities,
    RetrievalRequest,
    RetrievalResult,
)

from apps.api.core.logging import get_logger
from apps.api.kb.models import EMBED_READY
from apps.api.retrieval.capabilities import require_tier
from apps.api.retrieval.embedding import (
    ASSIST_FEATURE_KB_SEARCH,
    EMBEDDING_DIMS,
    EMBEDDING_MODEL,
    QuestionVector,
    embed_question,
    vector_literal,
)
from apps.api.retrieval.query_terms import content, expanded, native

log = get_logger(__name__)

#: OUR name for this implementation. A metric label and a log field, never shown to a client
#: (hard rule 2's reasoning applied to the store).
PROVIDER_NAME: Final = "pgvector"

#: How deep each arm ranks before fusion. Twenty is the bake-off harness's depth, so the
#: measured latency describes this query; it is also comfortably more than any `k` the port
#: admits (`RetrievalRequest.k` is capped at 20), which is what gives RRF something to fuse
#: rather than two lists that are already the answer.
_ARM_DEPTH: Final = 20

#: RRF's smoothing constant. Cormack, Clarke and Buettcher, SIGIR 2009 — the value every
#: mainstream implementation uses, and the one the bake-off measured with. It damps the
#: difference between rank 1 and rank 2 so a single arm cannot dominate the fusion.
_RRF_K: Final = 60

#: What a word of the widening (`query_terms`) counts for beside one the caller said.
_WIDENED_WEIGHT: Final = 0.3

#: The text-search configuration. It MUST equal migration `dc1aaeeeff02.TS_CONFIG`: a
#: `tsvector` stored under one configuration and a `tsquery` built under another do not
#: match, and the symptom is an empty sparse arm rather than an error. Spelled here as a
#: constant so the two are greppable together.
TS_CONFIG: Final = "english"

#: THE ONE STATEMENT. Read it as: scope, then two arms over the scope, then fusion.
#:
#: `scope` is a CTE rather than a repeated predicate so the tenancy filter is written ONCE,
#: Postgres reads the rows once and exactly (module docstring), and both arms provably see the
#: same rows — the alternative is two WHERE clauses that can
#: drift, on the predicate that is hard rule 1.
#:
#: The dense arm is skipped entirely when no question vector was bought (`:qvec IS NULL`),
#: which is what makes the sparse-only degradation a data path rather than a second query.
#:
#: The scope is the TENANT and nothing narrower: knowledge is the client's and every agent
#: answers from all of it (D-689), so `RetrievalRequest.agent_id` does not narrow this tier.
#:
#: The dense arm reads only vectors made by the model that made the question vector, at its
#: width (`embed_model = :model AND embed_dim = :dim`): while the sweep re-embeds after a
#: model change, an old model's vector beside a new one gives a cosine distance with no
#: meaning. Those chunks answer from the sparse arm until their new vector lands.
_SEARCH_SQL: Final = f"""
WITH scope AS (
  SELECT c.id, c.document_id, c.source_id, c.embedding, c.embed_model, c.embed_dim, c.tsv
  FROM kb_chunks c
  WHERE c.tenant_id = :tid
    AND c.is_active
),
dense AS (
  SELECT id, row_number() OVER (ORDER BY embedding <=> CAST(:qvec AS vector)) AS rnk,
         embedding <=> CAST(:qvec AS vector) AS distance
  FROM scope
  WHERE CAST(:qvec AS vector) IS NOT NULL AND embedding IS NOT NULL
    AND embed_model = :model AND embed_dim = :dim
  ORDER BY embedding <=> CAST(:qvec AS vector)
  LIMIT {_ARM_DEPTH}
),
asked AS (
  -- The question's words, and the English its Indian-language words stand for
  -- (`query_terms`), which counts for less: "zip entha" finds the zip passage before every
  -- one that merely mentions a price.
  SELECT lexeme, bool_or(own) AS own
  FROM (SELECT lexeme, true AS own FROM unnest(to_tsvector('{TS_CONFIG}', :question))
        UNION ALL
        SELECT lexeme, false FROM unnest(to_tsvector('{TS_CONFIG}', :expanded))) words
  GROUP BY lexeme
),
held AS (
  -- ANY of the words matches: asking for all of them found nothing for a natural question
  -- carrying one word the chunk does not.
  SELECT s.id, s.document_id, a.lexeme
  FROM scope s CROSS JOIN LATERAL unnest(tsvector_to_array(s.tsv)) AS chunk(lexeme)
  JOIN asked a ON a.lexeme = chunk.lexeme
),
weighed AS (
  -- BM25's idf: a word few of the client's passages hold says which one is meant, and a word
  -- they all hold says nothing. Postgres' own `ts_rank` reads one passage at a time and cannot
  -- know that.
  SELECT a.lexeme, a.own,
         (CASE WHEN a.own THEN 1.0 ELSE {_WIDENED_WEIGHT} END)
           * ln(1 + (n.passages - coalesce(h.passages, 0) + 0.5) / (coalesce(h.passages, 0) + 0.5))
           AS weight
  FROM asked a
  CROSS JOIN (SELECT count(*) AS passages FROM scope) n
  LEFT JOIN (SELECT lexeme, count(*) AS passages FROM held GROUP BY lexeme) h USING (lexeme)
),
matched AS (
  SELECT h.id, h.document_id, sum(w.weight) AS weight
  FROM held h JOIN weighed w USING (lexeme) GROUP BY h.id, h.document_id
),
sparse AS (
  -- Of two that match alike, the newer first (a uuid7 begins with its time): last year's
  -- price list may still be live beside this year's.
  SELECT id, row_number() OVER (ORDER BY weight DESC, document_id DESC) AS rnk,
         least(1.0, weight / (SELECT coalesce(sum(weight) FILTER (WHERE own), sum(weight))
                              FROM weighed)) AS share
  FROM matched
  ORDER BY weight DESC, document_id DESC
  LIMIT {_ARM_DEPTH}
),
fused AS (
  -- A passage found by words counts for as much of the question as its words cover. A Telugu
  -- question over English knowledge shares a digit or a brand name with some passage or other,
  -- and at full weight that passage outranked the one the meaning had found.
  SELECT id, sum(part) AS score, min(by_words) AS by_words
  FROM (SELECT id, 1.0 / ({_RRF_K} + rnk) AS part, NULL AS by_words FROM dense
        UNION ALL
        SELECT id, share / ({_RRF_K} + rnk), rnk FROM sparse) arms
  GROUP BY id
)
SELECT d.content, s.name, c.source_id, f.score, (SELECT min(distance) FROM dense),
       d.meta->>'heading'
FROM fused f
JOIN scope c ON c.id = f.id
JOIN kb_documents d ON d.id = c.document_id
JOIN kb_sources s ON s.id = c.source_id
ORDER BY f.score DESC, f.by_words, d.id DESC
LIMIT :k
"""

#: The invalidation stamp. `count(*)` of live chunks plus the highest live source version in
#: scope, plus how many of them are embedded — the third term because a chunk gaining its
#: vector CHANGES what the same question returns while neither of the first two moves, and a
#: cache that could not see that would keep serving the sparse-only answer for its whole TTL
#: after the sweep landed.
#:
#: **THE FOURTH TERM IS THE SAME ARGUMENT ONE COLUMN OVER, AND IT GENERALISES THE THIRD.** A
#: chunk gaining its English GLOSS re-keys its `tsv` (`kb.service.refresh_projection_keys`)
#: and so changes what a cross-script question returns, while the count, the version and the
#: embedded tally all stand still — the exact defect the third term was added for, on the
#: arm that fires when the dense one cannot. `max(updated_at)` rather than a fourth
#: FILTERed count because it is a property of the TABLE rather than of one feature: every
#: writer of this projection stamps it, so the next column somebody derives here cannot
#: reintroduce this bug. No join, so the measured cost of the epoch read does not move.
_EPOCH_SQL: Final = f"""
SELECT count(*), coalesce(max(c.version), 0),
       count(*) FILTER (WHERE c.embed_state = '{EMBED_READY}'),
       coalesce(extract(epoch FROM max(c.updated_at)) * 1000000, 0)
FROM kb_chunks c
WHERE c.tenant_id = :tid AND c.is_active
"""


class PgVectorRetriever:
    """The T3 adapter. Constructed with the caller's tenant-scoped session.

    Holding the session rather than taking one per call is the port's shape and the reason
    it survives a managed vendor: that adapter is constructed with a client instead, and
    neither leaks into `RetrievalRequest`. It also means the RLS context is the CALLER's —
    this class never opens a session of its own and so can never widen the tenancy of the
    code that used it.
    """

    name = PROVIDER_NAME

    #: What this adapter can do, declared rather than discovered (the port's rule).
    #:
    #: `hybrid_search` is TRUE and it is earned: a dense arm and a sparse arm are fused, in
    #: this port's own vocabulary. `compiled_facts` is FALSE — T0 is a different corpus and
    #: `KnowledgeRetriever` is what puts the two together. `reranking` is FALSE: no
    #: cross-encoder exists here and declaring one we do not have is the exact thing
    #: `RetrievalCapabilities` was introduced to forbid.
    #:
    #: `per_tenant_namespace` is TRUE for the strongest available reason — a FORCEd RLS
    #: policy, so a query that forgets the tenant returns zero rows rather than a
    #: neighbour's. `deletion_proof` is TRUE because there is no second copy to prove
    #: anything about: `kb_chunks` CASCADEs from `kb_documents`, which retention genuinely
    #: DELETEs (`workers/retention._KB_EXPIRE_SQL`).
    capabilities = RetrievalCapabilities(
        compiled_facts=False,
        semantic_search=True,
        hybrid_search=True,
        reranking=False,
        per_tenant_namespace=True,
        deletion_proof=True,
        # Equal to the request model's own ceiling by intent: a `k` this adapter would have
        # to clamp is a `k` the port should have refused, and clamping silently is the
        # no-op the port forbids.
        max_k=20,
    )

    def __init__(
        self,
        session: AsyncSession,
        *,
        words_only: bool = False,
        asked: QuestionVector | None = None,
        also: str = "",
    ) -> None:
        """What the in-call search does differently (`worker/in_call_knowledge`):

        * `words_only` asks no model for the question's meaning and ranks on its words alone:
          weaker, free, and answered in the time of one indexed read;
        * `asked` is the question's vector, bought already;
        * `also` is the caller's own words for what the question asks in English. They and the
          Indian-language words for the question's English ones (`query_terms.native`) find a
          passage written in the caller's language before it has its English line."""
        self._session = session
        self._words_only = words_only
        self._asked = asked
        self._also = also
        self._meaning_lost = False
        #: How far the nearest passage was from the question, 0 for the same; None when meaning
        #: was not searched. Logged, to choose a cut-off from real questions.
        self.best_distance: float | None = None

    async def _question_vector(self, request: RetrievalRequest) -> list[float] | None:
        """The question as a vector, metered under this surface's own feature name.

        `retrieval/embedding.embed_question` is the one implementation for every search
        surface, and this method is now the thin place where THIS surface names itself. The
        price gate, the leg, the metering and the width check moved there when a second and
        third surface needed the identical four steps — three copies would have been three
        places to get hard rule 7 right. What is unchanged is the contract this adapter
        depends on: None on every failure, so the dense arm is skipped and the sparse arm
        still answers the client's own approved words.
        """
        found = self._asked or await embed_question(
            self._session,
            tenant_id=request.tenant_id,
            question=request.question,
            feature=ASSIST_FEATURE_KB_SEARCH,
        )
        self._meaning_lost = found.failed
        return found.vector

    async def retrieve(self, request: RetrievalRequest) -> RetrievalResult:
        """Hybrid RRF over this tenant's published chunks.

        A tier this adapter cannot serve refuses BY NAME first, before a row is read —
        unless the caller opted into degrading, in which case the result says which
        capability was missing and the caller must surface it.
        """
        started = time.perf_counter()
        missing = self.capabilities.serves(request.tier)
        if missing is not None and not request.allow_degrade:
            require_tier(request.tier, provider=self)

        vector = None if self._words_only else await self._question_vector(request)
        widened = expanded(f"{request.question} {self._also}")
        if self._words_only or self._asked is not None:
            widened = " ".join([widened, *native(request.question)])
        rows = (
            await self._session.execute(
                text(_SEARCH_SQL),
                {
                    "tid": request.tenant_id,
                    # The dense arm embeds the question as asked. The sparse arm ranks on its
                    # content words and may also match the English its Indian-language words
                    # stand for (`query_terms`).
                    "question": content(f"{request.question} {self._also}"),
                    "expanded": widened,
                    # The bracketed text form the `vector` type accepts —
                    # `embedding.vector_literal`, spelled once for every adapter that
                    # passes a question vector into a `text()` statement.
                    "qvec": vector_literal(vector),
                    "model": EMBEDDING_MODEL,
                    "dim": EMBEDDING_DIMS,
                    "k": request.k,
                },
            )
        ).all()

        passages = tuple(
            Passage(
                # The second half of a long list says what it is a list of.
                text=(f"{row[5]}\n{row[0]}" if row[5] else str(row[0]))[:4000],
                provenance=Provenance(
                    # The SOURCE's own name — what the client called this thing when they
                    # uploaded it, which is what makes a citation checkable by them. Bounded
                    # to the `Provenance.label` ceiling rather than assumed to fit.
                    label=str(row[1])[:200],
                    tier="t3",
                    # No agent: the passage is the TENANT's published knowledge, which every
                    # agent answers from (D-689).
                    source_id=UUID(str(row[2])),
                ),
                # The FUSED score. Comparable only within one result — the port says so, and
                # an RRF score is a sum of reciprocal ranks, not a similarity.
                score=float(row[3]),
            )
            for row in rows
        )
        self.best_distance = float(rows[0][4]) if rows and rows[0][4] is not None else None
        return RetrievalResult(
            passages=passages,
            partial=self._meaning_lost,
            requested_tier=request.tier,
            served_tier="t3",
            unmet_capability=missing,
            provider=self.name,
            elapsed_ms=(time.perf_counter() - started) * 1000.0,
        )

    async def knowledge_epoch(self, request: RetrievalRequest) -> str:
        """`<live chunks>:<max version>:<embedded>:<last write>` for this tenant and scope.

        A STAMP DERIVED FROM THE DATA, not an event, for the port's stated reason: a cache
        invalidated by a publish HOOK is correct only while every writer remembers to call
        it, and the failure is silent and lands as a stale answer. All four terms are
        needed — a republish moves the version, an archive or a new source moves the count,
        the sweep landing a vector moves neither while changing every answer, and a late
        English gloss re-keying `tsv` moves none of the first three while changing what
        every cross-script question returns.

        The last term is the projection's own `max(updated_at)`, in microseconds so the
        stamp stays a string of integers. THE COST, STATED: it is a clock, not content, so
        FLOWS §7's rollback — which flips `is_active` back and stamps the rows — lands on a
        NEW key rather than re-exposing the entries computed from the identical corpus, the
        property `compiled_facts.knowledge_epoch` argues for its own stamp. That buys a
        miss and a recompute, never a wrong answer, and the three content terms stay in
        front of it so the common cases still key on content.
        """
        row = (await self._session.execute(text(_EPOCH_SQL), {"tid": request.tenant_id})).first()
        if row is None:  # pragma: no cover - an aggregate always returns one row
            return "0:0:0:0"
        return f"{int(row[0])}:{int(row[1])}:{int(row[2])}:{int(row[3])}"


__all__ = ["PROVIDER_NAME", "TS_CONFIG", "PgVectorRetriever"]
