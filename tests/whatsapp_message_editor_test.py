"""Changing a message's words and details, and what fills them following (`whatsapp/template_edit`,
`whatsapp/template_users`, D-1162), against Postgres with Meta stood in for."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.whatsapp import (
    accounts,
    graph,
    template_edit,
    template_return,
    template_users,
    templates,
)
from sqlalchemy import text
from tests.whatsapp_client_screen_test import _client, _connect, _connected
from tests.whatsapp_meta_health_test import fake_graph as fake_graph
from tests.whatsapp_meta_health_test import meta_app as meta_app

BODY = "Your visit with {{1}} is fixed for {{2}}. Call us to change it."
DETAILS = [
    {"label": "Your business name", "example": "Lakshmi Traders"},
    {"label": "Visit time", "example": "Friday, 4 pm"},
]
NEW = "Hello! *{{1}}* here.\nYour visit is on {{2}}. See you soon."
CALL = {"kind": "call", "text": "Call us", "value": "+919876543210"}


@pytest.fixture(autouse=True)
def connectable(meta_app: None, fake_graph: dict[str, Any]) -> None:
    """Meta's sign-up switched on and stood in for, so a client can connect."""


class Meta:
    """What Meta holds for one template, and every edit it was asked for."""

    def __init__(self, status: str = "APPROVED") -> None:
        self.status = status
        self.after = "APPROVED"
        self.parts = graph.MessageParts(BODY)
        self.more = False
        self.edits: list[graph.MessageParts] = []
        self.refuse: graph.GraphError | None = None
        self.gone = False

    async def find(self, **_kw: Any) -> graph.HeldTemplate | None:
        return None if self.gone else graph.HeldTemplate("41", self.status, self.parts, self.more)

    async def edit(self, *, template_id: str, token: str, parts: graph.MessageParts) -> None:
        assert (template_id, token) == ("41", "t")
        self.edits.append(parts)
        if self.refuse is not None:
            raise self.refuse
        self.parts, self.status = parts, self.after

    async def read(self, **_kw: Any) -> tuple[str | None, str | None]:
        return self.status, None


@pytest.fixture
def meta(monkeypatch: pytest.MonkeyPatch) -> Meta:
    held = Meta()

    async def token(_session: Any, **_kw: Any) -> str:
        return "t"

    monkeypatch.setattr(graph, "find_template", held.find)
    monkeypatch.setattr(graph, "edit_template", held.edit)
    monkeypatch.setattr(graph, "template_status", held.read)
    monkeypatch.setattr(accounts, "account_token", token)
    return held


async def _message(status: str = "approved", **over: Any) -> tuple[UUID, UUID]:
    tenant_id = await _client()
    account_id, _waba = await _connected(tenant_id)
    async with tenant_session(tenant_id) as session:
        made = await templates.insert_template(
            session,
            tenant_id=tenant_id,
            account_id=account_id,
            name="visit_fixed",
            language="en",
            category="UTILITY",
            body=BODY,
            variables=DETAILS,
            origin="client",
            purpose=None,
            **over,
        )
        assert made is not None
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET status = :s, meta_template_id = '41' WHERE id = :id"
            ),
            {"s": status, "id": made},
        )
    return tenant_id, made


def _change(**over: Any) -> template_edit.TemplateEditIn:
    return template_edit.TemplateEditIn.model_validate({"body": NEW, "details": DETAILS, **over})


async def _edit(tenant_id: UUID, template_id: UUID, change: template_edit.TemplateEditIn) -> str:
    async with tenant_session(tenant_id) as session:
        edited = await template_edit.edit(
            session, tenant_id=tenant_id, template_id=template_id, change=change
        )
    return edited.status


