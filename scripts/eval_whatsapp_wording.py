"""Measure the AI that writes clients' WhatsApp messages, on the real model (D-1162).

    python -m scripts.eval_whatsapp_wording                 # lists the cases, asks nothing
    python -m scripts.eval_whatsapp_wording --live --spend  # asks our model, prints every answer
    ... --cases tidy_te,fix_advert --repeat 3

On the VPS, where our Gemini key is:

    sudo -u whyb bash -lc 'cd /var/www/whyb && docker compose -p whyb -f compose.prod.yml \
      exec -T workers python -m scripts.eval_whatsapp_wording --live --spend --repeat 3'

Each case (`scripts/fixtures/whatsapp_wording.json`) is what one owner would ask: a business, a
message as they might really type it, and what must be true of the answer. It goes through the
product's own `workers/whatsapp_wording.compose`, both checks and all, so a case passes only when
the owner would have been shown a right message. `must` and `never` are words or numbers read from
the answer; `same` asks that a message already right comes back unchanged. What no code can judge,
whether the Telugu sounds like a person, is why every answer is printed: a native reader goes
through them.

`--ready-made` also writes our ready-made messages for two made-up businesses, as happens when a
client connects, and prints them: they go to Meta without the owner reading them.

It refuses unless our Gemini can answer here, and names the model that did. The first run (20 Dec
2026) had not loaded the attested prices, so the standby answered and was measured in its place.

Every text is written for the fixture; no client's words are in it. It spends on our key, so it
refuses without `--spend`. Nothing is metered to an account. Exit 1 when a case fails.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final
from uuid import uuid4

CASES: Final = Path(__file__).resolve().parent / "fixtures" / "whatsapp_wording.json"


@dataclass(frozen=True)
class Case:
    id: str
    business: str
    ask: dict[str, Any]
    must: tuple[str, ...] = ()
    never: tuple[str, ...] = ()
    same: bool = False


@dataclass
class Result:
    case: str
    faults: list[str] = field(default_factory=list)
    shown: str = ""
    doubts: list[str] = field(default_factory=list)


def load(path: Path = CASES) -> list[Case]:
    return [
        Case(
            id=raw["id"],
            business=raw["business"],
            ask=raw["ask"],
            must=tuple(raw.get("must", ())),
            never=tuple(raw.get("never", ())),
            same=bool(raw.get("same", False)),
        )
        for raw in json.loads(path.read_text(encoding="utf-8"))
    ]


def score(case: Case, text: str) -> list[str]:
    """What the answer got wrong, by the case's own list."""
    plain = " ".join(text.split()).casefold()
    faults = [f"missing: {w}" for w in case.must if w.casefold() not in plain]
    faults += [f"must not say: {w}" for w in case.never if w.casefold() in plain]
    if "**" in text:
        faults.append("two stars, which WhatsApp shows as they are")
    if case.same and plain != " ".join(str(case.ask["message"]).split()).casefold():
        faults.append("changed a message that was already right")
    return faults


async def run(case: Case, desk: Any) -> Result:
    from apps.api.core.errors import ProblemError
    from apps.api.whatsapp.wording import WordingIn
    from apps.workers.whatsapp_wording import compose

    ask = WordingIn.model_validate({**case.ask, "account_id": str(uuid4())})
    try:
        written, doubts = await compose(desk, ask, business=case.business)
    except ProblemError as refused:
        return Result(case.id, [f"no message: {refused.code}"])
    return Result(case.id, score(case, written.text), written.text, doubts)


#: Two businesses whose ready-made messages are written by `--ready-made`.
BUSINESSES: Final = (
    "Sunrise Dental, a dental clinic in Vijayawada. Patients book a visit by phone. Open 10 am to "
    "8 pm, Monday to Saturday.",
    "Lakshmi Traders, a rice shop in Guntur. Customers order by phone and collect from the shop or "
    "have it delivered in town.",
)


async def prepare() -> Any:
    """Our Gemini as the workers hold it: the console's settings, attested prices and data use."""
    from apps.api.core.platform_config import refresh
    from apps.api.ops.pricing_snapshot import install_pricing_readers, refresh_pricing_snapshot
    from apps.workers.whatsapp_wording import writer_leg

    await refresh(force=True)
    install_pricing_readers()
    await refresh_pricing_snapshot()
    return writer_leg()


async def ready_made(desk: Any) -> None:
    from apps.api.whatsapp.templates import STANDARD
    from apps.workers.whatsapp_wording import ready_made as write

    owed = [(t, language) for t in STANDARD if t.reworded for language in t.bodies]
    for business in BUSINESSES:
        words = await write(desk, owed, business=business)
        print(f"\n=== {business}\n{len(words)} of {len(owed)} written; the rest keep our words")
        for (purpose, language), (title, body) in words.items():
            print(f"\n  {purpose} {language}")
            print("  | " + "\n".join(p for p in (title, body) if p).replace("\n", "\n  | "))


async def live(cases: list[Case], repeat: int, *, also_ready_made: bool) -> int:
    from apps.api.core.settings import get_settings
    from apps.workers.whatsapp_wording import Desk

    leg = await prepare()
    if not leg.serves_dashboard or not get_settings().gemini_api_key:
        print(f"Our Gemini cannot answer here: {leg.blocked_reason or 'no key'}", file=sys.stderr)
        return 2
    print(f"Answered by {leg.model}")
    desk = Desk(tenant_id=uuid4(), tenant_leg=leg, exhausted=False, metered=False)
    if also_ready_made:
        await ready_made(desk)
    passed = asked = 0
    for case in cases:
        for _ in range(repeat):
            result = await run(case, desk)
            asked += 1
            passed += not result.faults
            print(f"\n{'PASS' if not result.faults else 'FAIL'}  {result.case}")
            for fault in result.faults:
                print(f"  ! {fault}")
            for doubt in result.doubts:
                print(f"  ? told the owner to check: {doubt}")
            print("  | " + result.shown.replace("\n", "\n  | "))
    print(f"\n{passed} of {asked} right")
    return 0 if passed == asked else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Measure the WhatsApp message writer.")
    parser.add_argument("--live", action="store_true", help="ask the model")
    parser.add_argument("--spend", action="store_true", help="allow --live to spend on our key")
    parser.add_argument("--cases", default="", help="case ids, comma separated")
    parser.add_argument("--ready-made", action="store_true", help="and our ready-made messages")
    parser.add_argument("--repeat", type=int, default=1, help="times each case is asked")
    args = parser.parse_args()
    wanted = {c for c in args.cases.split(",") if c}
    cases = [c for c in load() if not wanted or c.id in wanted]
    if not args.live:
        for case in cases:
            print(f"{case.id}: {case.ask['ask']} in {case.ask['language']}")
        return 0
    if not args.spend:
        print("--live asks the model on our key; add --spend.", file=sys.stderr)
        return 2
    return asyncio.run(live(cases, max(1, args.repeat), also_ready_made=args.ready_made))


if __name__ == "__main__":
    sys.exit(main())
