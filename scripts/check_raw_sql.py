"""Guardrail: nothing but our own source text is ever spliced into a SQL string (D-172).

`text()` is the door raw SQL uses in this tree — there is no `exec_driver_sql` and no
`literal_column`, and SQLAlchemy 2.0 refuses a bare-string `execute` — and it is used over
a thousand times in the two trees this check scans (`tests/` is out of scope — see below),
because most tenant-scoped access here is hand-written SQL rather than ORM queries. The
one other door is a string handed straight to a DRIVER's `execute` (`DRIVER_EXECUTE`),
and it is held to the same rule. Every one of those statements runs as a role that
is `NOSUPERUSER
NOBYPASSRLS`, so a successful injection does not merely read a table: it runs inside a
session whose `tenant_id` GUC decides visibility, and the first thing an attacker would
reach for is `SET LOCAL`. **An injection here is a cross-tenant breach of hard rule 1, not
a data leak in one account.** That is the whole reason this check exists at the level of
"no runtime value reaches the string" rather than at the level of "no obvious `%s`".

The rule, stated once
---------------------
A SQL string may be built ONLY from text written in this repository. Values go in as
BOUND PARAMETERS (`:name`); identifiers and SQL fragments may be interpolated only when
every character of them was typed by us.

Mechanically, the expression handed to `text(...)` must be *literal-derived*:

* a `str` constant (including implicit concatenation and triple-quoted blocks);
* an f-string, `%`, `+`, `.format()`, `.join()`, `.strip()`-family, a conditional
  expression or a comprehension, **all of whose parts are themselves literal-derived**;
* a name that resolves — in the enclosing functions, then the module, then across a
  `from x import Y` — to literal-derived expressions only, counting everything appended to it
  or stored in it, and what callers pass while it may still hold a parameter;
* a call to a function in this repo, **every `return` of which is literal-derived**;
* a call to a declared identifier validator (`SAFE_IDENTIFIER_CALLS`), which is the one
  way a genuinely dynamic identifier may reach SQL.

The interprocedural half is what makes this more than a linter
--------------------------------------------------------------
When a parameter is spliced into SQL, the safety of that statement is not decidable in
the function that writes it — it lives at the CALL SITES. `plans.plan_in_effect_sql`
says so in its own docstring: *"a caller that passes a user string is writing an
injection, and no caller does."* That sentence was true and enforced by nothing. So when
this check reaches a parameter, it does not give up and it does not wave it through: it
finds every call of that function in `apps/` and `packages/`, resolves the argument bound
to that parameter, and applies the same rule to it — recursively, with memoisation, so a
helper that passes a fragment down three layers is checked at the top of the chain.

That is also why the check needs no allowlist for `db/transition.py`, whose `table` and
`status_column` parameters go straight into an UPDATE: they are reassigned through
`_identifier()` first, and `_identifier` is a declared validator. The narrowing that
matters is that the validator must be applied **to the name that is interpolated**, in
the function that interpolates it — a validator called on some other variable proves
nothing about this one.

WHAT THIS DELIBERATELY DOES NOT DO
----------------------------------
* **`tests/` is out of scope.** A test builds SQL from its own literals against its own
  fixtures; there is no request, so there is no attacker-controlled value to splice. Ten
  test helpers take a `table` parameter and interpolate it, and every argument is a table
  name from `TENANT_TABLES`. Including them would add ~40 allowlist entries whose reason
  would be the same sentence, and an allowlist people skim is an allowlist people extend.
  `alembic/` is out for the same reason plus a stronger one: migrations are reviewed by
  hand as a matter of hard rule 8.
* **`scripts/` is out of scope.** An operator or CI runs them; no request reaches them. What
  they splice is a name read from the database's own catalogue or from the connection address.
* **No taint tracking from request models.** That would be the stronger analysis and it is
  not the one this repo needs: the rule above is *stricter* than "no request data in SQL",
  because it refuses ALL runtime values, including ones that happen to be safe today. A
  narrower rule would need to be right about where data comes from; this one only needs to
  be right about what a literal is.
* **No opinion on the SQL itself.** Whether a statement is correct, indexed or tenant-
  scoped is the business of `check_rls_coverage`, the RLS sweep and review.

Allowances are per SITE and carry a reason (`SPLICE_ALLOWANCES`). There are none today,
which is the state to keep: an allowance here is a promise that a human reads every future
caller of that function, and this file exists because that promise does not survive.

Run: `uv run python -m scripts.check_raw_sql`
"""

from __future__ import annotations

import ast
import gc
import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from scripts.tree_walk import syntax_nodes, walk_files

REPO_ROOT = Path(__file__).resolve().parent.parent

#: Where production SQL lives. `tests/` and `alembic/` are excluded on purpose — see the
#: module docstring.
SCAN_ROOTS: tuple[str, ...] = ("apps", "packages")

#: The SQLAlchemy constructor that turns a string into an executable statement — the door
#: nearly every statement in the tree uses.
SQL_SINK = "text"

#: The OTHER door: a string handed straight to a driver. `core/alert_records.py` runs on
#: the alert-delivery thread and talks to Postgres through psycopg (`cur.execute(_UPSERT,
#: ...)`), because the alerting path must not depend on the async engine it may be
#: reporting on. SQLAlchemy's own `execute` refuses a bare string, so a STRING-shaped first
#: argument to any `.execute`/`.executemany` is a driver statement; a construct
#: (`session.execute(select(...))`, `session.execute(text(...))`) is not, and `text()` is
#: judged on its own. A parameter annotated `str` counts as string-shaped.
DRIVER_EXECUTE: frozenset[str] = frozenset({"execute", "executemany"})

#: Other ways SQLAlchemy will execute a string. None of these is used here and none may
#: be: they would each be a second door this check does not watch, and "one way per
#: problem" (CLAUDE.md) applies to doors most of all.
FORBIDDEN_SINKS: frozenset[str] = frozenset({"exec_driver_sql", "literal_column", "TextClause"})

#: Methods of SQLAlchemy constructs that write a string argument into the statement as it
#: stands, so each argument is held to the rule `text()` is.
SPLICING_METHODS: frozenset[str] = frozenset(
    {"op", "bool_op", "prefix_with", "suffix_with", "with_hint", "with_statement_hint"}
)