async def _action(tenant_id: UUID, template_id: UUID) -> tuple[UUID, UUID, UUID]:
    """An agent, and the business's set-up, sending the message from a live call."""
    agent_id, tool_id, setup_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    config = {
        "recipient_param": "recipient",
        "template": "visit_fixed",
        "language": "en",
        "phone_number_id": None,
        "header_param": None,
        "body_params": ["your_business_name", "visit_time"],
        "country_code": "+91",
    }
    params = [
        {"name": "recipient", "source": "lead_var", "lead_var": "caller_phone"},
        {"name": "your_business_name", "source": "static", "value": "Lakshmi Traders"},
        {"name": "visit_time", "source": "ai", "description": "Visit time.", "required": True},
    ]
    async with tenant_session(tenant_id) as session:
        credential = (
            await session.execute(
                text(
                    "SELECT a.credential_id FROM whatsapp_accounts a "
                    "JOIN whatsapp_templates t ON t.account_id = a.id WHERE t.id = :id"
                ),
                {"id": template_id},
            )
        ).scalar_one()
        await session.execute(
            text(
                "INSERT INTO agents (id, tenant_id, name, direction, disclosure_line, "
                "ai_disclosure_line, recording_notice_line, caller_memory_notice_line, status, "
                "engine, created_at, updated_at) VALUES (:a, :t, 'Desk', 'both', 'AI here.', "
                "'AI here.', 'This call is recorded.', 'I keep a note.', 'draft', 'fake', "
                "now(), now())"
            ),
            {"a": agent_id, "t": tenant_id},
        )
        values = {
            "t": tenant_id,
            "a": agent_id,
            "c": credential,
            "config": json.dumps(config),
            "params": json.dumps(params),
        }
        await session.execute(
            text(
                "INSERT INTO action_setups (id, tenant_id, kind, provider, name, description, "
                "trigger, credential_id, config, params, created_at, updated_at) VALUES "
                "(:id, :t, 'whatsapp', 'meta_cloud', 'send_visit', 'Send the visit time.', "
                "'during_call', :c, CAST(:config AS jsonb), CAST(:params AS jsonb), now(), now())"
            ),
            {**values, "id": setup_id},
        )
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, setup_id, kind, provider, "
                "name, description, enabled, trigger, credential_id, config, params, created_at, "
                "updated_at) VALUES (:id, :t, :a, :s, 'whatsapp', 'meta_cloud', 'send_visit', "
                "'Send the visit time.', true, 'during_call', :c, CAST(:config AS jsonb), "
                "CAST(:params AS jsonb), now(), now())"
            ),
            {**values, "id": tool_id, "s": setup_id},
        )
    return agent_id, tool_id, setup_id


async def _row(tenant_id: UUID, template_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT * FROM whatsapp_templates WHERE id = :id"), {"id": template_id}
            )
        ).one()


async def test_new_words_reach_meta_whole_and_the_approved_ones_are_kept(meta: Meta) -> None:
    tenant_id, message = await _message(footer="Lakshmi Traders")
    change = _change(header="Visit fixed", footer="", button={**CALL, "value": "+91 98765 43210"})
    assert await _edit(tenant_id, message, change) == "approved"
    # Meta replaces every part with what one edit sends, so each is sent.
    assert graph.components(meta.edits[0]) == [
        {"type": "HEADER", "format": "TEXT", "text": "Visit fixed"},
        {
            "type": "BODY",
            "text": NEW,
            "example": {"body_text": [["Lakshmi Traders", "Friday, 4 pm"]]},
        },
        {
            "type": "BUTTONS",
            "buttons": [
                {"type": "PHONE_NUMBER", "text": "Call us", "phone_number": "+919876543210"}
            ],
        },
    ]
    row = await _row(tenant_id, message)
    assert (row.status, row.header, row.body, row.footer) == ("approved", "Visit fixed", NEW, None)
    assert row.button == CALL
    assert (row.previous["body"], row.previous["footer"]) == (BODY, "Lakshmi Traders")
    assert [v["label"] for v in row.variables] == ["Your business name", "Visit time"]


async def test_a_removed_detail_is_not_sent_and_no_value_slides_onto_another(meta: Meta) -> None:
    tenant_id, message = await _message()
    without_name = "Your visit is on {{2}}. Call us to change it."
    assert await _edit(tenant_id, message, _change(body=without_name)) == "approved"
    # Meta counts from 1 without gaps; we keep the detail at its own place.
    assert meta.edits[0].body == "Your visit is on {{1}}. Call us to change it."
    assert meta.edits[0].examples == ("Friday, 4 pm",)
    row = await _row(tenant_id, message)
    assert row.body == without_name
    assert [v["label"] for v in row.variables] == ["Your business name", "Visit time"]
    # A sender still holding a value for each of the two.
    assert template_users.fit(row.body, 2, ["Lakshmi Traders", "Monday"]) == ["Monday"]
    # One set up since, which knows of the one.
    assert template_users.fit(row.body, 2, ["Monday"]) == ["Monday"]
    assert template_users.fit(row.body, 2, ["a", "b", "c"]) is None


