"""A client's email that met a mail service that was away is sent when the service is back.

A mail job's own tries are over in one to six minutes. An outage longer than that ended every one
sent meanwhile: some with an alarm that asks a person to tell the client, the others with a failed
run the outbox starts afresh two hours later, whose first try repeats what belongs to a first try
(the WhatsApp that a payment arrived).

So when the last try of a job here found the service itself away, the job is run again every
`EVERY`, for `ROUNDS` times, and its alarm is raised only if all of them failed. Every job named
reads again whether its news is still true, or tells something that stays true. A code or a
password link is not among them: it runs out in minutes, and whoever asked for it asks again.

The round is in the job's id and not in its payload, which every release reads the same.
"""

from __future__ import annotations

import functools
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Any, Final

from arq import Retry

from apps.api.core.alerting import alert, keep_delivery_alarms
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_try
from apps.api.core.transport import mail_round, mail_seen, next_mail_round
from apps.workers.email_render import WITHOUT_SECRET

log = get_logger(__name__)

EVERY: Final = timedelta(minutes=10)
#: Twelve hours of them.
ROUNDS: Final = 72

Job = Callable[..., Awaitable[Any]]

#: The jobs run again, by name. Not a hand-off to a team, whose last try tells the owner instead,
#: nor a sweep, which comes back by itself.
JOBS: Final = frozenset(
    {
        "deliver_auth_email",
        "notify_account_closed",
        "notify_api_key_expiring",
        "notify_call_lines_request",
        "notify_campaign_archived",
        "notify_campaign_finished",
        "notify_campaign_first_round",
        "notify_campaign_not_started",
        "notify_client_request",
        "notify_comp",
        "notify_credit_lapsing",
        "notify_endpoint_paused",
        "notify_few_times_left",
        "notify_hot_lead",
        "notify_kyc_decision",
        "notify_low_balance",
        "notify_new_number",
        "notify_number_hold",
        "notify_rate_card_change",
        "notify_rate_card_withdrawn",
        "notify_terms_change",
        "notify_trial_minutes_used",
        "notify_trial_started",
        "send_payment_notice",
        "tell_about_commitment",
        "tell_of_number_papers",
        "tell_our_team",
        "tell_people_given",
        "tell_urgent_missed",
    }
)
#: The sign-in emails that are still worth having hours later.
_LASTING: Final = WITHOUT_SECRET | {"invite_password"}


def _lasts(name: str, args: tuple[Any, ...]) -> bool:
    return name != "deliver_auth_email" or str(args[0].get("kind")) in _LASTING


def mail_again_when_away(job: Job) -> Job:
    name = job.__name__
    if name not in JOBS:
        return job

    @functools.wraps(job)
    async def run(ctx: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        job_id = ctx.get("job_id")
        done = mail_round(job_id)
        attempt = job_try(ctx)
        if done:
            # Never a first try again: what a job does on that one, it has done.
            attempt += 1
            ctx = {**ctx, "job_try": attempt}
        if not job_id or attempt < WORKER_MAX_TRIES or done >= ROUNDS or not _lasts(name, args):
            return await job(ctx, *args, **kwargs)
        broke: BaseException | None = None
        result: Any = None
        with keep_delivery_alarms() as alarms, mail_seen() as mail:
            try:
                result = await job(ctx, *args, **kwargs)
            except BaseException as exc:
                broke = exc
        refused = isinstance(broke, Retry)
        # Undelivered is the job's own word: an alarm, or one more `Retry`. One that reached part
        # of its people is not run again: they would have it twice.
        undelivered = refused or (broke is None and bool(alarms))
        if (
            undelivered
            and mail.away
            and not mail.taken
            and await _later(name, job_id, args, kwargs, mail.away[-1])
        ):
            return "mail_service_away"
        for raise_alarm in alarms:
            raise_alarm()
        if broke is not None:
            raise broke
        return result

    return run


async def _later(
    name: str, job_id: str, args: tuple[Any, ...], kwargs: dict[str, Any], why: str
) -> bool:
    again = next_mail_round(job_id)
    try:
        await enqueue(name, *args, job_id=again, _defer_by=EVERY, **kwargs)
    except Exception as exc:
        # Then this was its last try after all, and its alarm says so.
        log.warning("mail_not_kept", extra={"job": name, "error": type(exc).__name__})
        return False
    log.info("mail_kept", extra={"job": name, "round": mail_round(again)})
    alert(
        "WORKER_DELIVERY",
        "mail_service_away",
        detail=(
            f"The mail service does not take our emails ({why}). The ones to clients are kept and "
            f"sent when it does, tried every {EVERY.seconds // 60} minutes for "
            f"{EVERY * ROUNDS // timedelta(hours=1)} hours. Codes and password links are not kept."
        ),
    )
    return True


__all__ = ["EVERY", "JOBS", "ROUNDS", "mail_again_when_away"]
