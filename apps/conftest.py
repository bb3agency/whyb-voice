"""The suite's environment for the tests that live beside the code in `apps/`.

`tests/conftest.py` sets up the facts and isolation every DB-backed test relies on: the
platform is a registered telemarketer and offers voices, the machine's credentials are
hidden, each test has its own rate-limit keys and phone lines, reserved test domains
resolve, the IST month boundary is pinned, and process-wide catalogue state is restored
after each test. A conftest only reaches the tests below its own directory, so without
this file a test under `apps/` got those facts only when some test under `tests/` happened
to run first on the same database, and failed when it did not. `tests/apps_conftest_test.py`
holds the list below to every fixture that file applies by itself.

The fixtures are imported rather than copied, so there is still one definition of each.
The session-scoped ones then run once for each tree; every one is idempotent or restores
what it changed, so running twice is harmless. `packages/` is left out on purpose: its
tests need no database, and these fixtures would make them need one.
"""

import sys

from tests.conftest import (  # noqa: F401  (fixtures are found by name)
    _a2p_declaration_clock_is_pinned,
    _asks_no_service,
    _engine_dial_hold_is_cleared,
    _ist_month_boundary_is_pinned,
    _module_began,
    _no_ambient_credentials,
    _nothing_is_known_of_our_lines_yet,
    _other_modules_calls_hold_no_line,
    _own_dial_pace,
    _own_rate_limit_buckets,
    _platform_live_applies_are_closed,
    _reserved_test_domains_resolve,
    _slow_acks_page_nobody,
    _tts_price_reader_is_restored,
    _voice_catalogue_snapshot_is_restored,
    platform_offers_voices,
    platform_tm_registration_is_live,
)

if sys.platform == "win32":
    from tests.conftest import pytest_asyncio_loop_factories  # noqa: F401
