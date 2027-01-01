"""Guardrail: our language models run on ONE provider, fixed in the source, and nothing but a
release can change that (D-1411).

The legal pages say it in those words (`apps/web/src/lib/legal/dpa.ts`, clause 5.2): the provider
is fixed in the source, and no setting, console control or environment variable can change it.
This check is what keeps the sentence true. It holds its own statement of what the tree must look
like (`THE_LEG`, never imported from the code it judges) and compares the two:

1. **THE DECLARATION.** The contract declares exactly this provider, this leg and this endpoint
   builder. A second member of `LlmProvider` or of `DECLARED_LEGS` is refused until this file is
   changed too, which is a reviewed commit beside new legal words.
2. **NO SETTING DECIDES IT.** `platform_config.managed_fields()` derives the console's editable
   set from `Settings`, so any field named for a model region, a provider choice, a second
   provider, or a model endpoint is refused, and so is a model setting that offers a model of
   anybody else.
3. **NO ENDPOINT IS BUILT BY HAND.** Exactly one string literal in `apps/`, `packages/` and
   `scripts/` may name the provider's host: the `Final` suffix the one builder is assembled from.
   No literal may name another model provider's host at all.
4. **THE BUILDER CANNOT BE STEERED.** It takes no argument and interpolates nothing but frozen
   constants of its own file.
5. **NO SECOND CLIENT.** No module imports a language-model client of another provider.
6. **THE LEG IS REAL.** Every model in the catalogue runs on it and something calls the builder; a
   declared leg nobody uses would make every check over it pass on an empty set.
7. **THIS CHECK CAN SEE.** It refuses to answer when its scan finds too little.

WHAT IT CANNOT SEE: a host assembled by concatenation at runtime, read from an environment
variable, or returned by a vendor SDK that builds its own URL. That is why 2 is a check on
NAMES, so there is nowhere console-editable for such a value to live, why `ModelConfig` has no
field for a model endpoint, and why 5 reads the imports. It also proves no REGION: Google's
Developer API has none to ask for, and no page of ours claims one.

MECHANISM: the Python half reads the AST rather than the text, with f-strings rebuilt into
templates (`f"https://{SUFFIX}"` is `https://{SUFFIX}`), so a docstring that explains a host is not
reported as one and a hole carries where its value came from. The other half is a line scan of
TypeScript, JSON, shell and nginx files, where a comment naming a watched host IS reported.

NOT IN SCOPE: `oauth2.googleapis.com`, `sheets.googleapis.com` and the like. Those are a client's
own destination and carry no model inference.

Run: `uv run python -m scripts.check_model_residency`   (also in `make guardrails`)
"""

from __future__ import annotations

import ast
import sys
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Final, get_args

from scripts.tree_walk import syntax_nodes, walk_files

REPO_ROOT: Final = Path(__file__).resolve().parents[1]

#: The file that declares the provider and holds the one builder.
CONTRACT: Final = "packages/shared/src/whyb_shared/engine.py"
#: This file names the hosts because it watches them. Not a whole-file skip: only the strings in
#: `SELF_DECLARATIONS`, standing alone, are excused here.
SELF: Final = "scripts/check_model_residency.py"

DECLARATION_CONSTANT: Final = "DECLARED_POSTURE_NAME"
LEGS_CONSTANT: Final = "DECLARED_LEGS"
PROVIDER_TYPE: Final = "LlmProvider"


@dataclass(frozen=True)
class LegSpec:
    """What the one leg obliges the tree to look like, written here independently."""

    posture: str
    constant: str
    provider: str
    builder: str
    suffix_constant: str
    suffix: str
    host: str


THE_LEG: Final = LegSpec(
    posture="one-provider-fixed-in-source",
    constant="GOOGLE_DIRECT_LEG",
    provider="google",
    builder="google_openai_compat_base_url",
    suffix_constant="_GOOGLE_OPENAI_COMPAT_SUFFIX",
    suffix="generativelanguage.googleapis.com/v1beta/openai",
    host="generativelanguage.googleapis.com",
)

#: Hosts of other language-model providers: the two that were declared before D-1411, and the
#: ones a copied example would bring. No literal may name one.
OTHER_PROVIDER_HOSTS: Final[tuple[str, ...]] = (
    ".openai.azure.com",
    ".api.cognitive.microsoft.com",
    ".services.ai.azure.com",
    "api.openai.com",
    "api.anthropic.com",
    "aiplatform.googleapis.com",
    "api.mistral.ai",
    "api.cohere.com",
    "api.groq.com",
    "openrouter.ai",
)
WATCHED_HOSTS: Final[tuple[str, ...]] = (THE_LEG.host, *OTHER_PROVIDER_HOSTS)
SELF_DECLARATIONS: Final[frozenset[str]] = frozenset((*WATCHED_HOSTS, THE_LEG.suffix))

