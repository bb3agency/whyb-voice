"""Which pages of a website to read, and what they say between them (D-1348): the part of
`kb_site` that needs no network and no database.

The words that rank a page and the ones that leave it out are data
(`whyb_shared/page_words.json`). An address is compared as `address_key` gives it, so that
`http://www.` and `https://`, `/index.html` and `/`, and a link with a campaign's tag on it are one
page and not two.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from typing import Final
from urllib.parse import unquote, urljoin
from xml.etree import ElementTree

import httpx
from whyb_shared import page_words
from whyb_shared.page_words import PageKind

from apps.workers.document_text import declares_doctype
from apps.workers.web_page import tells_how_to_reach

# --- addresses ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Site:
    """One website: a host, or the part of a shared one that is this business's
    (`sites.google.com/view/its-name`)."""

    host: str
    under: str = ""

    @property
    def key(self) -> str:
        return self.host + self.under

    def holds(self, url: str) -> bool:
        parsed = _parsed(url)
        if parsed is None or _host(parsed) != self.host:
            return False
        path = unquote(parsed.path)
        return not self.under or path == self.under or path.startswith(f"{self.under}/")


def _parsed(url: str) -> httpx.URL | None:
    try:
        parsed = httpx.URL(url)
    except (httpx.InvalidURL, UnicodeError):
        return None
    return parsed if parsed.scheme in ("http", "https") and parsed.host else None


def _host(url: httpx.URL) -> str:
    return url.host.casefold().removeprefix("www.").rstrip(".")


def site_of(url: str) -> Site | None:
    parsed = _parsed(url)
    if parsed is None:
        return None
    host = _host(parsed)
    if host in page_words.items("shared_hosts"):
        return Site(host, unquote(parsed.path).rstrip("/"))
    return Site(host)


def front_page_of(url: str) -> str:
    """The address a site's reading starts from: its host's own, or the shared one as given."""
    parsed, site = _parsed(url), site_of(url)
    if parsed is None or site is None or site.under:
        return url
    return str(parsed.copy_with(path="/", query=None, fragment=None, username="", password=""))


def tidy(url: str) -> str:
    """The address as it is kept and opened: without the part after `#` and without what only
    tells the site where its visitor came from."""
    parsed = _parsed(url)
    if parsed is None:
        return url
    # Taken apart as text, so that what stays is spelled exactly as the site spells it.
    pairs = [pair for pair in parsed.query.decode("ascii", "ignore").split("&") if pair]
    kept = [pair for pair in pairs if _name_of(pair) not in page_words.items("tracking_queries")]
    query = "&".join(kept).encode() if kept else None
    if parsed.path == "/":
        parsed = parsed.copy_with(path="/")
    return str(parsed.copy_with(fragment=None, query=query))


def _name_of(pair: str) -> str:
    return unquote(pair.split("=", 1)[0]).casefold()


def address_key(url: str) -> str:
    """The same for every way of writing one page's address."""
    parsed = _parsed(tidy(url))
    if parsed is None:
        return url
    path = unquote(parsed.path)
    folder, _, last = path.rpartition("/")
    if last.casefold() in page_words.items("front_pages"):
        path = folder
    pairs = sorted(unquote(pair) for pair in parsed.query.decode("ascii", "ignore").split("&"))
    query = "&".join(pair for pair in pairs if pair)
    return f"{_host(parsed)}{path.rstrip('/')}{f'?{query}' if query else ''}"


def loose_key(url: str) -> str:
    """The same for `About-Us.html` and `aboutus.html`, which are often one page's old and new
    address, and sometimes two pages: a reason to compare them, never to leave one out."""
    path, _, query = address_key(url).partition("?")
    return f"{page_words.spoken(_without_ending(path)).replace(' ', '')}?{query}"


_ENDING: Final = re.compile(r"\.([a-z][a-z0-9]{1,4})$", re.IGNORECASE)


def _without_ending(path: str) -> str:
    found = _ENDING.search(path)
    if found and found.group(1).casefold() in page_words.items("page_endings"):
        return path[: found.start()]
    return path


def is_document(url: str) -> bool:
    """A file such as a PDF, whose words are read when it is uploaded."""
    parsed = _parsed(url)
    found = _ENDING.search(unquote(parsed.path)) if parsed else None
    return bool(found and found.group(1).casefold() in page_words.items("document_endings"))


# --- robots.txt (RFC 9309) ---------------------------------------------------------------

#: More rules than this are not read: a small business's file has ten.
_MOST_RULES: Final = 2_000


