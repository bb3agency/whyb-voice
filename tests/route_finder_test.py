"""The route finder answers exactly what the framework's own search answers, and is short.

`apps/api/core/route_finder.py` sends a request straight to its router. The whole mounted api
is walked here: every path with every method, and the shapes that are nobody's.
"""

from __future__ import annotations

import re
from collections.abc import Iterator

import pytest
from apps.api.core.route_finder import RouteFinder, RouteTree, install_route_finder
from apps.api.main import app
from fastapi import APIRouter, FastAPI
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.routing import BaseRoute, Match, Route
from starlette.types import Scope

METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD")


def _scope(path: str, method: str) -> Scope:
    return {"type": "http", "path": path, "method": method, "headers": [], "query_string": b""}


def _ordinary(routes: list[BaseRoute], path: str, method: str) -> BaseRoute | None:
    """Starlette's search: the first mounted route that says FULL."""
    for route in routes:
        if route.matches(_scope(path, method))[0] is Match.FULL:
            return route
    return None


def _paths() -> Iterator[str]:
    seen: set[str] = set()
    for context in iter_route_contexts(app.router.routes):
        if context.path is None:
            continue
        for value in ("0199a5c3-c877-7572-973c-1c600634ae23", "summary", "7"):
            path = re.sub(r"\{[^}]*\}", value, context.path)
            if path not in seen:
                seen.add(path)
                yield path


def test_no_router_that_holds_a_path_is_left_out() -> None:
    """The one thing the finder must never do: miss a router the ordinary search would have
    asked first."""
    tree = RouteTree(app.router.routes)
    patterns = [
        [context.path_regex for context in iter_route_contexts([route])]
        for route in app.router.routes
    ]
    paths = [*_paths(), "/", "", "/v1", "/v1/", "/v1/nothing", "//v1/agents", "/v1/agents//"]
    assert len(paths) > 800
    for path in paths:
        holding = [
            route
            for route, theirs in zip(app.router.routes, patterns, strict=True)
            if any(pattern.match(path) for pattern in theirs)
        ]
        candidates = list(tree.candidates(path))
        assert [route for route in candidates if route in holding] == holding, path


def test_a_path_goes_where_the_ordinary_search_sends_it() -> None:
    finder = RouteFinder(app.router, app.router.app)
    for path in [*list(_paths())[::60], "/v1/nothing", "/v1/agents/"]:
        for method in METHODS:
            assert finder._find(_scope(path, method)) is _ordinary(
                app.router.routes, path, method
            ), (method, path)


def test_a_path_is_asked_of_few_routers() -> None:
    """The gain itself: some 160 routers are mounted, and a path asks the ones that could
    hold it. The number goes up only when many routers share one shape of path."""
    tree = RouteTree(app.router.routes)
    asked = {path: sum(1 for _ in tree.candidates(path)) for path in _paths()}
    assert len(app.router.routes) > 100
    assert max(asked.values()) <= 6, sorted(asked.items(), key=lambda kv: -kv[1])[:5]
    assert sum(asked.values()) / len(asked) < 1.5


@pytest.fixture
def small() -> FastAPI:
    made = FastAPI()
    first, second = APIRouter(prefix="/things"), APIRouter()

    @first.get("/{thing_id}")
    async def one(thing_id: str) -> dict[str, str]:
        return {"one": thing_id}

    @second.get("/things/special")
    async def special() -> dict[str, str]:
        return {"special": "yes"}

    @second.get("/files/{name:path}")
    async def file(name: str) -> dict[str, str]:
        return {"file": name}

    @second.post("/things/{thing_id}")
    async def change(thing_id: str) -> dict[str, str]:
        return {"changed": thing_id}

    made.include_router(first)
    made.include_router(second)
    install_route_finder(made)
    return made


def test_the_order_of_mounting_and_the_refusals_stay_the_frameworks(small: FastAPI) -> None:
    with TestClient(small) as client:
        # Mounted first wins, although the second router holds the path word for word.
        assert client.get("/things/special").json() == {"one": "special"}
        # Two routers, one path: each method finds its own.
        assert client.post("/things/a").json() == {"changed": "a"}
        assert client.get("/files/a/b/c.txt").json() == {"file": "a/b/c.txt"}
        assert client.delete("/things/a").status_code == 405
        assert client.get("/nothing").status_code == 404
        moved = client.get("/things/a/", follow_redirects=False)
        assert moved.status_code == 307
        assert moved.headers["location"].endswith("/things/a")


def test_a_router_mounted_later_is_found(small: FastAPI) -> None:
    with TestClient(small) as client:
        assert client.get("/late").status_code == 404
        late = APIRouter()

        @late.get("/late")
        async def answer(request: Request) -> dict[str, bool]:
            return {"router": request.scope["router"] is small.router}

        small.include_router(late)
        assert client.get("/late").json() == {"router": True}


def test_a_route_whose_paths_cannot_be_read_is_always_asked() -> None:
    class Odd(BaseRoute):
        pass

    odd = Odd()
    tree = RouteTree([odd, Route("/a", endpoint=lambda request: None)])
    assert list(tree.candidates("/zzz")) == [odd]