#: Drivers whose statements are plain strings. In a module that imports one, whatever reaches
#: `execute` is a statement, whether or not it looks like a string from here.
DRIVER_MODULES: frozenset[str] = frozenset({"psycopg", "asyncpg", "psycopg2"})
#: What such a driver also executes. Judged only beside a driver import: `httpx` has a `stream`.
DRIVER_ONLY_EXECUTE: frozenset[str] = frozenset({"copy", "stream", "SQL"})

#: Functions that turn an untrusted string into a SQL identifier or refuse. A call to one
#: of these is literal-derived BY CONSTRUCTION, which is the only sanctioned way a runtime
#: value becomes SQL text. Adding a name here is adding a trust anchor: the function must
#: reject everything outside a fixed character class, and it must raise rather than
#: sanitise, because a sanitiser turns a hostile identifier into a valid one.
SAFE_IDENTIFIER_CALLS: frozenset[str] = frozenset({"_identifier"})

#: Per-site allowances: `"path/to/file.py:LINE"` -> why this splice cannot carry a runtime
#: value. Empty, and meant to stay that way; an entry is a standing promise to re-read
#: every caller of that function forever.
SPLICE_ALLOWANCES: dict[str, str] = {}

_MIN_REASON = 40

# String methods that cannot introduce text from outside their receiver and arguments.
_TEXT_METHODS: frozenset[str] = frozenset(
    {"format", "join", "strip", "lstrip", "rstrip", "upper", "lower", "replace", "removeprefix"}
)

# Builtins that only ever re-shape what they are given. `list(scope)` is exactly as safe
# as `scope`, and refusing it would push people to write `[*scope]` for the guardrail's
# benefit rather than the reader's.
_CONTAINER_BUILTINS: frozenset[str] = frozenset({"list", "tuple", "set", "sorted", "reversed"})

# Mutations that add text to a container later spliced into SQL. Without these,
# `clauses = ["a"]` followed by `clauses.append(user_input)` reads as safe.
_ONE_ELEMENT_GROWERS: frozenset[str] = frozenset({"append", "appendleft", "add", "insert"})
_MANY_ELEMENT_GROWERS: frozenset[str] = frozenset({"extend", "extendleft", "update"})


class RawSqlError(RuntimeError):
    """The check could not be run at all — a broken premise, not a verdict."""


@dataclass(frozen=True, slots=True)
class Finding:
    """One SQL string this check cannot vouch for."""

    path: str
    line: int
    expression: str
    because: str

    @property
    def site(self) -> str:
        return f"{self.path}:{self.line}"

    def __str__(self) -> str:
        return f"{self.site}: {self.because}\n      text({self.expression})"


type Function = ast.FunctionDef | ast.AsyncFunctionDef
type Scope = Function | ast.Lambda | ast.ClassDef


