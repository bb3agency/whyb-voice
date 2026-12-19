"""Our own workers for a walk: `python -m tests.walk_workers WorkerSettings`.

Started as `arq apps.workers.settings.<name>` starts them, except for the clock the calling hours
are read by, which always says eleven in the morning IST: a walk run at night would otherwise
prove only that nobody is messaged at night.
"""

from __future__ import annotations

import sys
from datetime import datetime

from apps.api.billing.plans import IST
from apps.api.compliance import service
from apps.workers import settings
from arq.worker import run_worker


def _eleven() -> datetime:
    return datetime.now(IST).replace(hour=11, minute=0)


if __name__ == "__main__":
    service.ist_now = _eleven
    run_worker(getattr(settings, sys.argv[1]))