@dataclass(frozen=True, slots=True)
class Robots:
    #: (allowed, the path it is about)
    rules: tuple[tuple[bool, str], ...] = ()
    sitemaps: tuple[str, ...] = ()

    def allows(self, url: str) -> bool:
        """The longest rule that matches decides, and allowing wins a tie (section 2.2.2)."""
        parsed = _parsed(url)
        if parsed is None:
            return False
        path = unquote(parsed.raw_path.decode("ascii", "ignore")) or "/"
        best = max(
            ((len(rule), allowed) for allowed, rule in self.rules if _rule_matches(rule, path)),
            default=(0, True),
        )
        return best[1]


#: A robots.txt that could not be had: everything is left alone (section 2.3.1.4).
KEEP_OUT: Final = Robots(rules=((False, "/"),))


def _rule_matches(rule: str, path: str) -> bool:
    """`*` is any run of characters and a final `$` the end of the path. Piece by piece rather than
    as a regular expression, which a rule of many `*` would make take for ever."""
    ends = rule.endswith("$")
    first, *rest = (rule[:-1] if ends else rule).split("*")
    if not path.startswith(first):
        return False
    at = len(first)
    if not rest:
        return not ends or at == len(path)
    for piece in rest[:-1]:
        found = path.find(piece, at)
        if found < 0:
            return False
        at = found + len(piece)
    if ends:
        return len(path) - len(rest[-1]) >= at and path.endswith(rest[-1])
    return path.find(rest[-1], at) >= 0


def read_robots(body: str, *, agent: str) -> Robots:
    """The rules for `agent`, else those for everybody, and the sitemaps named."""
    ours: list[tuple[bool, str]] = []
    everybodys: list[tuple[bool, str]] = []
    sitemaps: list[str] = []
    named: set[str] = set()
    found_us = naming = False
    for line in body.splitlines():
        name, colon, value = line.split("#", 1)[0].partition(":")
        name, value = name.strip().casefold(), value.strip()
        if not colon:
            continue
        if name == "user-agent":
            if not naming:
                named = set()
            naming = True
            token = re.match(r"[a-z_\-]+|\*", value.casefold())
            named.add(token.group(0) if token else "")
            found_us = found_us or agent.casefold() in named
        elif name in ("allow", "disallow"):
            naming = False
            # An empty Disallow forbids nothing.
            if value and len(ours) + len(everybodys) < _MOST_RULES:
                rule = (name == "allow", unquote(value))
                if agent.casefold() in named:
                    ours.append(rule)
                elif "*" in named:
                    everybodys.append(rule)
        elif name == "sitemap" and value:
            sitemaps.append(value)
    return Robots(tuple(ours if found_us else everybodys), tuple(sitemaps))


# --- sitemaps ----------------------------------------------------------------------------


def read_sitemap(body: bytes, *, most: int) -> tuple[list[str], list[str]]:
    """`(pages, further sitemaps)` a sitemap names; nothing for a file that is not one. A DOCTYPE
    is refused before the parse, which closes entity expansion (`document_text`)."""
    raw = body.lstrip(b"\xef\xbb\xbf \t\r\n")
    if not raw.startswith(b"<") or declares_doctype(raw):
        return [], []
    try:
        root = ElementTree.fromstring(raw)
    except ElementTree.ParseError:
        return [], []
    sort = root.tag.rsplit("}", 1)[-1]
    if sort not in ("urlset", "sitemapindex"):
        return [], []
    found: list[str] = []
    for entry in root:
        for part in entry:
            if part.tag.rsplit("}", 1)[-1] == "loc" and (part.text or "").strip():
                found.append(str(part.text).strip())
                break
        if len(found) >= most:
            break
    return (found, []) if sort == "urlset" else ([], found)


# --- which pages matter ------------------------------------------------------------------

#: The pages read of one repeated address pattern, a list of doctors or of products.
SAME_PATTERN: Final = 3
#: From this many addresses a pattern is such a list. Fewer are the business's own few services,
#: each of which a caller may ask about.
REPEATED_FROM: Final = 7
#: A link's words longer than this are a whole card, not the name of the page.
_LINK_WORDS: Final = 8