@dataclass(slots=True)
class Module:
    """One parsed source file, indexed for name resolution."""

    path: Path
    rel: str
    tree: ast.Module
    assignments: dict[str, list[ast.expr]] = field(default_factory=dict)
    #: The definition a bare name reaches: the module-level one where there is one.
    functions: dict[str, Function] = field(default_factory=dict)
    #: Every definition of a name, methods and nested functions included.
    definitions: dict[str, list[Function]] = field(default_factory=dict)
    #: local name -> dotted module path it was imported from (`from a.b import c as d`).
    imported_from: dict[str, str] = field(default_factory=dict)
    #: local name -> original name in that module.
    imported_as: dict[str, str] = field(default_factory=dict)
    #: every node inside a function, lambda or class body -> the innermost one that owns it.
    #: A function's defaults and decorators run outside it, so its surroundings own them.
    owner: dict[int, Scope] = field(default_factory=dict)
    #: every node of `tree`, breadth first.
    nodes: list[ast.AST] = field(init=False)
    #: scope id -> the nodes it owns directly.
    owned: dict[int, list[ast.AST]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.nodes = syntax_nodes(self.tree)
        self._index_scopes()
        self._index_names()

    def _index_scopes(self) -> None:
        pending: list[tuple[ast.AST, Scope | None]] = [(self.tree, None)]
        while pending:
            node, scope = pending.pop()
            if scope is not None:
                self.owner[id(node)] = scope
            self.owned.setdefault(id(scope), []).append(node)
            inside: set[int] = set()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                inside = {id(child) for child in node.body}
            elif isinstance(node, ast.Lambda):
                inside = {id(node.body)}
            for child in ast.iter_child_nodes(node):
                if id(child) in inside:
                    assert isinstance(
                        node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
                    )
                    pending.append((child, node))
                else:
                    pending.append((child, scope))

    def _index_names(self) -> None:
        for node in self.nodes:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                self.definitions.setdefault(node.name, []).append(node)
                known = self.functions.get(node.name)
                if known is None or (id(known) in self.owner and id(node) not in self.owner):
                    self.functions[node.name] = node
            elif isinstance(node, ast.ImportFrom):
                origin = _absolute_import(self.rel, node)
                if origin is None:
                    continue
                for alias in node.names:
                    local = alias.asname or alias.name
                    self.imported_from[local] = origin
                    self.imported_as[local] = alias.name
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    self.imported_from[alias.asname or alias.name] = alias.name
                    self.imported_as[alias.asname or alias.name] = ""
        _collect_bindings(self.owned.get(id(None), []), self.assignments)
        # `global NAME` in a function writes the module's name from inside it.
        for node in self.nodes:
            if isinstance(node, ast.Global):
                inner: dict[str, list[ast.expr]] = {}
                _collect_bindings(self.owned[id(self.owner[id(node)])], inner)
                for name in node.names:
                    self.assignments.setdefault(name, []).extend(inner.get(name, []))

    def imports_driver(self) -> bool:
        return any(m.split(".")[0] in DRIVER_MODULES for m in self.imported_from.values())


def _module_name(rel: str) -> str:
    """`apps/api/billing/plans.py` -> `apps.api.billing.plans`.

    `apps/voice-runtime` is deliberately not importable (D-18's hyphen), so its modules
    get the same treatment every other file does and simply never match an import.
    """
    stem = rel[: -len(".py")]
    if stem.endswith("/__init__"):
        stem = stem[: -len("/__init__")]
    return stem.replace("/", ".")


def _absolute_import(rel: str, node: ast.ImportFrom) -> str | None:
    """`from .plans import x` inside `apps/api/billing/charges.py` -> `apps.api.billing.plans`.

    Relative imports are the common spelling inside a package here, and resolving only
    absolute ones would silently make every same-package helper unresolvable — which this
    check reports as unsafe, so the cost of getting it wrong is noise, not a false pass.
    """
    if node.level == 0:
        return node.module
    package = _module_name(rel).split(".")
    if not rel.endswith("/__init__.py"):
        package = package[:-1]
    if node.level - 1 > len(package):
        return None
    base = package[: len(package) - (node.level - 1)]
    return ".".join([*base, node.module]) if node.module else ".".join(base)


#: A literal that is safe by construction, handed out when a binding is provably not text
#: from outside — the integer `enumerate` produces, for instance.
_SAFE_LITERAL = ast.Constant(value=0)


class _Elements(ast.expr):
    """Synthetic node meaning "one thing yielded by iterating `value`".

    Iterating and indexing are different questions and a dict answers them with different
    halves of itself: `transition_status` builds `{":__t_from0": state}` where the KEYS are
    literals it wrote and the VALUES are the caller's statuses, then splices the keys and
    binds the values. Judging that dict with one verdict is wrong in one direction or the
    other — values-only passes a splice of the keys unread, keys-and-values refuses a
    statement that is correct. So a loop variable binds to `_Elements(iterable)` and the
    resolver asks the iteration question about it.
    """

    _fields = ("value",)

    def __init__(self, value: ast.expr) -> None:
        super().__init__()
        self.value = value


class _Items(ast.expr):
    """Synthetic node meaning "one thing `value[...]` yields": a dict's values, not its keys."""

    _fields = ("value",)

    def __init__(self, value: ast.expr) -> None:
        super().__init__()
        self.value = value


class _Element(ast.expr):
    """Synthetic node for one place of an unpacked value: the `where` of
    `where, params = call_where(filters)`, whose `params` holds the caller's values."""

    _fields = ("value",)

    def __init__(self, value: ast.expr, index: int) -> None:
        super().__init__()
        self.value = value
        self.index = index


class _Unknown(ast.expr):
    """Synthetic node for a binding whose value cannot be read here. Never safe."""

    _fields = ()


def _destructure(target: ast.expr, value: ast.expr) -> list[tuple[str, ast.expr]]:
    """Bind names on the left of `=` to the expressions that reach them.

    Written out rather than collapsed to "bind everything to the whole right-hand side"
    because that spelling produces the wrong answer in both directions on the two shapes
    this repo actually uses: `statement, params = (SQL, {"tid": tenant_id})` would make a
    literal SQL constant unsafe (the params dict holds a UUID), and a runtime tuple would
    make an unsafe element look safe if any sibling were a literal.
    """
    if isinstance(target, ast.Name):
        # `x = x` binds nothing. Without this it binds `x` to itself, the cycle guard
        # answers True on the back-edge, and a parameter launders itself clean in one line.
        if isinstance(value, ast.Name) and value.id == target.id:
            return []
        return [(target.id, value)]
    if not isinstance(target, (ast.Tuple, ast.List)):
        return []
    if isinstance(value, ast.IfExp):
        return _destructure(target, value.body) + _destructure(target, value.orelse)
    if isinstance(value, (ast.Tuple, ast.List)) and len(value.elts) == len(target.elts):
        pairs: list[tuple[str, ast.expr]] = []
        for sub_target, sub_value in zip(target.elts, value.elts, strict=True):
            pairs.extend(_destructure(sub_target, sub_value))
        return pairs
    if not any(isinstance(element, ast.Starred) for element in target.elts):
        return [
            pair
            for index, element in enumerate(target.elts)
            for pair in _destructure(element, _Element(value, index))
        ]
    # Shape we cannot follow: every name takes the whole value, which `safe` will judge.
    return [
        (node.id, value)
        for node in ast.walk(target)
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)
    ]


def _destructure_iteration(target: ast.expr, iterable: ast.expr) -> list[tuple[str, ast.expr]]:
    """Bind loop variables to `_Elements(iterable)`, unwrapping the shapes we can read."""
    if isinstance(target, ast.Name):
        return [(target.id, _Elements(iterable))]
    if isinstance(target, (ast.Tuple, ast.List)) and isinstance(iterable, ast.Call):
        callee = iterable.func
        name = callee.id if isinstance(callee, ast.Name) else getattr(callee, "attr", None)
        if name == "enumerate" and iterable.args and len(target.elts) == 2:
            # The index is an int this loop produced; only the second name sees the data.
            return [
                *_destructure(target.elts[0], _SAFE_LITERAL),
                *_destructure_iteration(target.elts[1], iterable.args[0]),
            ]
        if name == "zip" and len(iterable.args) == len(target.elts):
            pairs: list[tuple[str, ast.expr]] = []
            for sub_target, sub_iterable in zip(target.elts, iterable.args, strict=True):
                pairs.extend(_destructure_iteration(sub_target, sub_iterable))
            return pairs
        if name == "items" and isinstance(callee, ast.Attribute) and len(target.elts) == 2:
            # `for key, value in mapping.items()` — the two names see opposite halves.
            return [
                *_destructure(target.elts[0], _Elements(callee.value)),
                *_destructure(target.elts[1], _Items(callee.value)),
            ]
    if isinstance(target, (ast.Tuple, ast.List)):
        return [
            pair for element in target.elts for pair in _destructure_iteration(element, iterable)
        ]
    return []


def _stored_in(target: ast.Subscript, value: ast.expr) -> ast.expr:
    """What `target[...] = value` adds to its container, as a container of one."""
    if isinstance(target.slice, ast.Slice):
        return value
    if isinstance(target.slice, ast.Constant) and isinstance(target.slice.value, int):
        return ast.List(elts=[value])
    return ast.Dict(keys=[target.slice], values=[value])