def test_blanks_close_up_for_meta_and_open_out_again() -> None:
    ours = "On {{5}} bring {{2}}. Call {{5}}."
    assert template_users.in_use(ours) == [2, 5]
    assert template_users.closed_up(ours) == "On {{2}} bring {{1}}. Call {{2}}."
    assert template_users.opened_out(template_users.closed_up(ours), [2, 5]) == ours


async def test_an_agents_action_stops_and_starts_collecting_what_the_message_holds(
    meta: Meta,
) -> None:
    tenant_id, message = await _message()
    agent_id, tool_id, setup_id = await _action(tenant_id, message)
    both = [*DETAILS, {"label": "Order number", "example": "A-1042"}]
    change = _change(body="Order {{3}} is ready on {{2}}. Thank you.", details=both)
    async with tenant_session(tenant_id) as session:
        edited = await template_edit.edit(
            session, tenant_id=tenant_id, template_id=message, change=change
        )
    assert edited.agents == [agent_id]
    async with tenant_session(tenant_id) as session:
        for table, row_id in (("action_tools", tool_id), ("action_setups", setup_id)):
            row = (
                await session.execute(
                    text(f"SELECT config, params FROM {table} WHERE id = :id"), {"id": row_id}
                )
            ).one()
            # By place: the time it knew, then the new one. The name is asked of nobody now.
            assert row.config["body_params"] == ["visit_time", "order_number"]
            names = {p["name"]: p for p in row.params}
            assert set(names) == {"recipient", "visit_time", "order_number"}
            assert names["order_number"]["source"] == "ai"
            assert "A-1042" in names["order_number"]["description"]


async def test_a_new_detail_is_refused_where_nothing_could_fill_it(meta: Meta) -> None:
    tenant_id, message = await _message()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE whatsapp_templates SET purpose = 'missed_call' WHERE id = :id"),
            {"id": message},
        )
    three = [*DETAILS, {"label": "Order number", "example": "A-1042"}]
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(body=NEW + " Order {{3}} ok.", details=three))
    assert refused.value.code == "whatsapp_template_detail_new"
    # Taking one out of the same message is the owner's to do.
    assert await _edit(tenant_id, message, _change(body="We missed you. Call us.")) == "approved"
    # And it can come back: its value was never forgotten.
    meta.status = "REJECTED"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE whatsapp_templates SET status = 'rejected' WHERE id = :id"),
            {"id": message},
        )
    assert await _edit(tenant_id, message, _change()) == "approved"


async def test_a_payment_message_keeps_its_link(meta: Meta) -> None:
    tenant_id, message = await _message()
    pay = [{"label": "Amount", "example": "1500"}, {"label": "Payment link", "example": "x.in/1"}]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET purpose = 'payment_link', "
                "variables = CAST(:v AS jsonb) WHERE id = :id"
            ),
            {"id": message, "v": json.dumps(pay)},
        )
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(body="Please pay {{1}} now. Thanks.", details=pay))
    assert refused.value.code == "whatsapp_template_detail_needed"
    assert (
        await _edit(tenant_id, message, _change(body="Pay here: {{2}} Thank you.", details=pay))
        == "approved"
    )


async def test_an_out_of_date_screen_cannot_renumber_the_details(meta: Meta) -> None:
    tenant_id, message = await _message()
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(details=list(reversed(DETAILS))))
    assert refused.value.code == "whatsapp_template_details_changed"
    assert meta.edits == []


async def test_an_approved_message_changes_once_a_day_and_others_any_time(meta: Meta) -> None:
    tenant_id, message = await _message()
    await _edit(tenant_id, message, _change())
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(body=NEW + " Bye."))
    assert refused.value.code == "whatsapp_template_edit_limit"
    assert (refused.value.remediation or "").endswith(" IST."), "a time, as a person says it"
    assert len(meta.edits) == 1
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE whatsapp_templates SET status = 'rejected' WHERE id = :id"),
            {"id": message},
        )
    meta.after = "PENDING"
    assert await _edit(tenant_id, message, _change(body=NEW + " Bye.")) == "pending"
    row = await _row(tenant_id, message)
    # Refused tries do not push out the last words Meta approved, nor count as edits.
    assert row.previous["body"] == BODY
    assert len(row.approved_edits) == 1