#: Words that name another language-model provider in a setting or an import. Names, not values:
#: the dangerous field is the one whose value is EMPTY in the tree and comes from the store.
OTHER_PROVIDER_WORDS: Final[tuple[str, ...]] = (
    "azure",
    "openai",
    "anthropic",
    "claude",
    "bedrock",
    "vertex",
    "mistral",
    "cohere",
    "groq",
    "openrouter",
)

#: `Settings` field-name fragments that would put where a model runs under console control.
REGION_WORDS: Final[tuple[str, ...]] = (
    "region",
    "location",
    "residency",
    "datacenter",
    "posture",
)
#: Ways a field could choose the provider itself.
PROVIDER_CHOICE_WORDS: Final[tuple[str, ...]] = ("llm_provider", "model_provider", "ai_provider")
#: With a word for our own model vendor, each of these makes a field a model ENDPOINT in a text
#: box. Never the words alone: plenty of settings are legitimately addresses.
ENDPOINT_WORDS: Final[tuple[str, ...]] = ("url", "endpoint", "host", "base")
OUR_VENDOR_WORDS: Final[tuple[str, ...]] = ("gemini", "sarvam")
#: The host the FIRST reading of a call goes to, raw transcript and all
#: (`GEMINI_EXTRACTION_DEFAULT is False`): a setting that defaults to it would re-point callers'
#: own words from a web form.
RAW_TRANSCRIPT_HOST: Final = "api.sarvam.ai"

#: Where a literal can ship. `scripts/` is in because a harness that drives a real account reads
#: like a fixture and ships like code.
SCANNED_TREES: Final[tuple[str, ...]] = ("apps", "packages", "scripts")
#: `tests`/`fixtures` are out because a test naming a watched host is asserting ABOUT it.
SKIPPED_DIRS: Final[frozenset[str]] = frozenset(
    {
        "__pycache__",
        ".venv",
        "venv",
        "node_modules",
        ".next",
        ".turbo",
        "dist",
        "build",
        "coverage",
        "tests",
        "voice_worker_tests",
        "fixtures",
    }
)
#: Source and config, never markdown or a lockfile.
TEXT_SUFFIXES: Final[frozenset[str]] = frozenset(
    {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".yaml", ".yml", ".sh", ".conf", ".sql"}
)
PYTHON: Final[frozenset[str]] = frozenset({".py"})

#: Fewer string templates than this and the scan is not reading the tree.
MINIMUM_TEMPLATES: Final = 200


@dataclass(frozen=True)
class Reference:
    """One literal naming a watched host. `frozen` says it is a `Final`'s value."""

    path: str
    line: int
    template: str
    frozen: bool = False

    def __str__(self) -> str:
        return f"{self.path}:{self.line}"


# --- reading the tree ---------------------------------------------------------


def _files(roots: Iterable[Path] | None, suffixes: frozenset[str]) -> Iterator[Path]:
    scanned = (REPO_ROOT / tree for tree in SCANNED_TREES) if roots is None else roots
    for root in scanned:
        if root.exists():
            yield from (p for p in walk_files(root, skip=SKIPPED_DIRS) if p.suffix in suffixes)


def _rel(path: Path) -> str:
    try:
        return path.relative_to(REPO_ROOT).as_posix()
    except ValueError:  # a doctored tree under tmp_path: negative controls only
        return path.as_posix()


def _contract_source() -> str:
    return (REPO_ROOT / CONTRACT).read_text(encoding="utf-8")


def _render(node: ast.JoinedStr) -> str:
    """An f-string as a template: literal pieces kept, each hole as `{<expression>}`."""
    parts: list[str] = []
    for piece in node.values:
        if isinstance(piece, ast.Constant) and isinstance(piece.value, str):
            parts.append(piece.value)
        elif isinstance(piece, ast.FormattedValue):
            parts.append("{" + ast.unparse(piece.value) + "}")
    return "".join(parts)


def _is_final(annotation: ast.expr) -> bool:
    """`Final` or `Final[...]`, which mypy refuses to let anything rebind."""
    node = annotation.value if isinstance(annotation, ast.Subscript) else annotation
    name = node.attr if isinstance(node, ast.Attribute) else getattr(node, "id", None)
    return name == "Final"