def _collect_assignments(node: ast.AST, into: dict[str, list[ast.expr]]) -> None:
    if isinstance(node, ast.Assign):
        for target in node.targets:
            if isinstance(target, ast.Subscript) and isinstance(target.value, ast.Name):
                into.setdefault(target.value.id, []).append(_stored_in(target, node.value))
            for name, value in _destructure(target, node.value):
                into.setdefault(name, []).append(value)
    elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
        if node.value is not None:
            into.setdefault(node.target.id, []).append(node.value)
    elif (isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name)) or isinstance(
        node, ast.NamedExpr
    ):
        into.setdefault(node.target.id, []).append(node.value)


def _grown_by(call: ast.Call) -> tuple[str, list[ast.expr]] | None:
    """`clauses.append(fragment)` contributes `fragment` to `clauses`."""
    if not isinstance(call.func, ast.Attribute) or not isinstance(call.func.value, ast.Name):
        return None
    method, receiver = call.func.attr, call.func.value.id
    if method in _ONE_ELEMENT_GROWERS and call.args:
        return receiver, [ast.List(elts=[call.args[-1]])]
    if method == "setdefault" and len(call.args) == 2:
        return receiver, [ast.Dict(keys=[call.args[0]], values=[call.args[1]])]
    if method in _MANY_ELEMENT_GROWERS:
        named: list[ast.expr] = [
            keyword.value
            if keyword.arg is None
            else ast.Dict(keys=[ast.Constant(value=keyword.arg)], values=[keyword.value])
            for keyword in call.keywords
        ]
        return receiver, [*call.args, *named]
    return None


def _collect_bindings(nodes: list[ast.AST], into: dict[str, list[ast.expr]]) -> None:
    """Every value a scope's own nodes give each name. ALL of them, not the last: a variable
    assigned a literal on one branch and a parameter on another is unsafe, and taking the last
    assignment would report whichever branch was written second."""
    for node in nodes:
        _collect_assignments(node, into)
        if isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
            # `for k in from_binds` — an element of a safe iterable is safe.
            for bound, value in _destructure_iteration(node.target, node.iter):
                into.setdefault(bound, []).append(value)
        elif isinstance(node, ast.withitem) and node.optional_vars is not None:
            for name, value in _destructure(node.optional_vars, node.context_expr):
                into.setdefault(name, []).append(value)
        elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name:
            into.setdefault(node.name, []).append(_Unknown())
        elif isinstance(node, ast.MatchMapping) and node.rest:
            into.setdefault(node.rest, []).append(_Unknown())
        elif isinstance(node, ast.Call):
            grown = _grown_by(node)
            if grown is not None:
                into.setdefault(grown[0], []).extend(grown[1])


def load_modules(root: Path = REPO_ROOT, scan_roots: tuple[str, ...] = SCAN_ROOTS) -> list[Module]:
    """Parse every production source file once. Raises rather than skipping a file it
    cannot read: a module this check silently dropped is a module it silently stops
    guarding."""
    modules: list[Module] = []
    for scan in scan_roots:
        base = root / scan
        if not base.is_dir():
            raise RawSqlError(f"scan root {scan!r} does not exist under {root}")
        for path in walk_files(base, "*.py"):
            rel = path.relative_to(root).as_posix()
            source = path.read_text(encoding="utf-8")
            try:
                tree = ast.parse(source, filename=rel)
            except SyntaxError as exc:  # pragma: no cover - a broken tree fails CI anyway
                raise RawSqlError(f"{rel}: {exc}") from exc
            modules.append(Module(path=path, rel=rel, tree=tree))
    if not modules:
        raise RawSqlError("no source files found — the scan roots are wrong")
    return modules