def test_ten_changes_in_thirty_days_are_metas_limit() -> None:
    now = datetime(2026, 12, 20, 6, tzinfo=UTC)
    days = [(now - timedelta(days=n)).isoformat() for n in range(2, 12)]
    assert template_edit.next_edit_at(days[:9], now=now) is None
    assert template_edit.next_edit_at(days, now=now) == now - timedelta(days=11) + timedelta(30)
    assert template_edit.next_edit_at([now.isoformat()], now=now) == now + timedelta(days=1)


async def test_a_waiting_verdict_is_watched_and_an_older_one_is_ignored(meta: Meta) -> None:
    tenant_id, message = await _message()
    meta.after = "PENDING"
    assert await _edit(tenant_id, message, _change()) == "pending"
    row = await _row(tenant_id, message)
    async with tenant_session(tenant_id) as session:
        watched = (
            await session.execute(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = 'check_whatsapp_template' "
                    "AND payload->>'template_id' = :id"
                ),
                {"id": str(message)},
            )
        ).scalar_one()
        assert watched == 1
        late = templates.StatusUpdate(
            meta_template_id="41",
            name="visit_fixed",
            language="en",
            event="APPROVED",
            reason=None,
            at=row.decided_at - timedelta(minutes=5),
        )
        assert (
            await templates.apply_status_update(session, account_id=row.account_id, update=late)
            == "pending"
        )


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("pending", "whatsapp_template_in_review"),
        ("disabled", "whatsapp_template_not_editable"),
    ],
)
async def test_a_message_meta_will_not_let_change_is_said_before_it_is_asked(
    meta: Meta, status: str, code: str
) -> None:
    tenant_id, message = await _message(status)
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == code
    assert meta.edits == []


async def test_a_part_added_in_whatsapp_manager_is_never_removed_from_here(meta: Meta) -> None:
    tenant_id, message = await _message()
    meta.more = True
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == "whatsapp_template_more_parts"
    meta.more, meta.gone = False, True
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == "whatsapp_template_gone"
    assert meta.edits == []


async def test_a_refusal_keeps_the_old_words_and_gives_metas_reason(meta: Meta) -> None:
    tenant_id, message = await _message()
    meta.refuse = graph.GraphError(
        "template_edit", status=400, meta_code=100, user_message="Too many emoji."
    )
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == "whatsapp_template_edit_refused"
    assert "Too many emoji." in refused.value.detail
    row = await _row(tenant_id, message)
    assert (row.body, row.status, row.approved_edits) == (BODY, "approved", [])


async def test_silence_is_settled_by_reading_what_meta_holds(meta: Meta) -> None:
    tenant_id, message = await _message()
    meta.refuse = graph.GraphError("template_edit", status=0, meta_code=None)
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == "whatsapp_template_edit_unanswered"
    # Meta had taken it and its answer was lost.
    meta.parts = graph.MessageParts(NEW)
    assert await _edit(tenant_id, message, _change()) == "approved"
    assert (await _row(tenant_id, message)).body == NEW


async def test_silence_about_a_new_title_is_not_read_as_taken(meta: Meta) -> None:
    tenant_id, message = await _message()
    meta.refuse = graph.GraphError("template_edit", status=0, meta_code=None)
    meta.parts = graph.MessageParts(NEW)
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(header="Good news"))
    assert refused.value.code == "whatsapp_template_edit_unanswered"


async def test_a_dead_key_is_marked_although_the_request_is_refused(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, message = await _message()
    meta.refuse = graph.GraphError("template_edit", status=401, meta_code=190)
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change())
    assert refused.value.code == "whatsapp_reconnect_needed"
    async with tenant_session(tenant_id) as session:
        invalid = await session.execute(text("SELECT token_invalid_at FROM whatsapp_accounts"))
        assert invalid.scalar_one() is not None


@pytest.mark.parametrize(
    ("over", "code"),
    [
        ({"header": "Hello {{1}}"}, "whatsapp_template_blank_outside"),
        ({"header": "*Hello*"}, "whatsapp_template_title_marks"),
        ({"button": {**CALL, "value": "98765"}}, "whatsapp_template_button_phone"),
        (
            {"button": {"kind": "link", "text": "Open", "value": "yourbusiness"}},
            "whatsapp_template_button_link",
        ),
    ],
)
async def test_what_meta_refuses_around_the_words_is_said_first(
    meta: Meta, over: dict[str, Any], code: str
) -> None:
    tenant_id, message = await _message()
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(**over))
    assert refused.value.code == code


