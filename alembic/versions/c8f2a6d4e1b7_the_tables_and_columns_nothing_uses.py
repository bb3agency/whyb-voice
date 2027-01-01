"""the tables and columns nothing uses

Revision ID: c8f2a6d4e1b7
Revises: b4d1f7a2c913
Create Date: 2027-01-01

D-1414, the second step of hard rule 8 for what earlier releases stopped writing: eleven tables and
fifty-two columns, with the constraints, indexes and two functions that hang on them. The release
before this one names none of them, so it runs unchanged beside this and after a rollback to it.

Dropping a column takes every CHECK it is part of with it. Three of those also say something about
columns that stay, so they are made again without the dropped one.

`campaign_materials` is the one table with a client's own words, carried into Knowledge by
e3c7a1d9b4f2. A paper still on a campaign that Knowledge does not have stops this migration.

`downgrade()` makes the shapes again, empty. What they held comes back only from the copy taken
before this ran (`/var/backups/whyb/unused-storage-copy`) or a backup.

Every statement is written out from the live schema rather than from the models, which no longer
have these.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import probe_skipped_offline

revision: str = "c8f2a6d4e1b7"
down_revision: str | Sequence[str] | None = "b4d1f7a2c913"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES: tuple[str, ...] = (
    "call_engine_latency",
    "first_campaign_reviews",
    "tenant_engine_workspaces",
    "engine_voice_clone_copies",
    "agent_rule_proposals",
    "campaign_materials",
    "company_training_materials",
    "agent_workspace_moves",
    "script_line_changes",
    "studio_voice_model_pins",
    "kb_index_documents",
)

_COLUMNS: dict[str, tuple[str, ...]] = {
    "admin_users": ("clerk_user_id",),
    "agents": ("escalation_config", "knowledge_pack_recorded_at", "knowledge_pack_sha256", "script_checked_version",),
    "agent_speech_heals": ("previous_id",),
    "calls": ("caller_memory_state", "engine_content_delete_requested_at", "engine_content_recordings_pending", "knowledge_state",),
    "campaigns": ("engine_campaign_ref", "script_before_pip", "script_before_pip_at", "script_live_version",),
    "carrier_compliance_applications": ("carrier_application_id", "document_filename", "document_object_ref", "signed_application_ref",),
    "engine_agent_routes": ("call_start_secret_ciphertext", "call_start_secret_dek_nonce", "call_start_secret_dek_wrapped", "call_start_secret_kek_version", "call_start_secret_nonce", "facts_digest", "facts_kb_ref", "kb_drift_checked_at", "kb_drift_detected_at", "kb_drift_state", "left_at", "published_training_cut_chars", "webhook_checked_at", "webhook_secret_ciphertext", "webhook_secret_dek_nonce", "webhook_secret_dek_wrapped", "webhook_secret_kek_version", "webhook_secret_nonce",),
    "kb_uploads": ("document_key", "document_sha256",),
    "organizations": ("call_lines_applied", "call_lines_applied_at", "default_llm_model",),
    "pipecat_agents": ("agent_config_version_id",),
    "platform_state": ("developer_retention_checked_at", "developer_retention_days", "developer_retention_plan_days", "own_model_developer_checked_at", "own_model_developer_enabled_at", "own_model_developer_error_code", "studio_developer_ready",),
    "platform_voice_catalog": ("display_label", "sample_object_key",),
    "users": ("clerk_user_id",),
}

#: table, name, predicate: what is left of a CHECK that named a dropped column too.
_KEPT_CHECKS: tuple[tuple[str, str, str], ...] = (
    (
        "carrier_compliance_applications",
        "ck_carrier_compliance_applications_sent_names_its_paper",
        "status NOT IN ('submitted', 'accepted', 'rejected', 'expired') OR "
        "(document_kind IS NOT NULL AND submitted_at IS NOT NULL)",
    ),
    (
        "carrier_compliance_applications",
        "ck_carrier_compliance_applications_accepted_names_when",
        "status <> 'accepted' OR decided_at IS NOT NULL",
    ),
    (
        "engine_agent_routes",
        "ck_engine_agent_routes_published_counts_nonneg",
        "(published_instructions_chars IS NULL OR published_instructions_chars >= 0) "
        "AND (published_greeting_chars IS NULL OR published_greeting_chars >= 0) "
        "AND (published_payload_bytes IS NULL OR published_payload_bytes >= 0)",
    ),
)

_LEFT_BEHIND = sa.text(
    "SELECT count(*) FROM campaign_materials m WHERE m.archived_at IS NULL "
    "AND m.kb_upload_id IS NULL AND NOT EXISTS (SELECT 1 FROM kb_sources s "
    "WHERE s.tenant_id = m.tenant_id AND starts_with(s.name, left(m.title, 40)))"
)

_FUNCTIONS: tuple[str, ...] = (
    """CREATE OR REPLACE FUNCTION public.call_latency_turns_are_numeric(turns jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT jsonb_typeof(turns) = 'array' AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(turns) AS element
    WHERE jsonb_typeof(element) <> 'object'
       OR EXISTS (
         SELECT 1 FROM jsonb_each(element) AS entry(key, value)
         WHERE jsonb_typeof(entry.value) NOT IN ('number', 'null')
       )
  )