class Resolver:
    """Answers one question: could this expression carry text we did not write?"""

    def __init__(self, modules: list[Module]) -> None:
        self.modules = modules
        self.by_name = {_module_name(m.rel): m for m in modules}
        self._in_progress: set[tuple[str, int, str]] = set()
        # Indexes built once: without them a single parameter query re-walks every module.
        # A callee imported under another name is filed under the name it was defined with.
        self._calls_by_name: dict[str, list[tuple[Module, ast.Call]]] = {}
        self._values_by_name: dict[str, list[tuple[Module, ast.Name | ast.Attribute]]] = {}
        for module in modules:
            callees = {id(n.func) for n in module.nodes if isinstance(n, ast.Call)}
            for node in module.nodes:
                if isinstance(node, ast.Call):
                    name = self._defined_name(module, node.func)
                    if name is not None:
                        self._calls_by_name.setdefault(name, []).append((module, node))
                elif (
                    isinstance(node, (ast.Name, ast.Attribute))
                    and isinstance(node.ctx, ast.Load)
                    and id(node) not in callees
                ):
                    name = self._defined_name(module, node)
                    if name is not None:
                        self._values_by_name.setdefault(name, []).append((module, node))
        self._locals: dict[int, dict[str, list[ast.expr]]] = {}

    # --- name resolution -------------------------------------------------------

    @staticmethod
    def _defined_name(module: Module, callee: ast.expr) -> str | None:
        if isinstance(callee, ast.Name):
            return module.imported_as.get(callee.id) or callee.id
        return callee.attr if isinstance(callee, ast.Attribute) else None

    def _local_values(self, module: Module, scope: Scope, name: str) -> list[ast.expr]:
        cached = self._locals.get(id(scope))
        if cached is None:
            cached = {}
            _collect_bindings(module.owned.get(id(scope), []), cached)
            for node in module.nodes:
                # `nonlocal x` in a nested function writes this scope's `x`.
                if isinstance(node, ast.Nonlocal):
                    inner = module.owner[id(node)]
                    if module.owner.get(id(inner)) is scope:
                        written: dict[str, list[ast.expr]] = {}
                        _collect_bindings(module.owned[id(inner)], written)
                        for changed in node.names:
                            cached.setdefault(changed, []).extend(written.get(changed, []))
            self._locals[id(scope)] = cached
        return cached.get(name, [])

    @staticmethod
    def _is_parameter(scope: Scope, name: str) -> bool:
        if isinstance(scope, ast.ClassDef):
            return False
        args = scope.args
        every = [*args.posonlyargs, *args.args, *args.kwonlyargs]
        if args.vararg is not None:
            every.append(args.vararg)
        if args.kwarg is not None:
            every.append(args.kwarg)
        return any(a.arg == name for a in every)

    @staticmethod
    def _parameter_replaced(scope: Scope, node: ast.Name) -> bool:
        """Has a statement every path runs replaced this parameter before `node` reads it?

        `table = _identifier(table)` at the top of a function does. `if not order: order =
        "created_at"` does not: the caller's value still arrives on the other branch."""
        if not isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return False
        for statement in scope.body:
            if (statement.end_lineno or 0) >= node.lineno:
                return False
            if isinstance(statement, (ast.Assign, ast.AnnAssign)):
                bound: dict[str, list[ast.expr]] = {}
                _collect_assignments(statement, bound)
                stored = {
                    n.id
                    for n in ast.walk(statement)
                    if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)
                }
                if node.id in bound and node.id in stored:
                    return True
        return False

    def _bindings(
        self, node: ast.Name, module: Module
    ) -> tuple[Function | None, list[ast.expr], Module, str] | None:
        """Where `node`'s name is bound: the function it is still a PARAMETER of (its callers
        decide that half), every value assigned to it, the module those values are read in, and
        the name there. None when the name does not resolve or is a lambda's parameter."""
        scope = module.owner.get(id(node))
        innermost = True
        while scope is not None:
            # A class body's names are not visible from the functions inside it.
            if innermost or not isinstance(scope, ast.ClassDef):
                values = self._local_values(module, scope, node.id)
                if self._is_parameter(scope, node.id):
                    if isinstance(scope, ast.Lambda):
                        return None
                    assert not isinstance(scope, ast.ClassDef)
                    if not self._parameter_replaced(scope, node):
                        return scope, values, module, node.id
                if values:
                    return None, values, module, node.id
            innermost = False
            scope = module.owner.get(id(scope))
        module_values = module.assignments.get(node.id)
        if module_values:
            return None, module_values, module, node.id
        imported = self._resolve_import(module, node.id)
        if imported is not None:
            origin, original = imported
            values = origin.assignments.get(original, [])
            if values:
                return None, values, origin, original
        return None

    def _resolve_import(self, module: Module, name: str) -> tuple[Module, str] | None:
        """The module that DEFINES an imported name, through any package that re-exports it."""
        seen: set[tuple[str, str]] = set()
        while (module.rel, name) not in seen:
            seen.add((module.rel, name))
            target = module.imported_from.get(name)
            origin = self.by_name.get(target) if target is not None else None
            if origin is None:
                return None
            original = module.imported_as.get(name) or name
            if original in origin.functions or original in origin.assignments:
                return origin, original
            module, name = origin, original
        return None

    def _module_alias(self, module: Module, node: ast.expr) -> Module | None:
        """The module `plans` names after `from apps.api.billing import plans`."""
        if not isinstance(node, (ast.Name, ast.Attribute)):
            return None
        dotted = ast.unparse(node)
        target = module.imported_from.get(dotted)
        if target is None:
            return None
        original = module.imported_as.get(dotted)
        return self.by_name.get(f"{target}.{original}" if original else target)

    # --- the rule ---------------------------------------------------------------

    def safe(self, node: ast.expr, module: Module) -> bool:
        """True when every character `node` can produce was typed in this repository."""
        if isinstance(node, ast.Constant):
            # ANY constant, not just `str`. `f"...{DASHBOARD_DAYS - 1}..."` splices an int
            # that was typed in this file; a literal is a literal whatever its type.
            return True
        if isinstance(node, ast.JoinedStr):
            return all(
                self.safe(part.value, module)
                and (part.format_spec is None or self.safe(part.format_spec, module))
                for part in node.values
                if isinstance(part, ast.FormattedValue)
            )
        if isinstance(node, ast.IfExp):
            return self.safe(node.body, module) and self.safe(node.orelse, module)
        if isinstance(node, ast.BinOp):
            return self.safe(node.left, module) and self.safe(node.right, module)
        if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
            return all(self.safe(elt, module) for elt in node.elts)
        if isinstance(node, ast.Dict):
            # Both halves: asked bare, nobody has said which of them reaches the text.
            return self._safe_elements(node, module) and self._safe_items(node, module)
        if isinstance(node, (ast.GeneratorExp, ast.ListComp, ast.SetComp)):
            return self.safe(node.elt, module)
        if isinstance(node, ast.DictComp):
            return self.safe(node.key, module) and self.safe(node.value, module)
        if isinstance(node, ast.NamedExpr):
            return self.safe(node.value, module)
        if isinstance(node, _Elements):
            return self._safe_elements(node.value, module)
        if isinstance(node, _Items):
            return self._safe_items(node.value, module)
        if isinstance(node, _Element):
            return self._safe_element(node.value, node.index, module)
        if isinstance(node, ast.Starred):
            return self.safe(node.value, module)
        if isinstance(node, ast.Subscript):
            # Indexing a container of literals yields a literal. The INDEX is irrelevant:
            # whatever it selects, every element was written here.
            return self._safe_items(node.value, module)
        if isinstance(node, ast.Call):
            return self._safe_call(node, module)
        if isinstance(node, ast.Name):
            return self._safe_name(node, module)
        # Attribute reads, subscripts, awaits, comparisons: not text we can vouch for.
        return False

    def _safe_elements(self, node: ast.expr, module: Module) -> bool:
        """True when everything ITERATING `node` yields was typed in this repository."""
        if isinstance(node, ast.Dict):
            return all(
                self.safe(key, module) if key is not None else self._safe_elements(value, module)
                for key, value in zip(node.keys, node.values, strict=True)
            )
        if isinstance(node, ast.DictComp):
            return self.safe(node.key, module)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "keys":
                return self._safe_elements(node.func.value, module)
            if node.func.attr == "values":
                return self._safe_items(node.func.value, module)
        if isinstance(node, ast.Name):
            return self._safe_bound(node, module, "elements")
        if isinstance(node, _Elements):
            # Iterating an iterable of iterables. Both levels hold our own text or neither.
            return self._safe_elements(node.value, module)
        # Lists, tuples, sets, comprehensions and everything else: `safe` already means
        # "every element is ours" for those shapes.
        return self.safe(node, module)

    def _safe_items(self, node: ast.expr, module: Module) -> bool:
        """True when everything INDEXING `node` yields was typed in this repository."""
        if isinstance(node, ast.Dict):
            return all(
                self.safe(value, module) if key is not None else self._safe_items(value, module)
                for key, value in zip(node.keys, node.values, strict=True)
            )
        if isinstance(node, ast.DictComp):
            return self.safe(node.value, module)
        if isinstance(node, ast.IfExp):
            return self._safe_items(node.body, module) and self._safe_items(node.orelse, module)
        if isinstance(node, ast.Name):
            return self._safe_bound(node, module, "items")
        return self.safe(node, module)

    def _safe_element(self, node: ast.expr, index: int, module: Module) -> bool:
        """True when place `index` of the sequence `node` was typed in this repository."""
        if isinstance(node, (ast.Tuple, ast.List)) and not any(
            isinstance(element, ast.Starred) for element in node.elts
        ):
            return index < len(node.elts) and self.safe(node.elts[index], module)
        if isinstance(node, ast.IfExp):
            return self._safe_element(node.body, index, module) and self._safe_element(
                node.orelse, index, module
            )
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and self._bindings(node.func, module) is None
        ):
            targets = self._lookup_functions(module, node.func.id)
            if targets:
                return all(
                    self._returns_safe(origin, definition, index) for origin, definition in targets
                )
        # Iterated rather than indexed: unpacking a dict yields its keys.
        return self._safe_elements(node, module)

    def _values_of(self, node: ast.Name, module: Module) -> list[ast.expr] | None:
        """Every expression `node` could hold, or None when the name does not resolve."""
        found = self._bindings(node, module)
        return None if found is None else found[1]

    def _safe_call(self, node: ast.Call, module: Module) -> bool:
        func = node.func
        if isinstance(func, ast.Attribute) and func.attr in _TEXT_METHODS:
            judge = self._safe_elements if func.attr == "join" else self.safe
            return (
                self.safe(func.value, module)
                and all(judge(a, module) for a in node.args)
                and all(self.safe(k.value, module) for k in node.keywords)
            )
        # PLAIN NAMES ONLY from here. `obj.plan_in_effect_sql(...)` and
        # `module.plan_in_effect_sql(...)` are indistinguishable from the AST, so resolving
        # an ATTRIBUTE call to the module-level function of the same name would let any
        # object with a same-named method inherit that function's verdict. Every SQL helper
        # in this tree is imported and called by its bare name; if one ever needs to be
        # reached through a module alias, that is a deliberate change here, not a silent
        # widening. `_TEXT_METHODS` above is the one exception and it is closed-world.
        if not isinstance(func, ast.Name):
            return False
        name = func.id
        if name in SAFE_IDENTIFIER_CALLS:
            return True
        if name in _CONTAINER_BUILTINS:
            return all(self._safe_elements(a, module) for a in node.args)
        if self._bindings(func, module) is not None:
            return False  # a variable or parameter holding a function we cannot see
        targets = self._lookup_functions(module, name)
        return bool(targets) and all(self._returns_safe(m, d) for m, d in targets)

    def _lookup_functions(self, module: Module, name: str) -> list[tuple[Module, Function]]:
        """Every definition a bare `name` can reach from `module`; methods cannot be reached
        that way."""
        origin, original = module, name
        if name not in module.functions:
            imported = self._resolve_import(module, name)
            if imported is None:
                return []
            origin, original = imported
        return [
            (origin, definition)
            for definition in origin.definitions.get(original, [])
            if not self._is_method(origin, definition)
        ]

    @staticmethod
    def _is_method(module: Module, func: Function) -> bool:
        return isinstance(module.owner.get(id(func)), ast.ClassDef)

    def _returns_safe(self, module: Module, func: Function, place: int | None = None) -> bool:
        """Every value `func` returns, or that value's `place` when the call is unpacked."""
        key = (module.rel, id(func), f"<return {place}>")
        if key in self._in_progress:
            # Recursion: assume safe on the back-edge; the base case decides.
            return True
        self._in_progress.add(key)
        try:
            returns = [
                node.value
                for node in ast.walk(func)
                if isinstance(node, (ast.Return, ast.Yield, ast.YieldFrom))
                and node.value is not None
            ]
            if not returns:
                return False
            if place is None:
                return all(self.safe(value, module) for value in returns)
            return all(self._safe_element(value, place, module) for value in returns)
        finally:
            self._in_progress.discard(key)

    def _safe_name(self, node: ast.Name, module: Module) -> bool:
        if self._bindings(node, module) is None:
            targets = self._lookup_functions(module, node.id)
            return bool(targets) and all(self._returns_safe(m, d) for m, d in targets)
        return self._safe_bound(node, module, "text")

    def _safe_bound(self, node: ast.Name, module: Module, asked: str) -> bool:
        """Is everything `node`'s name can hold ours: what its function's callers pass, and
        what is assigned to it? `asked` says which half of a dict matters."""
        found = self._bindings(node, module)
        if found is None:
            return False
        parameter_of, values, origin, name = found
        if parameter_of is not None and not self._callers_pass_safe_values(
            origin, parameter_of, name, asked
        ):
            return False
        judge = self._judge(asked)
        # Keyed on the list of bindings itself, so two scopes that share a name stay apart.
        key = (origin.rel, id(values), f"{asked}:{name}")
        if key in self._in_progress:
            return True
        self._in_progress.add(key)
        try:
            return all(judge(value, origin) for value in values)
        finally:
            self._in_progress.discard(key)

    def _judge(self, asked: str) -> Callable[[ast.expr, Module], bool]:
        return {"text": self.safe, "elements": self._safe_elements, "items": self._safe_items}[
            asked
        ]

    # --- the interprocedural half ------------------------------------------------

    def _callers_pass_safe_values(
        self, module: Module, func: Function, param: str, asked: str = "text"
    ) -> bool:
        """`param` is spliced into SQL. Its safety lives at the call sites, so go there.

        A function nobody calls answers False: an unreachable splice is not proof of
        anything, and the day somebody calls it the argument goes unchecked. So does one that
        is handed about as a value, because whoever calls it then is not to be found by name.
        """
        key = (module.rel, id(func), f"{asked}:{param}")
        if key in self._in_progress:
            return True
        self._in_progress.add(key)
        try:
            index = self._parameter_index(func, param)
            default = self._default_for(func, param)
            calls = self.call_sites(module, func)
            if not calls or self._handed_about(module, func):
                return False
            bound = self._is_method(module, func) and not any(
                isinstance(d, ast.Name) and d.id == "staticmethod" for d in func.decorator_list
            )
            if bound and index is not None:
                index -= 1  # `self` or `cls`, which the call does not write
            judge = self._judge(asked)
            for caller, call in calls:
                if self._splats_into(call, index, param):
                    return False
                argument = self._argument_for(call, index, param)
                if argument is None:
                    if default is None or not judge(default, module):
                        return False
                elif not judge(argument, caller):
                    return False
            return True
        finally:
            self._in_progress.discard(key)

    def _handed_about(self, module: Module, func: Function) -> bool:
        return any(
            self._reaches(candidate, node, module, func)
            for candidate, node in self._values_by_name.get(func.name, ())
            if not (isinstance(node, ast.Name) and self._bindings(node, candidate) is not None)
        )

    @staticmethod
    def _splats_into(call: ast.Call, index: int | None, param: str) -> bool:
        """Could a `*args` or `**kwargs` we cannot read carry `param`?"""
        if any(keyword.arg == param for keyword in call.keywords):
            return False
        if any(keyword.arg is None for keyword in call.keywords):
            return True
        return index is not None and any(isinstance(a, ast.Starred) for a in call.args[: index + 1])

    @staticmethod
    def _parameter_index(func: ast.FunctionDef | ast.AsyncFunctionDef, param: str) -> int | None:
        positional = [*func.args.posonlyargs, *func.args.args]
        for i, arg in enumerate(positional):
            if arg.arg == param:
                return i
        return None

    @staticmethod
    def _default_for(func: ast.FunctionDef | ast.AsyncFunctionDef, param: str) -> ast.expr | None:
        positional = [*func.args.posonlyargs, *func.args.args]
        offset = len(positional) - len(func.args.defaults)
        for i, arg in enumerate(positional):
            if arg.arg == param and i >= offset:
                return func.args.defaults[i - offset]
        for arg, default in zip(func.args.kwonlyargs, func.args.kw_defaults, strict=True):
            if arg.arg == param:
                return default
        return None

    @staticmethod
    def _argument_for(call: ast.Call, index: int | None, param: str) -> ast.expr | None:
        for keyword in call.keywords:
            if keyword.arg == param:
                return keyword.value
        if index is not None and 0 <= index < len(call.args):
            return call.args[index]
        return None

    def _reaches(self, candidate: Module, node: ast.expr, module: Module, func: Function) -> bool:
        """Can `node`, a callee or a value, be `func`?"""
        if isinstance(node, ast.Name):
            return any(d is func for _, d in self._lookup_functions(candidate, node.id))
        assert isinstance(node, ast.Attribute)
        if self._is_method(module, func):
            return True  # any object may be the one: one more argument is read, none is missed
        origin = self._module_alias(candidate, node.value)
        if origin is None:
            return False
        if node.attr in origin.functions:
            return origin is module
        reexported = self._resolve_import(origin, node.attr)
        return reexported is not None and reexported[0] is module

    def call_sites(self, module: Module, func: Function) -> list[tuple[Module, ast.Call]]:
        """Every call of `func` in the scanned tree, resolved through imports, aliases and
        module attributes rather than matched on the bare name: two helpers may share a name
        and only one is this one."""
        return [
            (candidate, node)
            for candidate, node in self._calls_by_name.get(func.name, ())
            if self._reaches(candidate, node.func, module, func)
        ]


