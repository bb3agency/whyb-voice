"""The negative controls of `scripts/check_bootstrap_keys.py`: each way the property can be
lost is made to happen, and the guard must say so."""

from __future__ import annotations

import pytest
from scripts import check_bootstrap_keys as guard


def test_the_tree_as_it_stands_passes() -> None:
    assert guard.main() == 0


def test_a_key_dropped_from_the_list_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guard, "ENV_ONLY_KEYS", guard.ENV_ONLY_KEYS - {"app_env"})
    assert any("'app_env'" in failure for failure in guard.check_list())
    assert guard.main() == 1


def test_a_name_that_is_no_setting_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guard, "ENV_ONLY_KEYS", guard.ENV_ONLY_KEYS | {"platform_kekk"})
    assert any("'platform_kekk'" in failure for failure in guard.check_list())


def test_a_store_value_that_reaches_settings_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    """`usd_inr_rate` is a setting the store may decide, so naming it here is what an unfiltered
    bootstrap key would look like."""
    monkeypatch.setattr(guard, "ENV_ONLY_KEYS", frozenset({"usd_inr_rate"}))
    assert any("accepted 'usd_inr_rate'" in failure for failure in guard.check_filter_applied())


def test_a_key_the_console_offers_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guard, "managed_fields", lambda: {"redis_url"})
    assert any("['redis_url']" in failure for failure in guard.check_not_offered())
