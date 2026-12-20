"""Does the agent hold a conversation, before and after a change to what it is told?

    python -m scripts.eval_conversation                                  # the cost of each arm
    python -m scripts.eval_conversation --silence --live --max-inr 30    # alone, and first
    python -m scripts.eval_conversation --live --arms before@0.3,now@0.3 --max-inr 400
    python -m scripts.eval_conversation --live --arms now@1 --max-inr 200
    python -m scripts.eval_conversation --report                         # every arm kept so far

AN ARM is a version at a wording temperature: `before` is what agents were told and what our loop
did at dff64d02f (20 Dec 2026), kept under scripts/fixtures/conversation/before; `now` is this tree.
Arms may be run one at a time: each is kept in `--keep` (the container's temporary folder, which a
deploy empties) and the report puts all that are there side by side.

`--silence` asks one thing only: told that it may say nothing, does the in-call model do so for
words that were not meant for it, and for no others? The silent path rests on that.

What is played, counted and judged: apps/workers/call_sim/conversation.py. It spends money on our
Google key, so it runs on the server and never in CI.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import tempfile
from collections.abc import Sequence
from decimal import Decimal
from pathlib import Path
from typing import Final

from apps.workers.call_sim import conversation as talk
from apps.workers.call_sim.simulate import Spend, call_ask, google_ask, price

CANNOT_RUN: Final = 2
KEEP: Final = Path(tempfile.gettempdir()) / "whyb-conversation"
ARMS: Final = "before@0.3,now@0.3,before@1,now@1"


def _rates(model: str) -> tuple[Decimal, Decimal]:
    from scripts.register_eval import price_for

    found = price_for(model)
    return found.input, found.output


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    p.add_argument("--live", action="store_true", help="ask the real model on our key")
    p.add_argument("--arms", default=ARMS, help=f"versions at a temperature (default {ARMS})")
    p.add_argument("--runs", type=int, default=3, help="playings of each moment, each business")
    p.add_argument("--about-runs", type=int, default=1, help="of each moment about the call itself")
    p.add_argument("--call-runs", type=int, default=2, help="whole calls of each caller; 0 none")
    p.add_argument("--max-inr", type=Decimal, default=Decimal(100), help="never spend past this")
    p.add_argument("--moments", default="", help="only these, comma-separated")
    p.add_argument("--silence", action="store_true", help="only: does it stay silent when it may?")
    p.add_argument("--show", action="store_true", help="print every conversation")
    p.add_argument("--keep", type=Path, default=KEEP, help="where each arm's results are kept")
    p.add_argument("--report", action="store_true", help="print the arms kept so far and stop")
    p.add_argument("--write-before", type=Path, help=argparse.SUPPRESS)
    return p


def _show(plan: talk.Plan, exchanges: Sequence[talk.Exchange], faults: Sequence[str]) -> None:
    what = plan.moment.key if plan.moment is not None else plan.caller.key
    print(f"\n[{plan.arm.name} {plan.business.key} {what}] {', '.join(faults) or 'no fault'}")
    for e in exchanges:
        print(f"  C ({e.kind}) {e.said}")
        print(f"  A {e.reply.text or '(nothing)'} {list(e.reply.tools) or ''}")


def _kept(directory: Path) -> list[talk.Results]:
    return [
        talk.Results.of(json.loads(path.read_text(encoding="utf-8")))
        for path in sorted(directory.glob("*@*.json"))
    ]


def _report(directory: Path) -> int:
    kept = _kept(directory)
    if not kept:
        print(f"No arm is kept in {directory}.", file=sys.stderr)
        return CANNOT_RUN
    print(talk.render(kept))
    return 0


async def _prepare(*, live: bool) -> tuple[str | None, str]:
    """The key and the in-call model; without `live`, the model alone and nothing read."""
    from scripts import register_eval

    if live:
        return await register_eval._prepare()
    from apps.api.core.settings import get_settings

    return None, get_settings().in_call_model_default


async def _silence(args: argparse.Namespace, arms: Sequence[talk.Arm]) -> int:
    key, model = await _prepare(live=args.live)
    rates = _rates(model)
    asked = [a for a in arms if a.version == "now"] or list(arms)
    versions = {a.version: talk.version(a.version) for a in asked}
    total = Decimal(0)
    for arm in asked:
        needs = talk.silence_cost(versions[arm.version], args.runs, rates)
        total += needs
        print(f"{arm.name}: 20 lines, {args.runs} times each, about ₹{needs:.0f} on {model}")
    if not args.live:
        return 0
    if (refused := _refused(key, total, args.max_inr)) is not None:
        return refused
    spend = Spend()
    for arm in asked:
        v = versions[arm.version]
        if not next(iter(v.parts.values())).mark:
            print(f"{arm.name} has no way to say nothing yet: it is told so for this test alone.")
        heard = await talk.silence(
            v,
            ask=call_ask(str(key), model, temperature=arm.temperature),
            spend=spend,
            model=model,
            runs=args.runs,
            rates=_rates,
            max_inr=args.max_inr,
        )
        print(f"\n{arm.name}\n{talk.silence_report(heard)}")
    print(f"\nSpent about ₹{price(spend, _rates):.2f}.")
    return 0


def _refused(key: str | None, total: Decimal, ceiling: Decimal) -> int | None:
    if not key:
        print("No Google key here; --live runs on the server.", file=sys.stderr)
        return CANNOT_RUN
    if total > ceiling:
        print(
            f"About ₹{total:.0f} is over --max-inr {ceiling}: fewer --arms or --runs, or a higher "
            "limit.",
            file=sys.stderr,
        )
        return CANNOT_RUN
    return None


async def run(args: argparse.Namespace) -> int:
    if args.write_before:
        talk.keep_before(args.write_before)
        return 0
    if args.report:
        return _report(args.keep)
    counts = (args.runs, args.about_runs, args.call_runs)
    if min(counts) < 0 or not any(counts):
        raise ValueError("--runs, --about-runs or --call-runs must be at least 1")
    arms = list(dict.fromkeys(talk.arm_of(a) for a in args.arms.split(",") if a.strip()))
    if args.silence:
        return await _silence(args, arms)
    only = [m.strip() for m in args.moments.split(",") if m.strip()]
    versions = {a.version: talk.version(a.version) for a in arms}
    planned = await talk.without_cost(
        talk.plans(
            arms,
            versions,
            runs=args.runs,
            about_runs=args.about_runs,
            call_runs=0 if only else args.call_runs,
            only=only,
        )
    )
    key, model = await _prepare(live=args.live)
    rates = _rates(model)
    total = Decimal(0)
    for arm in arms:
        mine = [p for p in planned if p.arm == arm]
        moments = [p for p in mine if p.moment is not None]
        needs = sum((talk.cost(p, rates) for p in mine), Decimal(0))
        total += needs
        print(
            f"{arm.name}: {len(moments)} moments ({sum(p.free for p in mine)} of them answered by "
            f"the loop alone) and {len(mine) - len(moments)} whole calls, "
            f"about ₹{needs:.0f} on {model}"
        )
    print(f"All of it about ₹{total:.0f} (an estimate, nothing cached).")
    if not args.live:
        print("Add --live to ask the model (spends money, server only).")
        return 0
    if (refused := _refused(key, total, args.max_inr)) is not None:
        return refused
    judge_ask, spend = google_ask(str(key), model, json_mode=True), Spend()
    print(talk.agreement_report(await talk.agreement(judge_ask, spend, model)), flush=True)
    results = await talk.play(
        planned,
        asks={a.temperature: call_ask(str(key), model, temperature=a.temperature) for a in arms},
        caller_ask=google_ask(str(key), model),
        judge_ask=judge_ask,
        model=model,
        rates=_rates,
        max_inr=args.max_inr - price(spend, _rates),
        show=_show if args.show else lambda *_: None,
    )
    args.keep.mkdir(parents=True, exist_ok=True)
    for name, found in results.items():
        (args.keep / f"{name}.json").write_text(json.dumps(found.as_json()), encoding="utf-8")
    print()
    return _report(args.keep)


def main(argv: Sequence[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        return asyncio.run(run(args))
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return CANNOT_RUN


if __name__ == "__main__":
    raise SystemExit(main())