$function$""",
    """CREATE OR REPLACE FUNCTION public.agent_script_check_due(n integer)
 RETURNS TABLE(scanned_tenant_id uuid, agent_id uuid, live_version integer)
 LANGUAGE plpgsql
AS $function$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
    found integer := 0;
    got integer;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        EXIT WHEN found >= n;
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT t, a.id, v.version
              FROM agents a
              JOIN prompt_versions v ON v.id = COALESCE(a.live_prompt_id, a.system_prompt_id)
             WHERE a.deleted_at IS NULL AND a.status IN ('live', 'paused')
               AND a.script_checked_version IS DISTINCT FROM v.version
             ORDER BY a.id
             LIMIT n - found;
        GET DIAGNOSTICS got = ROW_COUNT;
        found := found + got;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$function$""",
)

_MADE_AGAIN: tuple[str, ...] = (
    """CREATE TABLE agent_rule_proposals (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    text text NOT NULL,
    teaching_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    created_by uuid,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_agent_rule_proposals_status_enum CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'dismissed'::text]))),
    CONSTRAINT ck_agent_rule_proposals_text_length CHECK (((char_length(text) >= 1) AND (char_length(text) <= 500)))
)""",
    """CREATE TABLE agent_workspace_moves (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    workspace_id text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    reason_code text,
    attempts integer DEFAULT 0 NOT NULL,
    alarmed_code text,
    last_attempt_at timestamp with time zone,
    moved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_agent_workspace_moves_attempts_not_negative CHECK ((attempts >= 0)),
    CONSTRAINT ck_agent_workspace_moves_moved_stamped CHECK (((status = 'moved'::text) = (moved_at IS NOT NULL))),
    CONSTRAINT ck_agent_workspace_moves_status_enum CHECK ((status = ANY (ARRAY['waiting'::text, 'moved'::text, 'held'::text, 'failed'::text])))
)""",
    """CREATE TABLE call_engine_latency (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    call_id uuid NOT NULL,
    engine character varying NOT NULL,
    region character varying,
    time_to_first_audio_ms numeric(10,2),
    turns jsonb NOT NULL,
    parse_warnings jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_call_engine_latency_parse_warnings_is_an_array CHECK (((parse_warnings IS NULL) OR (jsonb_typeof(parse_warnings) = 'array'::text))),
    CONSTRAINT ck_call_engine_latency_region_is_a_code CHECK (((region IS NULL) OR ((region)::text ~ '^[a-z0-9][a-z0-9-]{0,15}$'::text))),
    CONSTRAINT ck_call_engine_latency_turns_are_numbers CHECK (call_latency_turns_are_numeric(turns))
)""",
    """CREATE TABLE campaign_materials (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    campaign_id uuid NOT NULL,
    kind character varying(8) NOT NULL,
    source character varying(8) DEFAULT 'owner'::character varying NOT NULL,
    title text NOT NULL,
    url text,
    note text,
    kb_upload_id uuid,
    created_by uuid,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_campaign_materials_kind_enum CHECK (((kind)::text = ANY ((ARRAY['file'::character varying, 'link'::character varying, 'note'::character varying])::text[]))),
    CONSTRAINT ck_campaign_materials_source_enum CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'call'::character varying])::text[])))
)""",
    """CREATE TABLE company_training_materials (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    kind character varying(8) NOT NULL,
    title text NOT NULL,
    url text,
    note text,
    kb_upload_id uuid,
    created_by uuid,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_company_training_materials_kind_enum CHECK (((kind)::text = ANY ((ARRAY['file'::character varying, 'link'::character varying, 'note'::character varying])::text[])))
)""",
    """CREATE TABLE engine_voice_clone_copies (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    voice_id text NOT NULL,
    workspace_id text NOT NULL,
    vendor_voice_id text NOT NULL,
    vendor_clone_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
)""",
    """CREATE TABLE first_campaign_reviews (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    status character varying NOT NULL,
    reviewed_campaign_id uuid,
    decision_note text NOT NULL,
    decision_source character varying DEFAULT 'operator'::character varying NOT NULL,
    decided_by_admin_id uuid,
    decided_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_first_campaign_reviews_decision_says_what_was_reviewed CHECK ((length(btrim(decision_note)) >= 3)),
    CONSTRAINT ck_first_campaign_reviews_decision_source_enum CHECK (((decision_source)::text = ANY ((ARRAY['operator'::character varying, 'migration_backfill'::character varying])::text[]))),
    CONSTRAINT ck_first_campaign_reviews_operator_decision_names_its_operator CHECK ((((decision_source)::text <> 'operator'::text) OR (decided_by_admin_id IS NOT NULL))),
    CONSTRAINT ck_first_campaign_reviews_status_enum CHECK (((status)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying])::text[])))
)""",
    """CREATE TABLE kb_index_documents (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    agent_id uuid,
    source_id uuid NOT NULL,
    document_id uuid NOT NULL,
    content_sha256 text NOT NULL,
    synced_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
)""",
    """CREATE TABLE script_line_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    target text NOT NULL,
    stage_index integer NOT NULL,
    before_text text NOT NULL,
    after_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_script_line_changes_stage_index_not_negative CHECK ((stage_index >= 0)),
    CONSTRAINT ck_script_line_changes_target_enum CHECK ((target = ANY (ARRAY['draft'::text, 'script'::text])))
)""",
    """CREATE TABLE studio_voice_model_pins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    model text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
)""",
    """CREATE TABLE tenant_engine_workspaces (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    engine text NOT NULL,
    external_ref text NOT NULL,
    workspace_id text,
    status text DEFAULT 'pending'::text NOT NULL,
    last_error_code text,
    attempts integer DEFAULT 0 NOT NULL,
    provisioned_at timestamp with time zone,
    deleted_at timestamp with time zone,
    business_status text,
    business_can_rent boolean DEFAULT false NOT NULL,
    business_review_note text,
    business_submitted_at timestamp with time zone,
    business_checked_at timestamp with time zone,
    business_document_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    studio_enabled_at timestamp with time zone,
    studio_checked_at timestamp with time zone,
    studio_error_code text,
    own_model_enabled_at timestamp with time zone,
    own_model_checked_at timestamp with time zone,
    own_model_error_code text,
    retention_days integer,
    retention_plan_days integer,
    retention_checked_at timestamp with time zone,
    retention_error_code text,
    agent_allowance integer,
    CONSTRAINT ck_tenant_engine_workspaces_active_has_workspace CHECK (((status <> 'active'::text) OR (workspace_id IS NOT NULL))),
    CONSTRAINT ck_tenant_engine_workspaces_agent_allowance_range CHECK (((agent_allowance IS NULL) OR ((agent_allowance >= 1) AND (agent_allowance <= 1000)))),
    CONSTRAINT ck_tenant_engine_workspaces_business_status_enum CHECK (((business_status IS NULL) OR (business_status = ANY (ARRAY['none'::text, 'draft'::text, 'submitted'::text, 'accepted'::text, 'rejected'::text, 'suspended'::text, 'expired'::text, 'unknown'::text])))),
    CONSTRAINT ck_tenant_engine_workspaces_error_code_bounded CHECK (((last_error_code IS NULL) OR (char_length(last_error_code) <= 64))),
    CONSTRAINT ck_tenant_engine_workspaces_external_ref_shape CHECK ((external_ref ~ '^[A-Za-z0-9._:-]{1,128}$'::text)),
    CONSTRAINT ck_tenant_engine_workspaces_own_model_error_code_bounded CHECK (((own_model_error_code IS NULL) OR (char_length(own_model_error_code) <= 64))),
    CONSTRAINT ck_tenant_engine_workspaces_retention_days_positive CHECK ((((retention_days IS NULL) OR (retention_days >= 1)) AND ((retention_plan_days IS NULL) OR (retention_plan_days >= 1)))),
    CONSTRAINT ck_tenant_engine_workspaces_retention_error_code_bounded CHECK (((retention_error_code IS NULL) OR (char_length(retention_error_code) <= 64))),
    CONSTRAINT ck_tenant_engine_workspaces_review_note_bounded CHECK (((business_review_note IS NULL) OR (char_length(business_review_note) <= 2000))),
    CONSTRAINT ck_tenant_engine_workspaces_status_enum CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'plan_limit'::text, 'failed'::text, 'offboarding'::text, 'deleted'::text]))),
    CONSTRAINT ck_tenant_engine_workspaces_studio_error_code_bounded CHECK (((studio_error_code IS NULL) OR (char_length(studio_error_code) <= 64))),
    CONSTRAINT ck_tenant_engine_workspaces_workspace_id_shape CHECK (((workspace_id IS NULL) OR (workspace_id ~ '^org_[^@[:space:]]{1,120}$'::text)))
)""",
    """ALTER TABLE ONLY agent_rule_proposals FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY agent_workspace_moves FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY call_engine_latency FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY campaign_materials FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY company_training_materials FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY engine_voice_clone_copies FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY first_campaign_reviews FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY kb_index_documents FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY script_line_changes FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY studio_voice_model_pins FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY tenant_engine_workspaces FORCE ROW LEVEL SECURITY""",
    """ALTER TABLE ONLY agent_rule_proposals ADD CONSTRAINT pk_agent_rule_proposals PRIMARY KEY (id)""",
    """ALTER TABLE ONLY agent_workspace_moves ADD CONSTRAINT pk_agent_workspace_moves PRIMARY KEY (id)""",
    """ALTER TABLE ONLY call_engine_latency ADD CONSTRAINT pk_call_engine_latency PRIMARY KEY (id)""",
    """ALTER TABLE ONLY campaign_materials ADD CONSTRAINT pk_campaign_materials PRIMARY KEY (id)""",
    """ALTER TABLE ONLY company_training_materials ADD CONSTRAINT pk_company_training_materials PRIMARY KEY (id)""",
    """ALTER TABLE ONLY engine_voice_clone_copies ADD CONSTRAINT pk_engine_voice_clone_copies PRIMARY KEY (id)""",
    """ALTER TABLE ONLY first_campaign_reviews ADD CONSTRAINT pk_first_campaign_reviews PRIMARY KEY (id)""",
    """ALTER TABLE ONLY kb_index_documents ADD CONSTRAINT pk_kb_index_documents PRIMARY KEY (id)""",
    """ALTER TABLE ONLY script_line_changes ADD CONSTRAINT pk_script_line_changes PRIMARY KEY (id)""",
    """ALTER TABLE ONLY studio_voice_model_pins ADD CONSTRAINT pk_studio_voice_model_pins PRIMARY KEY (id)""",
    """ALTER TABLE ONLY tenant_engine_workspaces ADD CONSTRAINT pk_tenant_engine_workspaces PRIMARY KEY (id)""",
    """ALTER TABLE ONLY agent_workspace_moves ADD CONSTRAINT uq_agent_workspace_moves_agent UNIQUE (agent_id, workspace_id)""",
    """ALTER TABLE ONLY call_engine_latency ADD CONSTRAINT uq_call_engine_latency_call_id UNIQUE (call_id)""",
    """ALTER TABLE ONLY engine_voice_clone_copies ADD CONSTRAINT uq_engine_voice_clone_copies_tenant_id_voice_id_workspace_id UNIQUE (tenant_id, voice_id, workspace_id)""",
    """ALTER TABLE ONLY first_campaign_reviews ADD CONSTRAINT uq_first_campaign_reviews_tenant_id UNIQUE (tenant_id)""",
    """ALTER TABLE ONLY script_line_changes ADD CONSTRAINT uq_script_line_changes_step UNIQUE (agent_id, target, stage_index)""",
    """ALTER TABLE ONLY studio_voice_model_pins ADD CONSTRAINT uq_studio_voice_model_pins_agent UNIQUE (agent_id)""",
    """ALTER TABLE ONLY tenant_engine_workspaces ADD CONSTRAINT uq_tenant_engine_workspaces_external_ref UNIQUE (external_ref)""",
    """ALTER TABLE ONLY tenant_engine_workspaces ADD CONSTRAINT uq_tenant_engine_workspaces_tenant_id UNIQUE (tenant_id)""",
    """ALTER TABLE ONLY tenant_engine_workspaces ADD CONSTRAINT uq_tenant_engine_workspaces_workspace_id UNIQUE (workspace_id)""",
    """CREATE INDEX ix_agent_rule_proposals_agent_id ON agent_rule_proposals USING btree (agent_id)""",
    """CREATE INDEX ix_agent_workspace_moves_tenant ON agent_workspace_moves USING btree (tenant_id, status)""",
    """CREATE INDEX ix_call_engine_latency_tenant_id ON call_engine_latency USING btree (tenant_id)""",
    """CREATE INDEX ix_campaign_materials_campaign ON campaign_materials USING btree (campaign_id, created_at)""",
    """CREATE INDEX ix_campaign_materials_tenant_id ON campaign_materials USING btree (tenant_id)""",
    """CREATE INDEX ix_company_training_materials_tenant_id ON company_training_materials USING btree (tenant_id, created_at)""",
    """CREATE INDEX ix_first_campaign_reviews_tenant_id ON first_campaign_reviews USING btree (tenant_id)""",
    """CREATE INDEX ix_kb_index_documents_tenant_id ON kb_index_documents USING btree (tenant_id)""",
    """CREATE INDEX ix_kb_index_documents_tenant_source ON kb_index_documents USING btree (tenant_id, source_id)""",
    """CREATE INDEX ix_script_line_changes_tenant_id ON script_line_changes USING btree (tenant_id)""",
    """CREATE INDEX ix_studio_voice_model_pins_tenant_id ON studio_voice_model_pins USING btree (tenant_id)""",
    """CREATE UNIQUE INDEX uq_kb_index_documents_document_id ON kb_index_documents USING btree (document_id)""",
    """ALTER TABLE agent_rule_proposals ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE agent_workspace_moves ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE call_engine_latency ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE campaign_materials ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE company_training_materials ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE engine_voice_clone_copies ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE first_campaign_reviews ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE kb_index_documents ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE script_line_changes ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE studio_voice_model_pins ENABLE ROW LEVEL SECURITY""",
    """ALTER TABLE tenant_engine_workspaces ENABLE ROW LEVEL SECURITY""",
    """CREATE POLICY tenant_engine_workspaces_directory_read ON tenant_engine_workspaces FOR SELECT USING ((NULLIF(current_setting('app.tenant_id'::text, true), ''::text) IS NULL))""",
    """CREATE POLICY tenant_isolation ON agent_rule_proposals USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON agent_workspace_moves USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON call_engine_latency USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON campaign_materials USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON company_training_materials USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON engine_voice_clone_copies USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON first_campaign_reviews USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON kb_index_documents USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON script_line_changes USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON studio_voice_model_pins USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """CREATE POLICY tenant_isolation ON tenant_engine_workspaces USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE agent_rule_proposals TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE agent_workspace_moves TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE call_engine_latency TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE campaign_materials TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE company_training_materials TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE engine_voice_clone_copies TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE first_campaign_reviews TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kb_index_documents TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE script_line_changes TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE studio_voice_model_pins TO whyb_app""",
    """GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE tenant_engine_workspaces TO whyb_app""",
    """ALTER TABLE ONLY agent_rule_proposals ADD CONSTRAINT fk_agent_rule_proposals_agent_id_agents FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY agent_rule_proposals ADD CONSTRAINT fk_agent_rule_proposals_teaching_id_kb_teachings FOREIGN KEY (teaching_id) REFERENCES kb_teachings(id) ON DELETE SET NULL""",
    """ALTER TABLE ONLY agent_rule_proposals ADD CONSTRAINT fk_agent_rule_proposals_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY agent_workspace_moves ADD CONSTRAINT fk_agent_workspace_moves_agent_id_agents FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY agent_workspace_moves ADD CONSTRAINT fk_agent_workspace_moves_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY call_engine_latency ADD CONSTRAINT fk_call_engine_latency_call_id_calls FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY call_engine_latency ADD CONSTRAINT fk_call_engine_latency_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY campaign_materials ADD CONSTRAINT fk_campaign_materials_campaign_id_campaigns FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY campaign_materials ADD CONSTRAINT fk_campaign_materials_kb_upload_id_kb_uploads FOREIGN KEY (kb_upload_id) REFERENCES kb_uploads(id) ON DELETE SET NULL""",
    """ALTER TABLE ONLY campaign_materials ADD CONSTRAINT fk_campaign_materials_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY company_training_materials ADD CONSTRAINT fk_company_training_materials_kb_upload_id_kb_uploads FOREIGN KEY (kb_upload_id) REFERENCES kb_uploads(id) ON DELETE SET NULL""",
    """ALTER TABLE ONLY company_training_materials ADD CONSTRAINT fk_company_training_materials_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY engine_voice_clone_copies ADD CONSTRAINT fk_engine_voice_clone_copies_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY first_campaign_reviews ADD CONSTRAINT fk_first_campaign_reviews_decided_by_admin_users FOREIGN KEY (decided_by_admin_id) REFERENCES admin_users(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY first_campaign_reviews ADD CONSTRAINT fk_first_campaign_reviews_reviewed_campaign_id_campaigns FOREIGN KEY (reviewed_campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL""",
    """ALTER TABLE ONLY first_campaign_reviews ADD CONSTRAINT fk_first_campaign_reviews_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY kb_index_documents ADD CONSTRAINT fk_kb_index_documents_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY script_line_changes ADD CONSTRAINT fk_script_line_changes_agent_id_agents FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY script_line_changes ADD CONSTRAINT fk_script_line_changes_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY studio_voice_model_pins ADD CONSTRAINT fk_studio_voice_model_pins_agent_id_agents FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE""",
    """ALTER TABLE ONLY studio_voice_model_pins ADD CONSTRAINT fk_studio_voice_model_pins_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
    """ALTER TABLE ONLY tenant_engine_workspaces ADD CONSTRAINT fk_tenant_engine_workspaces_tenant_id_organizations FOREIGN KEY (tenant_id) REFERENCES organizations(id) ON DELETE RESTRICT""",
)

_RESTORED: tuple[str, ...] = (
    """ALTER TABLE admin_users
    ADD COLUMN clerk_user_id text""",
    """ALTER TABLE agent_speech_heals
    ADD COLUMN previous_id uuid""",
    """ALTER TABLE agents
    ADD COLUMN escalation_config jsonb,
    ADD COLUMN knowledge_pack_sha256 text,
    ADD COLUMN knowledge_pack_recorded_at timestamp with time zone,
    ADD COLUMN script_checked_version integer""",
    """ALTER TABLE calls
    ADD COLUMN caller_memory_state text NOT NULL DEFAULT 'pending'::text,
    ADD COLUMN knowledge_state text,
    ADD COLUMN engine_content_delete_requested_at timestamp with time zone,
    ADD COLUMN engine_content_recordings_pending integer""",
    """ALTER TABLE campaigns
    ADD COLUMN engine_campaign_ref text,
    ADD COLUMN script_live_version integer,
    ADD COLUMN script_before_pip jsonb,
    ADD COLUMN script_before_pip_at timestamp with time zone""",
    """ALTER TABLE carrier_compliance_applications
    ADD COLUMN carrier_application_id text,
    ADD COLUMN document_object_ref text,
    ADD COLUMN document_filename text,
    ADD COLUMN signed_application_ref text""",
    """ALTER TABLE engine_agent_routes
    ADD COLUMN kb_drift_state text,
    ADD COLUMN kb_drift_checked_at timestamp with time zone,
    ADD COLUMN kb_drift_detected_at timestamp with time zone,
    ADD COLUMN webhook_secret_ciphertext bytea,
    ADD COLUMN webhook_secret_nonce bytea,
    ADD COLUMN webhook_secret_dek_wrapped bytea,
    ADD COLUMN webhook_secret_dek_nonce bytea,
    ADD COLUMN webhook_secret_kek_version integer,
    ADD COLUMN webhook_checked_at timestamp with time zone,
    ADD COLUMN facts_kb_ref text,
    ADD COLUMN facts_digest text,
    ADD COLUMN call_start_secret_ciphertext bytea,
    ADD COLUMN call_start_secret_nonce bytea,
    ADD COLUMN call_start_secret_dek_wrapped bytea,
    ADD COLUMN call_start_secret_dek_nonce bytea,
    ADD COLUMN call_start_secret_kek_version integer,
    ADD COLUMN published_training_cut_chars integer,
    ADD COLUMN left_at timestamp with time zone""",
    """ALTER TABLE kb_uploads
    ADD COLUMN document_key text,
    ADD COLUMN document_sha256 text""",
    """ALTER TABLE organizations
    ADD COLUMN default_llm_model text,
    ADD COLUMN call_lines_applied integer,
    ADD COLUMN call_lines_applied_at timestamp with time zone""",
    """ALTER TABLE pipecat_agents
    ADD COLUMN agent_config_version_id uuid""",
    """ALTER TABLE platform_state
    ADD COLUMN studio_developer_ready boolean NOT NULL DEFAULT false,
    ADD COLUMN developer_retention_days integer,
    ADD COLUMN developer_retention_plan_days integer,
    ADD COLUMN developer_retention_checked_at timestamp with time zone,
    ADD COLUMN own_model_developer_enabled_at timestamp with time zone,
    ADD COLUMN own_model_developer_checked_at timestamp with time zone,
    ADD COLUMN own_model_developer_error_code text""",
    """ALTER TABLE platform_voice_catalog
    ADD COLUMN sample_object_key text,
    ADD COLUMN display_label text""",
    """ALTER TABLE users
    ADD COLUMN clerk_user_id text""",
    """ALTER TABLE admin_users ADD CONSTRAINT uq_admin_users_clerk_user_id UNIQUE (clerk_user_id)""",
    """ALTER TABLE agents ADD CONSTRAINT ck_agents_knowledge_pack_sha256_hex CHECK (((knowledge_pack_sha256 IS NULL) OR (knowledge_pack_sha256 ~ '^[0-9a-f]{64}$'::text)))""",
    """ALTER TABLE agent_speech_heals ADD CONSTRAINT fk_agent_speech_heals_previous_id_agent_speech_heals FOREIGN KEY (previous_id) REFERENCES agent_speech_heals(id) ON DELETE SET NULL""",
    """ALTER TABLE calls ADD CONSTRAINT ck_calls_ck_calls_caller_memory_state_enum CHECK ((caller_memory_state = ANY (ARRAY['pending'::text, 'remembered'::text, 'nothing'::text, 'skipped'::text])))""",
    """ALTER TABLE calls ADD CONSTRAINT ck_calls_engine_content_recordings_pending_nonnegative CHECK (((engine_content_recordings_pending IS NULL) OR (engine_content_recordings_pending >= 0)))""",
    """ALTER TABLE calls ADD CONSTRAINT ck_calls_knowledge_state_enum CHECK (((knowledge_state IS NULL) OR (knowledge_state = ANY (ARRAY['absent'::text, 'available'::text, 'fetch_failed'::text, 'identity_mismatch'::text, 'no_pack'::text, 'unsupported_format'::text]))))""",
    """ALTER TABLE carrier_compliance_applications ADD CONSTRAINT ck_carrier_compliance_applications_accepted_names_the_c_cdd2 CHECK ((((status)::text <> 'accepted'::text) OR ((carrier_application_id IS NOT NULL) AND (decided_at IS NOT NULL))))""",
    """ALTER TABLE carrier_compliance_applications ADD CONSTRAINT ck_carrier_compliance_applications_submitted_names_its__3734 CHECK ((((status)::text <> ALL ((ARRAY['submitted'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'expired'::character varying])::text[])) OR ((document_kind IS NOT NULL) AND (document_object_ref IS NOT NULL) AND (submitted_at IS NOT NULL))))""",
    """ALTER TABLE engine_agent_routes ADD CONSTRAINT ck_engine_agent_routes_call_start_secret_sealed_whole CHECK ((((call_start_secret_ciphertext IS NULL) AND (call_start_secret_nonce IS NULL) AND (call_start_secret_dek_wrapped IS NULL) AND (call_start_secret_dek_nonce IS NULL) AND (call_start_secret_kek_version IS NULL)) OR ((call_start_secret_ciphertext IS NOT NULL) AND (call_start_secret_nonce IS NOT NULL) AND (call_start_secret_dek_wrapped IS NOT NULL) AND (call_start_secret_dek_nonce IS NOT NULL) AND (call_start_secret_kek_version IS NOT NULL))))""",
    """ALTER TABLE engine_agent_routes ADD CONSTRAINT ck_engine_agent_routes_facts_whole CHECK (((facts_kb_ref IS NULL) = (facts_digest IS NULL)))""",
    """ALTER TABLE engine_agent_routes ADD CONSTRAINT ck_engine_agent_routes_kb_drift_state CHECK (((kb_drift_state IS NULL) OR (kb_drift_state = ANY (ARRAY['in_sync'::text, 'unaccounted'::text, 'missing'::text, 'divergent'::text, 'unreadable'::text, 'unreachable'::text]))))""",
    """ALTER TABLE engine_agent_routes ADD CONSTRAINT ck_engine_agent_routes_published_counts_nonneg CHECK ((((published_instructions_chars IS NULL) OR (published_instructions_chars >= 0)) AND ((published_greeting_chars IS NULL) OR (published_greeting_chars >= 0)) AND ((published_payload_bytes IS NULL) OR (published_payload_bytes >= 0)) AND ((published_training_cut_chars IS NULL) OR (published_training_cut_chars >= 0))))""",
    """ALTER TABLE engine_agent_routes ADD CONSTRAINT ck_engine_agent_routes_webhook_sealed_whole CHECK ((((webhook_id IS NULL) AND (webhook_secret_ciphertext IS NULL) AND (webhook_secret_nonce IS NULL) AND (webhook_secret_dek_wrapped IS NULL) AND (webhook_secret_dek_nonce IS NULL) AND (webhook_secret_kek_version IS NULL)) OR ((webhook_id IS NOT NULL) AND (webhook_secret_ciphertext IS NOT NULL) AND (webhook_secret_nonce IS NOT NULL) AND (webhook_secret_dek_wrapped IS NOT NULL) AND (webhook_secret_dek_nonce IS NOT NULL) AND (webhook_secret_kek_version IS NOT NULL))))""",
    """ALTER TABLE organizations ADD CONSTRAINT ck_organizations_default_llm_model_allowed CHECK (((default_llm_model IS NULL) OR (default_llm_model = ANY (ARRAY['gemini-2.5-flash'::text, 'gemini-2.5-flash-lite'::text, 'gemini-3.1-flash-lite'::text, 'gemini-3.5-flash-lite'::text, 'gemini-3.8-flash'::text, 'gpt-4.1-mini'::text, 'gpt-4o-mini'::text, 'gpt-5.4-mini'::text, 'gpt-5.6-luna'::text]))))""",
    """ALTER TABLE pipecat_agents ADD CONSTRAINT fk_pipecat_agents_agent_config_version_id_agent_config_versions FOREIGN KEY (agent_config_version_id) REFERENCES agent_config_versions(id) ON DELETE RESTRICT""",
    """ALTER TABLE platform_voice_catalog ADD CONSTRAINT ck_platform_voice_catalog_display_label CHECK (((display_label IS NULL) OR ((char_length(btrim(display_label)) >= 1) AND (char_length(btrim(display_label)) <= 60))))""",
    """ALTER TABLE users ADD CONSTRAINT uq_users_clerk_user_id UNIQUE (clerk_user_id)""",
    """CREATE INDEX ix_agent_speech_heals_previous ON agent_speech_heals USING btree (previous_id)""",
    """CREATE INDEX ix_calls_caller_memory_pending ON calls USING btree (agent_id, ended_at) WHERE (caller_memory_state = 'pending'::text)""",
    """CREATE INDEX ix_calls_engine_content_owed ON calls USING btree (tenant_id, engine_content_delete_requested_at) WHERE ((engine_content_delete_requested_at IS NOT NULL) AND ((engine_content_deleted_at IS NULL) OR (engine_content_recordings_pending > 0)))""",
    """CREATE INDEX ix_calls_knowledge_degraded ON calls USING btree (agent_id, created_at) WHERE (knowledge_state = ANY (ARRAY['absent'::text, 'fetch_failed'::text, 'identity_mismatch'::text, 'unsupported_format'::text]))""",
    """CREATE INDEX ix_engine_agent_routes_kb_drift_sweep ON engine_agent_routes USING btree (engine, kb_drift_checked_at NULLS FIRST) WHERE active""",
)


def _tenants(bind: sa.Connection) -> list[object]:
    # The owner runs this under FORCEd RLS with no tenant, where `organizations` reads as empty.
    op.execute("ALTER TABLE organizations NO FORCE ROW LEVEL SECURITY")
    try:
        return list(bind.execute(sa.text("SELECT id FROM organizations ORDER BY id")).scalars())
    finally:
        op.execute("ALTER TABLE organizations FORCE ROW LEVEL SECURITY")


def _every_paper_is_in_knowledge() -> None:
    if probe_skipped_offline("campaign papers that Knowledge does not have"):
        return
    bind = op.get_bind()
    entry = bind.execute(sa.text("SELECT current_setting('app.tenant_id', true)")).scalar()
    left = 0
    for tenant_id in _tenants(bind):
        bind.execute(
            sa.text("SELECT set_config('app.tenant_id', :t, true)"), {"t": str(tenant_id)}
        )
        left += bind.execute(_LEFT_BEHIND).scalar_one()
    bind.execute(sa.text("SELECT set_config('app.tenant_id', :t, true)"), {"t": entry or ""})
    if left:
        raise RuntimeError(f"{left} campaign paper(s) are not in Knowledge; nothing was dropped")


def _run(statement: str) -> None:
    # A literal colon is not a bind parameter here.
    op.execute(sa.text(statement.replace(":", "\\:")))


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _every_paper_is_in_knowledge()
    op.execute("DROP FUNCTION agent_script_check_due(integer)")
    for table in _TABLES:
        op.drop_table(table)
    op.execute("DROP FUNCTION call_latency_turns_are_numeric(jsonb)")
    for table, columns in _COLUMNS.items():
        op.execute(f"ALTER TABLE {table} " + ", ".join(f"DROP COLUMN {c}" for c in columns))
    for table, name, predicate in _KEPT_CHECKS:
        op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({predicate})")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table, name, _predicate in _KEPT_CHECKS:
        op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
    for statement in _RESTORED:
        _run(statement)
    for statement in (*_FUNCTIONS, *_MADE_AGAIN):
        _run(statement)