def _finals(tree: ast.AST) -> dict[str, ast.expr]:
    """Every `NAME: Final = <expression>` in one parsed file."""
    return {
        node.target.id: node.value
        for node in syntax_nodes(tree)
        if isinstance(node, ast.AnnAssign)
        and isinstance(node.target, ast.Name)
        and node.value is not None
        and _is_final(node.annotation)
    }


def _docstrings(nodes: Iterable[ast.AST]) -> set[int]:
    """Ids of docstring constants: prose ABOUT the code, which has to be able to name a host."""
    ids: set[int] = set()
    for node in nodes:
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef):
            first = node.body[0] if node.body else None
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                ids.add(id(first.value))
    return ids


def _leg_hosts(nodes: Iterable[ast.AST]) -> set[int]:
    """The literal standing in `PostureLeg(permitted_host=...)`: a declaration, from which no
    address can be built."""
    return {
        id(keyword.value)
        for node in nodes
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "PostureLeg"
        for keyword in node.keywords
        if keyword.arg == "permitted_host"
    }


@cache
def _templates(source: str, is_contract: bool) -> tuple[tuple[str, int, bool], ...]:
    """Every string template in one file's text with its line and whether it is a `Final`'s
    value. Docstrings are left out, and so are the pieces inside an f-string, which the rendered
    whole already covers."""
    tree = ast.parse(source)
    nodes = list(syntax_nodes(tree))
    frozen = {id(value) for value in _finals(tree).values()}
    skipped = _docstrings(nodes) | {
        id(inner)
        for node in nodes
        if isinstance(node, ast.JoinedStr)
        for inner in ast.walk(node)
        if inner is not node
    }
    if is_contract:
        skipped |= _leg_hosts(nodes)
    found: list[tuple[str, int, bool]] = []
    for node in nodes:
        if isinstance(node, ast.JoinedStr):
            found.append((_render(node), node.lineno, False))
        elif (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in skipped
        ):
            found.append((node.value, node.lineno, id(node) in frozen))
    return tuple(found)


def _watched(text: str) -> str | None:
    return next((host for host in WATCHED_HOSTS if host in text), None)


def endpoint_references(roots: Iterable[Path] | None = None) -> list[Reference]:
    """Every literal in the tree that names a watched model host, Python and text alike."""
    roots = None if roots is None else tuple(roots)
    references: list[Reference] = []
    for path in _files(roots, PYTHON):
        relative = _rel(path)
        for template, line, frozen in _templates(
            path.read_text(encoding="utf-8"), relative == CONTRACT
        ):
            if relative == SELF and template in SELF_DECLARATIONS:
                continue
            if _watched(template):
                references.append(Reference(relative, line, template, frozen))
    for path in _files(roots, TEXT_SUFFIXES):
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
        for number, line_text in enumerate(lines, start=1):
            if _watched(line_text):
                references.append(Reference(_rel(path), number, line_text.strip()))
    return references


def template_count(roots: Iterable[Path] | None = None) -> int:
    return sum(
        len(_templates(path.read_text(encoding="utf-8"), _rel(path) == CONTRACT))
        for path in _files(roots, PYTHON)
    )


# --- 1: the declaration -------------------------------------------------------


def _provider_members(tree: ast.AST) -> list[str]:
    """The members of `LlmProvider = Literal[...]`, or nothing when it is not one."""
    for node in syntax_nodes(tree):
        if (
            isinstance(node, ast.Assign)
            and any(getattr(target, "id", None) == PROVIDER_TYPE for target in node.targets)
            and isinstance(node.value, ast.Subscript)
            and getattr(node.value.value, "id", None) == "Literal"
        ):
            inner = node.value.slice
            members = inner.elts if isinstance(inner, ast.Tuple) else [inner]
            return [str(one.value) for one in members if isinstance(one, ast.Constant)]
    return []


