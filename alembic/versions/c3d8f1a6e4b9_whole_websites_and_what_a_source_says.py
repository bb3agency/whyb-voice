"""a whole website as knowledge, what each source says in short, and one reading of the brief

Revision ID: c3d8f1a6e4b9
Revises: b7e4a2d9c5f3
Create Date: 2026-12-30 11:30:00.000000

D-1348, D-1349, D-1350 (founder, 30 Dec 2026), docs/KNOWLEDGE-READING.md.

* `kb_sites`: a website the client gave by its home address; FORCEd `tenant_isolation` (hard
  rule 1). Each page read is an ordinary link (`kb_uploads`), tied to it by `site_id`.
* `kb_uploads.digest`, `digest_state`: what a file or page says, in short and checked against it.
* `kb_uploads.calls_use`: the owner's answer on a source written for somebody else than callers.
* `first_runs.reading`: the owner's description taken apart once.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c3d8f1a6e4b9"
down_revision: str | None = "b7e4a2d9c5f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"
_DIGEST_STATES = "('writing', 'ready', 'failed', 'no_allowance')"


def upgrade() -> None:
    op.create_table(
        "kb_sites",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("home_url", sa.Text(), nullable=False),
        sa.Column("host", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False, server_default="reading"),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("pages_wanted", sa.Integer(), nullable=False),
        sa.Column("pages_found", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("auto_approve", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("left_out", postgresql.ARRAY(sa.Text()), nullable=False, server_default="{}"),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("digest", postgresql.JSONB(), nullable=True),
        sa.Column("digest_state", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.CheckConstraint(
            "state IN ('reading', 'ready', 'failed')", name=op.f("ck_kb_sites_state_enum")
        ),
        sa.CheckConstraint(
            f"digest_state IS NULL OR digest_state IN {_DIGEST_STATES}",
            name=op.f("ck_kb_sites_digest_state_enum"),
        ),
        sa.CheckConstraint(
            "digest IS NULL OR jsonb_typeof(digest) = 'object'",
            name=op.f("ck_kb_sites_digest_is_object"),
        ),
        sa.CheckConstraint(
            "pages_wanted > 0 AND pages_found >= 0", name=op.f("ck_kb_sites_pages_not_negative")
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_kb_sites_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_kb_sites")),
        sa.UniqueConstraint("tenant_id", "host", name="uq_kb_sites_tenant_host"),
    )
    op.execute("ALTER TABLE kb_sites ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE kb_sites FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON kb_sites FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )

    op.add_column("kb_uploads", sa.Column("site_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_kb_uploads_site_id_kb_sites"),
        "kb_uploads",
        "kb_sites",
        ["site_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_kb_uploads_site",
        "kb_uploads",
        ["site_id"],
        postgresql_where=sa.text("site_id IS NOT NULL"),
    )
    op.add_column("kb_uploads", sa.Column("digest", postgresql.JSONB(), nullable=True))
    op.add_column("kb_uploads", sa.Column("digest_state", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_kb_uploads_digest_state"),
        "kb_uploads",
        f"digest_state IS NULL OR digest_state IN {_DIGEST_STATES}",
    )
    op.add_column("kb_uploads", sa.Column("calls_use", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_kb_uploads_calls_use"),
        "kb_uploads",
        "calls_use IS NULL OR calls_use IN ('asked', 'yes', 'no')",
    )
    op.create_check_constraint(
        op.f("ck_kb_uploads_digest_is_object"),
        "kb_uploads",
        "digest IS NULL OR jsonb_typeof(digest) = 'object'",
    )

    op.add_column(
        "first_runs",
        sa.Column(
            "reading", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
    )
    op.create_check_constraint(
        op.f("ck_first_runs_reading_is_object"), "first_runs", "jsonb_typeof(reading) = 'object'"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_first_runs_reading_is_object"), "first_runs", type_="check")
    op.drop_column("first_runs", "reading")
    op.drop_constraint(op.f("ck_kb_uploads_digest_is_object"), "kb_uploads", type_="check")
    op.drop_constraint(op.f("ck_kb_uploads_digest_state"), "kb_uploads", type_="check")
    op.drop_constraint(op.f("ck_kb_uploads_calls_use"), "kb_uploads", type_="check")
    op.drop_column("kb_uploads", "calls_use")
    op.drop_column("kb_uploads", "digest_state")
    op.drop_column("kb_uploads", "digest")
    op.drop_index("ix_kb_uploads_site", table_name="kb_uploads")
    op.drop_constraint(op.f("fk_kb_uploads_site_id_kb_sites"), "kb_uploads", type_="foreignkey")
    op.drop_column("kb_uploads", "site_id")
    op.drop_table("kb_sites")