def sql_sites(module: Module) -> list[ast.Call]:
    """Every `text(...)` call, and every driver `.execute` handed a string, with its
    statement as the first argument."""
    resolver: Resolver | None = None
    driver = module.imports_driver()
    sites: list[ast.Call] = []
    for node in module.nodes:
        if isinstance(node, ast.Call) and node.args:
            callee = node.func
            name = callee.id if isinstance(callee, ast.Name) else getattr(callee, "attr", None)
            if name == SQL_SINK or (driver and name in DRIVER_ONLY_EXECUTE):
                sites.append(node)
            elif isinstance(callee, ast.Attribute) and name in SPLICING_METHODS:
                sites.extend(ast.copy_location(ast.Call(callee, [a], []), node) for a in node.args)
            elif isinstance(callee, ast.Attribute) and name in DRIVER_EXECUTE:
                resolver = resolver or Resolver([module])
                if _string_shaped(node.args[0], module, resolver) or (
                    driver and not _is_construct(node.args[0], module)
                ):
                    sites.append(node)
    return sites


def _annotation(node: ast.expr, module: Module) -> str | None:
    """How the parameter `node` names is annotated, when it names one."""
    scope = module.owner.get(id(node))
    if not isinstance(node, ast.Name) or not isinstance(
        scope, (ast.FunctionDef, ast.AsyncFunctionDef)
    ):
        return None
    for arg in [*scope.args.posonlyargs, *scope.args.args, *scope.args.kwonlyargs]:
        if arg.arg == node.id and arg.annotation is not None:
            return ast.unparse(arg.annotation)
    return None


