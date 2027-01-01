"""`scripts/check_model_residency.py` refuses each way a second provider or a movable endpoint
could come back, and passes the tree as it is.

Every negative control hands the guard a doctored subject: a check nobody has seen fail is a
check nobody knows works.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest
from scripts import check_model_residency as guard
from scripts.check_model_residency import THE_LEG, SettingField

CONTRACT = (guard.REPO_ROOT / guard.CONTRACT).read_text(encoding="utf-8")


def _edited(old: str, new: str) -> str:
    assert CONTRACT.count(old) == 1, old
    return CONTRACT.replace(old, new)


def _tree(tmp_path: Path, source: str, name: str = "module.py") -> Path:
    (tmp_path / name).write_text(source, encoding="utf-8")
    return tmp_path


def _found(root: Path) -> list[str]:
    return guard.endpoint_failures(guard.endpoint_references([root]))


def test_the_tree_passes(capsys: pytest.CaptureFixture[str]) -> None:
    assert guard.main() == 0
    assert "MODEL PROVIDER: OK" in capsys.readouterr().out


# --- 1: the declaration -------------------------------------------------------


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ('LlmProvider = Literal["google"]', 'LlmProvider = Literal["google", "openai"]'),
        ('LlmProvider = Literal["google"]', "LlmProvider = str"),
        (
            "DECLARED_LEGS: Final = (GOOGLE_DIRECT_LEG,)",
            "DECLARED_LEGS: Final = (GOOGLE_DIRECT_LEG, OTHER_LEG)",
        ),
        (
            f'DECLARED_POSTURE_NAME: Final = "{THE_LEG.posture}"',
            'DECLARED_POSTURE_NAME: Final = os.environ.get("POSTURE", "x")',
        ),
        ('    permitted_host="generativelanguage.googleapis.com",', '    permitted_host="x.test",'),
    ],
    ids=["second provider", "open provider", "second leg", "from the environment", "other host"],
)
def test_a_declaration_that_says_anything_else_is_refused(old: str, new: str) -> None:
    assert guard.declaration_failures(_edited(old, new))


# --- 2: no setting decides it -------------------------------------------------


@pytest.mark.parametrize(
    ("name", "field"),
    [
        ("llm_region", SettingField(None)),
        ("model_location", SettingField(None)),
        ("residency_posture", SettingField(None)),
        ("llm_provider", SettingField("google")),
        ("copilot_model_provider", SettingField("google")),
        ("azure_openai_resource", SettingField(None)),
        ("openai_api_key", SettingField(None)),
        ("anthropic_api_key", SettingField(None)),
        ("gemini_base_url", SettingField(None)),
        ("sarvam_endpoint", SettingField(None)),
        ("an_innocent_name", SettingField("https://generativelanguage.googleapis.com/v1beta")),
        ("another_name", SettingField("https://api.sarvam.ai/v1")),
        ("dashboard_model", SettingField("gpt-4o-mini")),
        (
            "other_model",
            SettingField("gemini-3.1-flash-lite", ("gemini-3.1-flash-lite", "gpt-5.4-mini")),
        ),
    ],
)
def test_a_setting_that_could_move_a_model_is_refused(name: str, field: SettingField) -> None:
    assert guard.settings_failures({name: field})


def test_our_own_model_settings_are_read_with_their_choices() -> None:
    """The choice between our provider's own models is the operator's, and it must be SEEN: a
    scan that read no options would pass a setting offering anybody's model."""
    live = guard.live_settings()

    assert "gemini-3.1-flash-lite" in live["copilot_fast_model"].options
    assert guard.settings_failures(live) == []


# --- 3: no endpoint built by hand ---------------------------------------------


@pytest.mark.parametrize("host", guard.OTHER_PROVIDER_HOSTS)
def test_another_providers_host_is_refused_even_frozen(tmp_path: Path, host: str) -> None:
    assert _found(_tree(tmp_path, f'URL: Final = "https://x{host}/v1"\n'))


def test_our_providers_host_is_refused_outside_the_one_literal(tmp_path: Path) -> None:
    frozen = _tree(tmp_path, f'URL: Final = "{THE_LEG.suffix}"\n')
    assert "has one constructor" in _found(frozen)[0]
    templated = _tree(tmp_path, f'def f(m): return f"https://{THE_LEG.host}/{{m}}"\n')
    assert _found(templated)


def test_a_host_in_a_docstring_is_prose_and_in_typescript_is_not(tmp_path: Path) -> None:
    assert _found(_tree(tmp_path, '"""We never call api.openai.com."""\n')) == []
    assert _found(_tree(tmp_path, 'const u = "https://api.openai.com/v1";\n', "assist.ts"))


def test_a_clients_own_google_sheet_is_not_judged() -> None:
    hosts = [reference.template for reference in guard.endpoint_references()]
    assert hosts == [THE_LEG.suffix]


# --- 4: the builder -----------------------------------------------------------


@pytest.mark.parametrize(
    "source",
    [
        'def google_openai_compat_base_url(region: str) -> str:\n    return f"https://{region}"\n',
        "def google_openai_compat_base_url() -> str:\n    return settings.gemini_base_url\n",
        'def google_openai_compat_base_url() -> str:\n    return f"https://{settings.host}"\n',
        "X = 1\n",
    ],
    ids=["takes an argument", "returns a setting", "interpolates a setting", "is gone"],
)
def test_a_builder_that_can_be_steered_is_refused(source: str) -> None:
    assert guard.builder_failures(source)


# --- 5: no second client ------------------------------------------------------


@pytest.mark.parametrize(
    "source",
    [
        "from openai import AsyncOpenAI\n",
        "import anthropic\n",
        "from pipecat.services.openai.llm import OpenAILLMService\n",
        "from pipecat.services.azure.llm import AzureLLMService\n",
    ],
)
def test_a_client_of_another_provider_is_refused(tmp_path: Path, source: str) -> None:
    assert guard.client_failures([_tree(tmp_path, source)])


def test_our_call_loops_own_imports_are_read_and_allowed(tmp_path: Path) -> None:
    source = "from pipecat.services.google.llm import GoogleLLMService\nimport httpx\n"
    assert guard.client_failures([_tree(tmp_path, source)]) == []


# --- 6 and 7: the subject is real ---------------------------------------------


def test_an_unused_leg_or_a_blind_scan_is_refused() -> None:
    seen = guard.endpoint_references()
    fine = {"providers": {"a": "google"}, "callers": ["x"], "templates": 10_000}

    assert guard.subject_failures(seen, **fine) == []  # type: ignore[arg-type]
    for broken in (
        {**fine, "providers": {"a": "google", "b": "openai"}},
        {**fine, "providers": {}},
        {**fine, "callers": []},
        {**fine, "templates": 3},
    ):
        assert guard.subject_failures(seen, **broken), broken  # type: ignore[arg-type]
    assert guard.subject_failures([], **fine)  # type: ignore[arg-type]


def test_the_builder_has_real_callers() -> None:
    assert any(where.startswith("apps/workers/") for where in guard.builder_callers())


# --- the raw transcript -------------------------------------------------------


def test_the_raw_transcript_endpoint_is_frozen() -> None:
    """`SARVAM_CHAT_URL` is where the first reading of a call posts callers' own words
    (`GEMINI_EXTRACTION_DEFAULT is False`), so a rebind must be a mypy error."""
    source = (guard.REPO_ROOT / "apps" / "workers" / "extraction.py").read_text(encoding="utf-8")
    assert "SARVAM_CHAT_URL" in guard._finals(ast.parse(source))