def kind_of(url: str, words: str = "") -> PageKind | None:
    """What sort of page an address opens, by its own words and its link's; None for one that is
    not worth a caller's while (signing in, a cart, a file, an archive)."""
    parsed = _parsed(url)
    if parsed is None:
        return None
    path = unquote(parsed.path)
    names = {_name_of(p) for p in parsed.query.decode("ascii", "ignore").split("&") if p}
    if names & page_words.items("leave_out_queries"):
        return None
    if any(re.search(pattern, path) for pattern in page_words.items("leave_out_paths")):
        return None
    ending = _ENDING.search(path)
    if ending and ending.group(1).casefold() not in page_words.items("page_endings"):
        return None
    steps = [page_words.spoken(step) for step in _without_ending(path).split("/") if step]
    if any(step in page_words.spoken_items("leave_out_steps") for step in steps):
        return None
    link = page_words.spoken(words) if len(words.split()) <= _LINK_WORDS else ""
    own = f"{steps[-1] if steps else ''}\n{link}"
    everything = "\n".join([*steps, link])
    sorts = {kind.kind: kind for kind in page_words.kinds()}
    if sorts["rules"].words.search(own):
        return sorts["rules"]
    if page_words.phrases("leave_out_words").search(everything):
        return None
    # A post about prices is a post.
    if sorts["news"].words.search("\n".join(steps[:-1])):
        return sorts["news"]
    for where in (own, everything):
        for kind in page_words.kinds():
            if kind.words.search(where):
                return kind
    return sorts["other"]


def pattern_of(url: str) -> str:
    """What the addresses of one list share, or "" for a page that stands alone."""
    parsed = _parsed(url)
    if parsed is None:
        return ""
    steps = [re.sub(r"\d+", "#", step) for step in unquote(parsed.path).split("/") if step]
    names = sorted({_name_of(p) for p in parsed.query.decode("ascii", "ignore").split("&") if p})
    if names:
        return f"/{'/'.join(steps)}?{'&'.join(names)}"
    if len(steps) > 1:
        return f"/{'/'.join(steps[:-1])}/*"
    first, _, more = page_words.spoken(steps[0] if steps else "").partition(" ")
    return f"/{first} *" if more else ""


@dataclass(frozen=True, slots=True)
class Candidate:
    url: str
    kind: PageKind
    #: Links from the front page.
    depth: int
    order: int
    pattern: str


@dataclass(slots=True)
class Plan:
    """The pages found and not read yet, the most useful first."""

    site: Site
    robots: Robots = field(default_factory=Robots)
    _waiting: dict[str, Candidate] = field(default_factory=dict)
    _seen: set[str] = field(default_factory=set)
    _addresses: Counter[str] = field(default_factory=Counter)
    _taken: Counter[str] = field(default_factory=Counter)
    _kinds: Counter[str] = field(default_factory=Counter)
    documents: set[str] = field(default_factory=set)

    def knows(self, url: str) -> None:
        """A page read already, or being read: never offered again."""
        key = address_key(url)
        self._waiting.pop(key, None)
        if key not in self._seen:
            self._seen.add(key)
            self._addresses[pattern_of(url)] += 1

    def add(self, url: str, words: str = "", *, depth: int) -> None:
        url = tidy(url)
        if not self.site.holds(url):
            return
        if is_document(url):
            self.documents.add(address_key(url))
            return
        key = address_key(url)
        held = self._waiting.get(key)
        if key in self._seen and held is None:
            return
        kind = kind_of(url, words)
        if kind is None or not self.robots.allows(url):
            return
        if held is None:
            self._seen.add(key)
            pattern = pattern_of(url)
            self._addresses[pattern] += 1
            self._waiting[key] = Candidate(url, kind, depth, len(self._seen), pattern)
        elif kind.rank < held.kind.rank:
            # The same page by a link whose words say more of it ("Fees" for /page?id=4).
            self._waiting[key] = Candidate(held.url, kind, held.depth, held.order, held.pattern)

    def pick(self) -> Candidate | None:
        """The next page to read. One of each sort in turn, so that twelve services do not push
        out the page with the address."""
        best = min(self._worth(), key=self._turn, default=None)
        if best is not None:
            del self._waiting[address_key(best.url)]
            self._kinds[best.kind.kind] += 1
            self._taken[best.pattern] += 1
        return best

    def left(self) -> int:
        """How many pages worth reading are waiting."""
        return len(self._worth())

    def _worth(self) -> list[Candidate]:
        room = {
            pattern: SAME_PATTERN - self._taken[pattern]
            for pattern, addresses in self._addresses.items()
            if pattern and addresses >= REPEATED_FROM
        }
        worth = []
        for candidate in sorted(self._waiting.values(), key=self._turn):
            if (left := room.get(candidate.pattern)) is not None:
                if left <= 0:
                    continue
                room[candidate.pattern] = left - 1
            worth.append(candidate)
        return worth

    def _turn(self, candidate: Candidate) -> tuple[int, int, int, int]:
        kind = candidate.kind
        return (self._kinds[kind.kind] + kind.after, kind.rank, candidate.depth, candidate.order)