def _is_construct(node: ast.expr, module: Module) -> bool:
    """A statement built by a call is judged where its text is; so is a `TextClause` handed on."""
    return isinstance(node, ast.Call) or _annotation(node, module) == "TextClause"


def _string_shaped(node: ast.expr, module: Module, resolver: Resolver, depth: int = 0) -> bool:
    """Could `node` evaluate to a `str`? Syntactic, and deliberately generous: a site
    recognised here is then held to the same literal-derived rule as `text()`."""
    if depth > 8:
        return False
    if isinstance(node, ast.Constant):
        return isinstance(node.value, str)
    if isinstance(node, ast.JoinedStr):
        return True
    if isinstance(node, ast.BinOp):
        return _string_shaped(node.left, module, resolver, depth + 1) or _string_shaped(
            node.right, module, resolver, depth + 1
        )
    if isinstance(node, ast.IfExp):
        return _string_shaped(node.body, module, resolver, depth + 1) or _string_shaped(
            node.orelse, module, resolver, depth + 1
        )
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        return node.func.attr in _TEXT_METHODS and _string_shaped(
            node.func.value, module, resolver, depth + 1
        )
    if isinstance(node, ast.Name):
        if _annotation(node, module) == "str":
            return True
        values = resolver._values_of(node, module) or []
        return any(_string_shaped(value, module, resolver, depth + 1) for value in values)
    return False


