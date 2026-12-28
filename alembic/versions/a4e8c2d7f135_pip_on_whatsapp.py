"""pip on whatsapp: the numbers people linked, and the short conversation they have there

Revision ID: a4e8c2d7f135
Revises: d6b2f8a4c913
Create Date: 2026-12-28

D-1320. A person writes to WHYB Voice's own WhatsApp number and Pip answers.

`copilot_whatsapp_links` says which WhatsApp number is proved to be whose, one row per person per
account. A row is deleted when the link ends, so a number that is not linked is not kept; the audit
log keeps that it was linked and ended. One live number per account belongs to one person.

A message arrives naming only a number (or, for a person who hides it behind a username, only
WhatsApp's id for them), before any account is known. `copilot_whatsapp_links_own_read` is the
read that turns it into an account: SELECT only, on the rows of the one value the session names in
`app.whatsapp_person`, the shape `whatsapp_accounts` uses for a WABA (b7d3e9a1c5f2).

`copilot_whatsapp_turns` is that conversation, stored as said like `copilot_conversation_turns`
and for a day at most. It cannot live in that table: a turn there ends with the person's last
sign-in, and somebody on WhatsApp may not be signed in at all. It goes with its link.

`copilot_actions.source` gains 'whatsapp': a change asked for there waits in the Approvals inbox
like a background task's, and only an answer in the chat, or on the page, runs it.

`pip_whatsapp_scan()` counts per account for the admin console and gives the hourly sweep its
list, the way `copilot_quality_scan` reads every account: SECURITY INVOKER, called from an
`admin_session()`, entering each account under its own `app.tenant_id`. Counts only.

Downgrade drops both tables and the function, and files the WhatsApp actions as 'job' ones, which
is how the older release treats a change that waits.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a4e8c2d7f135"
down_revision: str | Sequence[str] | None = "d6b2f8a4c913"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

LINKS = "copilot_whatsapp_links"
TURNS = "copilot_whatsapp_turns"
ACTIONS = "copilot_actions"
SCAN = "pip_whatsapp_scan"

_TENANT = "(tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
_PERSON = "NULLIF(current_setting('app.whatsapp_person', true), '')"
_CK_SOURCE = "ck_copilot_actions_source_enum"


def _ts(name: str, *, now: bool = True, nullable: bool = False) -> sa.Column[object]:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text("now()") if now else None,
        nullable=nullable,
    )


def _owned(table: str) -> list[sa.schema.SchemaItem]:
    return [
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{table}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f(f"fk_{table}_user_id_users"),
            ondelete="CASCADE",
        ),
    ]


def _protect(table: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {table} USING {_TENANT} WITH CHECK {_TENANT}"
    )


def _source_check(sources: str) -> None:
    op.execute(f"ALTER TABLE {ACTIONS} DROP CONSTRAINT {_CK_SOURCE}")
    op.execute(
        f"ALTER TABLE {ACTIONS} ADD CONSTRAINT {_CK_SOURCE} CHECK (source IN ({sources})) NOT VALID"
    )
    op.execute(f"ALTER TABLE {ACTIONS} VALIDATE CONSTRAINT {_CK_SOURCE}")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        LINKS,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("phone_e164", sa.String(length=16), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=True),
        _ts("linked_at"),
        _ts("expires_at", now=False),
        _ts("chosen_at", now=False, nullable=True),
        _ts("last_message_at", now=False, nullable=True),
        sa.Column("message_count", sa.Integer(), server_default="0", nullable=False),
        _ts("created_at"),
        _ts("updated_at"),
        *_owned(LINKS),
        sa.CheckConstraint(
            "phone_e164 ~ '^[+][1-9][0-9]{7,14}$'", name=op.f(f"ck_{LINKS}_phone_e164")
        ),
        sa.CheckConstraint(
            "person_ref IS NULL OR person_ref ~ '^[0-9a-f]{64}$'",
            name=op.f(f"ck_{LINKS}_person_ref_hex"),
        ),
    )
    op.create_index(op.f(f"ux_{LINKS}_person"), LINKS, ["tenant_id", "user_id"], unique=True)
    op.create_index(op.f(f"ux_{LINKS}_number"), LINKS, ["tenant_id", "phone_e164"], unique=True)
    # Read across accounts by the number or WhatsApp's id alone, before the account is known.
    op.create_index(op.f(f"ix_{LINKS}_phone_e164"), LINKS, ["phone_e164"])
    op.create_index(op.f(f"ix_{LINKS}_person_ref"), LINKS, ["person_ref"])
    _protect(LINKS)
    op.execute(
        f"CREATE POLICY {LINKS}_own_read ON {LINKS} FOR SELECT USING ({_TENANT} "
        f"OR phone_e164 = {_PERSON} OR person_ref = {_PERSON})"
    )

    op.create_table(
        TURNS,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("link_id", sa.UUID(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        _ts("created_at"),
        _ts("updated_at"),
        *_owned(TURNS),
        sa.ForeignKeyConstraint(
            ["link_id"],
            [f"{LINKS}.id"],
            name=op.f(f"fk_{TURNS}_link_id_{LINKS}"),
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("role IN ('user', 'assistant')", name=op.f(f"ck_{TURNS}_role_enum")),
        sa.CheckConstraint(
            "length(btrim(content)) > 0", name=op.f(f"ck_{TURNS}_content_not_blank")
        ),
        sa.CheckConstraint("length(content) <= 8000", name=op.f(f"ck_{TURNS}_content_cap")),
    )
    op.create_index(op.f(f"ix_{TURNS}_link_seq"), TURNS, ["link_id", "created_at", "id"])
    _protect(TURNS)

    _source_check("'interactive', 'job', 'whatsapp'")

    op.execute(
        f"""
CREATE FUNCTION {SCAN}()
RETURNS TABLE (scanned_tenant_id uuid, people bigint, messages bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT t, count(*), COALESCE(sum(l.message_count), 0)::bigint
              FROM {LINKS} l HAVING count(*) > 0;
    END LOOP;
    PERFORM set_config('app.tenant_id', COALESCE(entry_tenant, ''), true);
END;
$$
"""
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"DROP FUNCTION IF EXISTS {SCAN}()")
    # FORCE binds a non-superuser owner to the fail-closed policy, under which this would change
    # nothing and report success.
    op.execute(f"ALTER TABLE {ACTIONS} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"UPDATE {ACTIONS} SET source = 'job' WHERE source = 'whatsapp'")
    op.execute(f"ALTER TABLE {ACTIONS} FORCE ROW LEVEL SECURITY")
    _source_check("'interactive', 'job'")
    op.drop_table(TURNS)
    op.drop_table(LINKS)