def declaration_failures(source: str | None = None) -> list[str]:
    """The contract's own statement against this file's."""
    tree = ast.parse(_contract_source() if source is None else source)
    finals = _finals(tree)
    failures: list[str] = []
    members = _provider_members(tree)
    if members != [THE_LEG.provider]:
        failures.append(
            f"{CONTRACT}'s `{PROVIDER_TYPE}` must be `Literal[{THE_LEG.provider!r}]` and is "
            f"{members or 'not a Literal this check can read'}. The legal pages promise one "
            "language-model provider: a second one needs their words, a decision-log entry and "
            "a change to this check in the same release."
        )
    name = finals.get(DECLARATION_CONSTANT)
    if not isinstance(name, ast.Constant) or name.value != THE_LEG.posture:
        failures.append(
            f"{CONTRACT} must declare `{DECLARATION_CONSTANT}: Final = {THE_LEG.posture!r}` as a "
            "bare literal: not computed, not read from the environment."
        )
    legs = finals.get(LEGS_CONSTANT)
    declared = [ast.unparse(one) for one in legs.elts] if isinstance(legs, ast.Tuple) else None
    if declared != [THE_LEG.constant]:
        failures.append(
            f"{CONTRACT}'s `{LEGS_CONSTANT}` must be `({THE_LEG.constant},)` and is {declared}."
        )
    record = finals.get(THE_LEG.constant)
    fields = (
        {k.arg: ast.unparse(k.value) for k in record.keywords}
        if isinstance(record, ast.Call)
        else {}
    )
    expected = {
        "provider": repr(THE_LEG.provider),
        "builder": repr(THE_LEG.builder),
        "builder_suffix": THE_LEG.suffix_constant,
        "permitted_host": repr(THE_LEG.host),
    }
    if fields != expected:
        failures.append(
            f"{CONTRACT}'s `{THE_LEG.constant}` declares {fields}; this check expects {expected}."
        )
    return failures


# --- 2: no setting decides it -------------------------------------------------


@dataclass(frozen=True)
class SettingField:
    """One `Settings` field as this check reads it: its default and its closed options."""

    default: object
    options: tuple[str, ...] = ()


def live_settings() -> dict[str, SettingField]:
    """The real `Settings`, which the console's editable set is derived from."""
    from whyb_shared.config import Settings

    def options(annotation: object) -> tuple[str, ...]:
        args = get_args(annotation)
        strings = tuple(one for one in args if isinstance(one, str))
        return strings or tuple(found for one in args for found in options(one))

    return {
        name: SettingField(field.default, options(field.annotation))
        for name, field in Settings.model_fields.items()
    }


def _model_names() -> frozenset[str]:
    from whyb_shared.engine import LLM_MODEL_NAMES

    return LLM_MODEL_NAMES


def settings_failures(
    fields: Mapping[str, SettingField] | None = None, ours: frozenset[str] | None = None
) -> list[str]:
    """No field may decide where, or whose, a language model runs."""
    from whyb_shared.engine import LLM_MODELS

    fields = live_settings() if fields is None else fields
    ours = frozenset(LLM_MODELS) if ours is None else ours
    known = _model_names() | ours
    failures: list[str] = []
    for name, field in sorted(fields.items()):
        lowered = name.lower()
        default = field.default if isinstance(field.default, str) else ""
        foreign = sorted({default, *field.options} & (known - ours))
        reason: str | None = None
        if word := next((w for w in REGION_WORDS if w in lowered), None):
            reason = f"its name says {word!r}: where a model runs"
        elif word := next((w for w in PROVIDER_CHOICE_WORDS if w in lowered), None):
            reason = f"its name says {word!r}: a choice of provider"
        elif word := next((w for w in OTHER_PROVIDER_WORDS if w in lowered), None):
            reason = f"its name says {word!r}: a second language-model provider"
        elif any(v in lowered for v in OUR_VENDOR_WORDS) and any(
            w in lowered for w in ENDPOINT_WORDS
        ):
            reason = "its name pairs a model vendor with an address: a model endpoint"
        elif (host := _watched(default)) or RAW_TRANSCRIPT_HOST in default:
            reason = f"it defaults to a model endpoint ({host or RAW_TRANSCRIPT_HOST})"
        elif foreign:
            reason = f"it offers {foreign}, which our provider does not run"
        if reason:
            failures.append(
                f"Settings.{name}: {reason}. The console's editable set is derived from "
                "`Settings`, so this is a text box that could change what the legal pages say "
                "only a release can. Keep it a `Final` in code, or leave it out."
            )
    return failures


# --- 3: no endpoint built by hand ---------------------------------------------


def _is_the_suffix(reference: Reference) -> bool:
    """The ONE literal allowed to name the host: the right file, the exact string, and `Final`."""
    return reference.path == CONTRACT and reference.template == THE_LEG.suffix and reference.frozen


def endpoint_failures(references: Iterable[Reference]) -> list[str]:
    failures: list[str] = []
    for reference in references:
        host = _watched(reference.template)
        if host is None or _is_the_suffix(reference):
            continue
        if host == THE_LEG.host:
            failures.append(
                f"{reference} names {host} in {reference.template!r}. That address has one "
                f"constructor: call `{THE_LEG.builder}()` in {CONTRACT}."
            )
        else:
            failures.append(
                f"{reference} names {host} in {reference.template!r}: another language-model "
                "provider. We run one, and the legal pages say a release is needed to change it."
            )
    return failures


# --- 4: the builder -----------------------------------------------------------