def forbidden_sink_uses(modules: list[Module]) -> list[str]:
    """A second raw-SQL door would make every verdict here partial."""
    offenders: list[str] = []
    for module in modules:
        for node in module.nodes:
            if isinstance(node, ast.Call):
                callee = node.func
                name = callee.id if isinstance(callee, ast.Name) else getattr(callee, "attr", None)
                if name in FORBIDDEN_SINKS:
                    offenders.append(f"{module.rel}:{node.lineno}: {name}() bypasses this check")
    return offenders


#: Every name that can turn a string into SQL. Matching is BY NAME, so a sink that is
#: imported under another name (`from sqlalchemy import text as t`) or called with its
#: statement as a keyword (`text(text=...)`) would produce no site and a clean report;
#: both spellings are refused outright instead of being taught to the resolver.
_SINK_NAMES: frozenset[str] = frozenset({SQL_SINK, *FORBIDDEN_SINKS})


def disguised_sink_uses(modules: list[Module]) -> list[str]:
    """Spellings of a sink that `sql_sites` cannot see."""
    offenders: list[str] = []
    for module in modules:
        callees = {id(node.func) for node in module.nodes if isinstance(node, ast.Call)}
        for node in module.nodes:
            if isinstance(node, (ast.Name, ast.Attribute)) and id(node) not in callees:
                if _is_the_sink(node, module):
                    offenders.append(
                        f"{module.rel}:{node.lineno}: `{SQL_SINK}` handed about as a value, "
                        "which this check cannot follow; call it where the statement is written"
                    )
            elif isinstance(node, (ast.ImportFrom, ast.Import)):
                for alias in node.names:
                    original = alias.name.rsplit(".", 1)[-1]
                    if original in _SINK_NAMES and alias.asname not in (None, original):
                        offenders.append(
                            f"{module.rel}:{node.lineno}: `{original}` imported as "
                            f"`{alias.asname}`, which this check cannot follow"
                        )
            elif isinstance(node, ast.Call) and not node.args and node.keywords:
                callee = node.func
                name = callee.id if isinstance(callee, ast.Name) else getattr(callee, "attr", None)
                if name == SQL_SINK and any(k.arg == "text" for k in node.keywords):
                    offenders.append(
                        f"{module.rel}:{node.lineno}: `text(text=...)` hides the statement "
                        "from this check; pass it positionally"
                    )
    return offenders


def _is_the_sink(node: ast.Name | ast.Attribute, module: Module) -> bool:
    """Is this SQLAlchemy's `text` itself, rather than something else of that name?"""
    if not isinstance(node.ctx, ast.Load):
        return False
    if isinstance(node, ast.Attribute):
        return (
            node.attr == SQL_SINK
            and isinstance(node.value, ast.Name)
            and module.imported_from.get(node.value.id) == "sqlalchemy"
            and not module.imported_as.get(node.value.id)
        )
    if node.id != SQL_SINK or module.imported_from.get(SQL_SINK) != "sqlalchemy":
        return False
    return Resolver([module])._bindings(node, module) is None


def audit(modules: list[Module] | None = None) -> list[Finding]:
    """Every SQL string whose text this check cannot trace back to our own source."""
    modules = modules if modules is not None else load_modules()
    resolver = Resolver(modules)
    findings: list[Finding] = []
    for module in modules:
        for call in sql_sites(module):
            statement = call.args[0]
            if resolver.safe(statement, module):
                continue
            findings.append(
                Finding(
                    path=module.rel,
                    line=call.lineno,
                    expression=_snippet(statement),
                    because="SQL text this check cannot trace to a literal in this repo",
                )
            )
    return findings


def _snippet(node: ast.expr, width: int = 140) -> str:
    rendered = " ".join(ast.unparse(node).split())
    return rendered if len(rendered) <= width else rendered[: width - 1] + "…"


def stale_allowances(findings: list[Finding]) -> list[str]:
    """An allowance for a site that is now clean, or that no longer exists. The registry
    may only shrink — the failure mode it prevents is an exemption outliving the code it
    excused and then silently covering whatever moved onto that line."""
    live = {finding.site for finding in findings}
    return sorted(site for site in SPLICE_ALLOWANCES if site not in live)


def thin_reasons() -> list[str]:
    return sorted(
        f"{site}: reason is {len(reason)} characters; {_MIN_REASON} is the floor"
        for site, reason in SPLICE_ALLOWANCES.items()
        if len(reason.strip()) < _MIN_REASON
    )


def main() -> int:
    try:
        modules = load_modules()
    except RawSqlError as exc:
        print(f"FAIL check_raw_sql: {exc}", file=sys.stderr)
        return 2

    problems: list[str] = []
    problems.extend(forbidden_sink_uses(modules))
    problems.extend(disguised_sink_uses(modules))

    findings = audit(modules)
    if not sql_sites_exist(modules):
        print(
            "FAIL check_raw_sql: found no SQL statement anywhere. Statement discovery "
            "is broken — fix it rather than believing the clean report.",
            file=sys.stderr,
        )
        return 2

    problems.extend(thin_reasons())
    problems.extend(
        f"{site}: allowance no longer matches a finding" for site in stale_allowances(findings)
    )
    problems.extend(str(f) for f in findings if f.site not in SPLICE_ALLOWANCES)

    if problems:
        print(
            "FAIL check_raw_sql — SQL built from something other than our own source:",
            file=sys.stderr,
        )
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        print(
            "\n  Bind values as `:name` parameters. If the splice is an IDENTIFIER, put it "
            "through `_identifier()`. If it is a fragment passed by callers, the callers "
            "must pass literals — this check reads them.",
            file=sys.stderr,
        )
        return 1

    print(
        f"OK check_raw_sql: {sum(len(sql_sites(m)) for m in modules)} SQL statements, "
        "all literal-derived"
    )
    return 0


def sql_sites_exist(modules: list[Module]) -> bool:
    return any(sql_sites(module) for module in modules)


if __name__ == "__main__":
    # Every syntax tree is kept until the end, so the collector has nothing to find in them.
    gc.disable()
    raise SystemExit(main())