def absolute(href: str, *, page: str, base: str = "") -> str:
    """Where a link on `page` leads, or "" for one that opens no page."""
    try:
        return urljoin(urljoin(page, base), href)
    except ValueError:
        return ""


# --- what the pages say between them -----------------------------------------------------

#: A site smaller than this repeats itself by chance.
_PAGES_TO_COMPARE: Final = 4
#: A repeated line shorter than this may be the heading of what follows it ("Fees").
_SHORT_WORDS: Final = 8


def said_alike(words: str) -> str:
    """Words as they are compared: their case and their spaces do not count."""
    return " ".join(words.split()).casefold()


def on_most_pages(pages: Sequence[Sequence[str]]) -> frozenset[str]:
    """What stands on half of the pages or more, `said_alike`: a footer no element called one, an
    offer above every page."""
    if len(pages) < _PAGES_TO_COMPARE:
        return frozenset()
    counted = Counter(block for page in pages for block in {said_alike(b) for b in page})
    return frozenset(block for block, count in counted.items() if count * 2 >= len(pages))


def blocks_of_its_own(blocks: Sequence[str], elsewhere: Callable[[str], bool]) -> list[str]:
    """A page's blocks without those kept with another page (`elsewhere`, asked `said_alike`). A
    short one stays above words of the page's own: every service's "Fees" is the same line, and
    "500 rupees" alone says nothing."""
    repeated = [elsewhere(said_alike(block)) for block in blocks]
    return [
        block
        for at, block in enumerate(blocks)
        if not repeated[at]
        or (len(block.split()) < _SHORT_WORDS and at + 1 < len(blocks) and not repeated[at + 1])
    ]


@dataclass(frozen=True, slots=True)
class KeptElsewhere:
    """Which blocks of a page read again were left with another page of its site: what the others
    hold and this page, when it was read before, did not. A short line with a figure in it is new
    on this page as likely as not, and is kept unless it only tells how to reach the business."""

    held: str
    others: str
    lines: frozenset[str]

    @classmethod
    def among(cls, held: Iterable[str], others: Iterable[str]) -> KeptElsewhere:
        theirs = "\n\n".join(others)
        return cls(
            held=said_alike("\n\n".join(held)),
            others=said_alike(theirs),
            lines=frozenset(said_alike(line) for line in re.split(r"\n\s*\n", theirs)),
        )

    def __call__(self, block: str) -> bool:
        if block in self.held:
            return False
        if len(block.split()) >= _SHORT_WORDS:
            return block in self.others
        figure = any(ch.isdigit() for ch in block)
        return block in self.lines and (not figure or tells_how_to_reach(block))


_TITLE_CUT: Final = re.compile(r"\s*[|\u00b7\u00bb]\s*|\s+[\-\u2013\u2014:]+\s+")


#: The first part of a title shorter than this is not a name by itself.
_LEAST_NAME: Final = 4


def names_of(titles: Sequence[tuple[str, str]]) -> list[str]:
    """A name for each page from its `(title, first heading)`: "Fees" of "Fees | Example Clinic",
    the part most of the site's titles share being the site's. "" where a page has neither."""
    cut = [[part for part in _TITLE_CUT.split(title) if part.strip()] for title, _ in titles]
    shared = Counter(part.casefold() for parts in cut for part in set(parts))
    names = []
    for parts, (_title, heading) in zip(cut, titles, strict=True):
        own = [p for p in parts if len(titles) < 3 or shared[p.casefold()] * 2 < len(titles)]
        name = own[0] if own else heading
        if own[1:] and len(name) < _LEAST_NAME:
            # "Top - Notch Dental Services" was one name.
            name = f"{name} - {own[1]}"
        names.append(" ".join(name.split()))
    return names


__all__ = [
    "KEEP_OUT",
    "REPEATED_FROM",
    "SAME_PATTERN",
    "Candidate",
    "KeptElsewhere",
    "Plan",
    "Robots",
    "Site",
    "absolute",
    "address_key",
    "blocks_of_its_own",
    "front_page_of",
    "kind_of",
    "loose_key",
    "names_of",
    "on_most_pages",
    "read_robots",
    "read_sitemap",
    "said_alike",
    "site_of",
    "tidy",
]
