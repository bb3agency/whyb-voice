"""A photo shown beside the words read off it: our own address, our own type, and only a picture."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import pytest
from apps.api.core.errors import ProblemError
from apps.api.kb import routes, uploads
from sqlalchemy.ext.asyncio import AsyncSession
from tests.conftest import FakeS3

KEY = "kb-uploads/t/u/original.jpg"


def _holding(key: str | None, content_type: str | None) -> AsyncSession:
    """A session whose one read answers this upload, or nothing where the row is not ours to see."""
    row = (
        None
        if content_type is None
        else SimpleNamespace(original_key=key, content_type=content_type)
    )

    async def execute(*_: Any, **__: Any) -> Any:
        return SimpleNamespace(first=lambda: row)

    return cast(AsyncSession, SimpleNamespace(execute=execute))


async def _refused(session: AsyncSession) -> str:
    with pytest.raises(ProblemError) as refusal:
        await uploads.uploaded_photo(session, uuid4())
    return refusal.value.code


async def test_a_photo_is_handed_over_as_the_type_we_stored_and_never_as_a_page(s3: FakeS3) -> None:
    s3.objects[KEY] = b"\xff\xd8\xff"
    answer = await routes.show_photo(uuid4(), _holding(KEY, "image/jpeg"), cast(Any, None))
    assert answer.body == b"\xff\xd8\xff"
    assert answer.headers["content-type"] == "image/jpeg"
    assert answer.headers["content-disposition"] == "attachment"
    assert answer.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(
    ("key", "content_type"),
    [(KEY, "image/heic"), (KEY, "application/pdf"), (KEY, "text/html"), (None, "image/png")],
)
async def test_what_a_browser_cannot_draw_is_refused(
    s3: FakeS3, key: str | None, content_type: str
) -> None:
    s3.objects[KEY] = b"bytes"
    assert await _refused(_holding(key, content_type)) == "kb_upload_not_a_picture"


async def test_an_upload_that_is_not_this_accounts_is_not_found(s3: FakeS3) -> None:
    assert await _refused(_holding(None, None)) == "not_found"


async def test_a_photo_that_is_gone_and_a_store_that_is_down_are_told_apart(s3: FakeS3) -> None:
    session = _holding(KEY, "image/png")
    assert await _refused(session) == "not_found"
    s3.fail = True
    assert await _refused(session) == "kb_upload_unavailable"


def test_every_drawn_type_is_one_we_store_photos_under() -> None:
    stored = {
        uploads._EXTENSION_CONTENT_TYPES[ext]
        for ext, kind in uploads._EXTENSION_KINDS.items()
        if kind == "image"
    }
    assert stored >= uploads.DRAWN_IMAGE_TYPES