async def test_nobody_changes_another_clients_message(meta: Meta) -> None:
    _tenant, message = await _message()
    stranger = await _client()
    with pytest.raises(ProblemError) as refused:
        await _edit(stranger, message, _change())
    assert refused.value.code == "not_found"


def test_what_meta_holds_is_read_back_part_by_part() -> None:
    parts = graph.MessageParts(BODY, ("a", "b"), "Title", "Foot", CALL)
    assert graph._held_parts(graph.components(parts)) == (
        graph.MessageParts(BODY, (), "Title", "Foot", CALL),
        False,
    )
    picture = [{"type": "HEADER", "format": "IMAGE"}, {"type": "BODY", "text": BODY}]
    assert graph._held_parts(picture)[1]
    two = [
        {"type": "BODY", "text": BODY},
        {
            "type": "BUTTONS",
            "buttons": [
                {"type": "QUICK_REPLY", "text": "Yes"},
                {"type": "URL", "text": "Open", "url": "https://a.in"},
            ],
        },
    ]
    assert graph._held_parts(two)[1]
    answers = graph.MessageParts(BODY, button=graph.reply_buttons(["Yes", "No"]))
    assert graph._held_parts(graph.components(answers)) == (answers, False)


# --- connecting again ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("at_meta", "status", "body"),
    [
        # Meta's words, and the one detail left in them still the visit time.
        ("Now on {{1}}. Bye.", "approved", "Now on {{2}}. Bye."),
        # Deleted there while we were not told.
        (None, "deleted", "See you on {{2}}. Bye."),
        # Another detail added in WhatsApp Manager: nothing says what it is.
        ("Now {{1}} on {{2}}. Bye.", "submit_failed", "See you on {{2}}. Bye."),
        # Meta could not be read: not called approved.
        ("unread", "pending", "See you on {{2}}. Bye."),
    ],
)
async def test_an_account_connected_again_gets_its_own_messages_back(
    meta: Meta, monkeypatch: pytest.MonkeyPatch, at_meta: str | None, status: str, body: str
) -> None:
    tenant_id = await _client()
    old, waba = await _connected(tenant_id)
    stranger = await _client()

    async def made(name: str, words: str) -> UUID:
        async with tenant_session(tenant_id) as session:
            template_id = await templates.insert_template(
                session,
                tenant_id=tenant_id,
                account_id=old,
                name=name,
                language="en",
                category="UTILITY",
                body=words,
                variables=DETAILS,
                origin="client",
                purpose=None,
            )
            await session.execute(
                text(
                    "UPDATE whatsapp_templates SET status = 'approved', meta_template_id = '41' "
                    "WHERE id = :id"
                ),
                {"id": template_id},
            )
        assert template_id is not None
        return template_id

    mine = await made("visit_fixed", "See you on {{2}}. Bye.")
    async with tenant_session(tenant_id) as session:
        await accounts.disconnect(session, tenant_id=tenant_id, account_id=old)
    new = (await _connect(tenant_id, waba)).account_id
    assert new != old

    async def find(**_kw: Any) -> graph.HeldTemplate | None:
        if at_meta == "unread":
            raise graph.GraphError("template_find", status=500, meta_code=None)
        if at_meta is None:
            return None
        return graph.HeldTemplate("41", "APPROVED", graph.MessageParts(at_meta))

    monkeypatch.setattr(graph, "find_template", find)
    async with tenant_session(stranger) as session:
        none = await template_return.take_back(
            session, tenant_id=stranger, account_id=new, waba_id=waba, token="t"
        )
    async with tenant_session(tenant_id) as session:
        back = await template_return.take_back(
            session, tenant_id=tenant_id, account_id=new, waba_id=waba, token="t"
        )
        again = await template_return.take_back(
            session, tenant_id=tenant_id, account_id=new, waba_id=waba, token="t"
        )
        row = (
            await session.execute(
                text("SELECT account_id, status, body FROM whatsapp_templates WHERE id = :id"),
                {"id": mine},
            )
        ).one()
    assert (none, again) == (0, 0) and back >= 1
    assert (UUID(str(row[0])), row[1], row[2]) == (new, status, body)
