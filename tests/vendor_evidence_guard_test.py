"""The vendor documentation we cite stays byte for byte what the vendor served.

`own-loop-findings/` holds copies of vendors' pages, and each `MANIFEST.json` in it records a
`sha256` per page. That hash is why a finding may cite `own-loop-findings/<date>/<page>:<line>`
and be believed. ruff formats Python code blocks inside Markdown, so without an exclusion
`uv run ruff format .` rewrites the vendor's own code samples in place, with no error anywhere.

THREE GUARDS, and they fail for different reasons on purpose:

- **the hashes**: every page a manifest names is on disk with the recorded hash;
- **the exclusion**: ruff cannot reach the tree, asserted by asking ruff rather than by reading
  the config back, because an exclude entry that stops working still reads correctly there;
- **the image**: the copies are evidence for people, and nothing reads them at runtime.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path
from typing import Final

REPO_ROOT: Final = Path(__file__).resolve().parent.parent
COPIES: Final = REPO_ROOT / "own-loop-findings"


def _recorded() -> dict[Path, str]:
    """Every page a manifest names, with the hash of the bytes that were fetched."""
    pages: dict[Path, str] = {}
    for manifest in sorted(COPIES.rglob("MANIFEST.json")):
        raw = json.loads(manifest.read_text(encoding="utf-8"))
        named = (
            raw["sha256"]
            if "sha256" in raw
            else {page["path"]: page["sha256"] for page in raw["pages"]}
        )
        pages |= {manifest.parent / rel: digest for rel, digest in named.items()}
    return pages


def test_no_page_has_drifted_from_the_bytes_somebody_recorded() -> None:
    recorded = _recorded()
    # A moved or emptied tree would otherwise pass every assertion below with nothing to check.
    assert len(recorded) > 600, f"the manifests describe only {len(recorded)} pages"

    missing = sorted(str(page) for page in recorded if not page.is_file())
    assert missing == [], f"a manifest names pages that are not on disk: {missing[:5]}"
    changed = sorted(
        str(page.relative_to(REPO_ROOT))
        for page, digest in recorded.items()
        if hashlib.sha256(page.read_bytes()).hexdigest() != digest
    )
    assert changed == [], (
        f"vendor pages were modified in place: {changed[:5]}. Restore them from git. Do NOT "
        "regenerate the manifest: that converts damage into the record."
    )


def test_the_formatter_will_not_touch_the_evidence_tree() -> None:
    """The path is passed EXPLICITLY, because that is the invocation `extend-exclude` alone does
    not survive: ruff applies exclusions while walking a directory but not to paths it is handed,
    and `.pre-commit-config.yaml` runs `ruff-format`, a hook that always passes explicit paths.

    `--check` asserts the property without writing a byte: a correctly excluded tree makes ruff
    report that it found no files at all.
    """
    result = subprocess.run(
        [sys.executable, "-m", "ruff", "format", "--check", str(COPIES)],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    combined = result.stdout + result.stderr
    assert "No Python files found" in combined and result.returncode == 0, (
        "ruff can still reach the vendor pages, so `ruff format` will rewrite the vendor's own "
        "code samples and break their hashes. Keep `own-loop-findings` in [tool.ruff] "
        "extend-exclude AND keep `force-exclude = true`. "
        f"ruff said (rc={result.returncode}): {combined[:400]}"
    )


def test_no_vendor_copy_is_shipped_in_an_image() -> None:
    ignored = (REPO_ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()
    assert "own-loop-findings" in ignored
