"""Goes straight to the router that serves a path, instead of asking every router in turn.

Starlette tries the mounted routers one by one and FastAPI tries every route inside each, so
with this API's 850 routes a request near the end of the list spent about a third of its
computing on refusals. The finder keeps the paths in a tree of their segments and asks only
the routers that hold a path of that shape.

IT NEVER ANSWERS BY ITSELF. It hands a request over only when a router says FULL match, which
is the first answer the ordinary search would have found too: the tree returns every router
whose paths could fit, in the order they were mounted. Everything else (an unknown path, a
wrong method, a missing slash, a path of a kind the tree does not hold) goes to the ordinary
search unchanged, so a 404, a 405 and a redirect stay the framework's own.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator, Sequence
from typing import Final

from fastapi import FastAPI
from fastapi.routing import iter_route_contexts
from starlette.routing import BaseRoute, Match, Router
from starlette.types import ASGIApp, Receive, Scope, Send

_PARAMETER: Final = re.compile(r"\{[^}:]*(:[^}]*)?\}")


class _Node:
    __slots__ = ("any", "ends", "literal", "rest")

    def __init__(self) -> None:
        self.literal: dict[str, _Node] = {}
        #: A segment holding a parameter: the router's own pattern decides what it takes.
        self.any: _Node | None = None
        #: The mounted routers with a path that ends here.
        self.ends: set[int] = set()
        #: And those with a `{name:path}` from here on, which takes any number of segments.
        self.rest: set[int] = set()


class RouteTree:
    """Which of `routes` hold a path of a given shape."""

    def __init__(self, routes: Sequence[BaseRoute]) -> None:
        self._routes = tuple(routes)
        self._root = _Node()
        for index, route in enumerate(self._routes):
            for path in _paths(route):
                self._add(path, index)

    def _add(self, path: str | None, index: int) -> None:
        node = self._root
        if path is None:
            node.rest.add(index)
            return
        for segment in path.split("/"):
            if any(kind == ":path" for kind in _PARAMETER.findall(segment)):
                node.rest.add(index)
                return
            if "{" in segment:
                node.any = node.any or _Node()
                node = node.any
            else:
                node = node.literal.setdefault(segment, _Node())
        node.ends.add(index)

    def candidates(self, path: str) -> Iterator[BaseRoute]:
        found: set[int] = set(self._root.rest)
        nodes = [self._root]
        for segment in path.split("/"):
            reached: list[_Node] = []
            for node in nodes:
                literal = node.literal.get(segment)
                if literal is not None:
                    reached.append(literal)
                if node.any is not None:
                    reached.append(node.any)
            if not reached:
                nodes = []
                break
            for node in reached:
                found |= node.rest
            nodes = reached
        for node in nodes:
            found |= node.ends
        return (self._routes[index] for index in sorted(found))


def _paths(route: BaseRoute) -> Iterable[str | None]:
    """The paths under one mounted route; `None` for one the tree cannot read, which is then
    asked on every request."""
    contexts = list(iter_route_contexts([route]))
    return [context.path for context in contexts] if contexts else [None]


class RouteFinder:
    def __init__(self, router: Router, otherwise: ASGIApp) -> None:
        self._router = router
        self._otherwise = otherwise
        self._tree: RouteTree | None = None
        self._mounted = 0

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and not scope.get("root_path"):
            route = self._find(scope)
            if route is not None:
                await route.handle(scope, receive, send)
                return
        await self._otherwise(scope, receive, send)

    def _find(self, scope: Scope) -> BaseRoute | None:
        path = str(scope["path"])
        if "\n" in path:
            # `$` in a route's pattern also accepts a final line break, which the tree does not.
            return None
        if self._tree is None or self._mounted != len(self._router.routes):
            self._mounted = len(self._router.routes)
            self._tree = RouteTree(self._router.routes)
        for route in self._tree.candidates(path):
            match, child_scope = route.matches(scope)
            if match is Match.FULL:
                scope.setdefault("router", self._router)
                scope.update(child_scope)
                return route
        return None


def install_route_finder(app: FastAPI) -> None:
    """Call once every router is mounted; one mounted later is found too."""
    app.router.middleware_stack = RouteFinder(app.router, app.router.middleware_stack)


__all__ = ["RouteFinder", "RouteTree", "install_route_finder"]