def builder_failures(source: str | None = None) -> list[str]:
    tree = ast.parse(_contract_source() if source is None else source)
    builder = next(
        (
            node
            for node in syntax_nodes(tree)
            if isinstance(node, ast.FunctionDef) and node.name == THE_LEG.builder
        ),
        None,
    )
    if builder is None:
        return [f"{CONTRACT} has no `{THE_LEG.builder}()`: nothing builds the one endpoint."]
    failures: list[str] = []
    arguments = builder.args
    taken = [*arguments.posonlyargs, *arguments.args, *arguments.kwonlyargs]
    if taken or arguments.vararg or arguments.kwarg:
        failures.append(
            f"`{THE_LEG.builder}()` takes {[one.arg for one in taken] or 'arguments'}. There is "
            "one endpoint, and a parameter is a caller's chance to vary it."
        )
    frozen = _finals(tree)
    for statement in ast.walk(builder):
        if not isinstance(statement, ast.Return):
            continue
        value = statement.value
        holes = (
            [ast.unparse(p.value) for p in value.values if isinstance(p, ast.FormattedValue)]
            if isinstance(value, ast.JoinedStr)
            else None
        )
        if holes is None or [hole for hole in holes if hole not in frozen]:
            failures.append(
                f"`{THE_LEG.builder}()` returns `{ast.unparse(value) if value else None}`. It may "
                f"interpolate only `Final` constants of {CONTRACT}."
            )
    return failures


# --- 5: no second client ------------------------------------------------------


def client_failures(roots: Iterable[Path] | None = None) -> list[str]:
    """No import of another provider's language-model client, our call loop's included."""
    failures: list[str] = []
    for path in _files(roots, PYTHON):
        for node in syntax_nodes(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                modules = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                modules = [node.module or ""]
            else:
                continue
            for module in modules:
                parts = module.split(".")
                vendor = (
                    parts[2] if parts[:2] == ["pipecat", "services"] and parts[2:] else parts[0]
                )
                if any(vendor.startswith(word) for word in OTHER_PROVIDER_WORDS):
                    failures.append(
                        f"{_rel(path)}:{node.lineno} imports `{module}`: a client of another "
                        "language-model provider."
                    )
    return failures


# --- 6 and 7: the subject is real ---------------------------------------------


def builder_callers(roots: Iterable[Path] | None = None) -> list[str]:
    """Every place outside the contract that calls the builder, by name or through its module."""
    return [
        f"{_rel(path)}:{node.lineno}"
        for path in _files(roots, PYTHON)
        if _rel(path) not in (CONTRACT, SELF)
        for node in syntax_nodes(ast.parse(path.read_text(encoding="utf-8")))
        if isinstance(node, ast.Call)
        and (getattr(node.func, "id", None) or getattr(node.func, "attr", None)) == THE_LEG.builder
    ]


def subject_failures(
    references: Sequence[Reference],
    *,
    providers: Mapping[str, str] | None = None,
    callers: Sequence[str] | None = None,
    templates: int | None = None,
) -> list[str]:
    """The leg is used, and the scan can see it."""
    if providers is None:
        from whyb_shared.engine import LLM_MODELS

        providers = {name: spec.provider for name, spec in LLM_MODELS.items()}
    callers = builder_callers() if callers is None else callers
    templates = template_count() if templates is None else templates
    failures: list[str] = []
    strangers = {name: one for name, one in providers.items() if one != THE_LEG.provider}
    if strangers or not providers:
        failures.append(
            f"every model in LLM_MODELS must run on {THE_LEG.provider!r}; found "
            f"{strangers or 'no model at all'}."
        )
    if not callers:
        failures.append(f"nothing calls `{THE_LEG.builder}()`, so the declared leg is unused.")
    if templates < MINIMUM_TEMPLATES:
        failures.append(
            f"the scan read {templates} string templates, under {MINIMUM_TEMPLATES}: it is not "
            "reading the tree, and its silence means nothing."
        )
    if not any(_is_the_suffix(reference) for reference in references):
        failures.append(
            f"the scan did not find the one permitted literal ({THE_LEG.suffix!r} in {CONTRACT}), "
            "so it would not find a hand-built one either."
        )
    return failures


def main() -> int:
    references = endpoint_references()
    failures = (
        declaration_failures()
        + settings_failures()
        + endpoint_failures(references)
        + builder_failures()
        + client_failures()
        + subject_failures(references)
    )
    if failures:
        print("MODEL PROVIDER: FAIL")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print(
        f"MODEL PROVIDER: OK ({THE_LEG.posture}: {THE_LEG.provider}, one builder, no setting can "
        "change it; no region is claimed and none is proved)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
