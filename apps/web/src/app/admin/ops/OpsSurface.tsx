"use client";

import { useCallback, useState } from "react";

import { PanelBoundary } from "@/app/admin/PanelBoundary";
import { useAdminAccess } from "@/app/admin/access";
import { ReadFailure } from "@/components/admin/readFailure";
import { KeepRoom } from "@/components/arc/waiting";
import { FoldPanels } from "@/components/console/foldPanel";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { Skeleton } from "@/components/ui";
import { usePlatformState } from "@/lib/api/admin";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AuditChainPanel } from "./AuditChainPanel";
import { CarrierRecordingsPanel } from "./CarrierRecordingsPanel";
import { EngineDriftPanel } from "./EngineDriftPanel";
import { EngineHealthPanel } from "./EngineHealthPanel";
import { LoadShedPanel } from "./LoadShedPanel";
import { OutboundHaltPanel } from "./OutboundHaltPanel";
import { OpsStatusStrip } from "./OpsStatusStrip";
import { PipecatCloudPanel } from "./PipecatCloudPanel";
import { OutboxReplayPanel } from "./OutboxReplayPanel";
import { TmRegistrationPanel } from "./TmRegistrationPanel";
import { UnknownStatePanel } from "./UnknownStatePanel";
import { VendorDeletionsPanel } from "./VendorDeletionsPanel";
import { WebhooksPanel } from "./WebhooksPanel";
import { opsAccess } from "./opsAccess";
import { deadLetterState, engineDriftState } from "./opsSurfaceState";
import { OpsJumps } from "./ToolFold";

/**
 * The operations surface — the big red switch, the load-shed mode, the one legal fact
 * with the same shape as a switch (whether WHYB Voice is a live registered telemarketer,
 * SEC-COMP §3 company half), and the two platform recovery levers: the outbox dead-letter
 * replay and the audit-chain verification.
 *
 * ## Why the last three are here at all
 *
 * `POST /v1/ops/platform`'s `load_shed_mode`, `POST /v1/ops/outbox/replay` and
 * `GET /v1/ops/audit/verify` existed with no path in the console, so
 * `runbooks/calls-stopped.md` §2 and `webhook-delivery-failures.md` told an operator to
 * hand-assemble a curl — one of them with a step-up header in it — against production,
 * mid-incident, from the document people follow when they are least careful. Every one of
 * them is now a control here, and the runbook names the screen and keeps the curl only as
 * the fallback for a console that cannot load.
 *
 * ## The gating is not uniform, and the difference is the point
 *
 * The three switches that live on the `platform_state` ROW are gated on `opsAccess` —
 * permission AND a successful read of that row. The replay and the verification are gated
 * on the permission alone, because neither reads or moves that row: refusing to let an
 * operator verify the audit chain because an unrelated row was unreadable would remove
 * the control precisely when the platform is behaving strangely.
 *
 * ONE PERMISSION, NOT THREE. This screen used to carry the platform-configuration,
 * credential and key-management panels as well, on `platform:config` and
 * `platform:secrets` — so a screen the sidebar could describe with only one permission
 * string actually needed three, and the two it could not name were the two the founder
 * installs every vendor key with. They are `/admin/ops/config` now, with a sidebar entry
 * of their own (the founder's correction to D-457). What is left here is the INCIDENT
 * surface, and every route it calls is `ops:manage`.
 *
 * ## The properties every control on this screen holds
 *
 * This is the only screen in either realm whose controls act on EVERY tenant at once, so
 * four properties are deliberate and none of them are styling:
 *
 * 1. **THERE IS NO DEFAULT STATE.** `halted` used to be `state.data?.outbound_halted ??
 *    false`, which is the single most dangerous line this console could contain: a read
 *    that failed — expired session, API down, an operator whose role does not hold
 *    `ops:manage` — rendered "Outbound calling: running" with a green pip beside it. An
 *    operator diagnosing "our calls have stopped" (runbooks/calls-stopped.md §1) would
 *    have crossed the switch off the list and gone hunting elsewhere, and an operator
 *    mid-incident would have believed a halt they had just ordered had not taken. The
 *    state is now `boolean | null`, null renders as an explicit "we do not know", and
 *    every control is dead while it is null.
 * 2. **The controls are gated on the permission the ROUTE requires, before the click.**
 *    `GET /v1/ops/platform` and every write on this router are `ops:manage`, which only
 *    `superadmin` holds (core/rbac.py) — an `operator` who types this URL is refused by
 *    the API on everything here. The gate is `useAdminAccess` (`@/app/admin/access`),
 *    reading the admin realm's own identity at `GET /v1/admin/me`, so the controls
 *    disable themselves with the reason rather than offering a button whose only outcome
 *    is a 403 that reads like a fault.
 *
 *    This screen used to derive that from its OWN 403 instead, because there was no
 *    admin-realm identity endpoint to ask — `/v1/me` reaches the admin realm only when
 *    `X-Impersonate-Org` is present (core/auth.py), and this screen's whole subject is
 *    the row that belongs to no tenant, so it had no slug to impersonate into. That was
 *    sound (the read and the writes carry the identical permission) and it is still not
 *    the mechanism, for two reasons: it could answer only once a request had FAILED, and
 *    it was one of three different answers to one question — the same question the nav
 *    has to ask about screens nobody has opened.
 *
 *    The state precondition below is unchanged and is NOT about permissions: a control
 *    that can move a state we could not read is how a halt gets applied twice.
 * 3. **Every control that CHANGES something says what it will do before it is clicked**,
 *    and takes a typed confirmation — echoed to the API as a step-up header, on every one
 *    of them (`platformConfirmation`, `spendCapConfirmation`,
 *    `OUTBOX_REPLAY_CONFIRMATION`). It is not the second factor: admin-realm MFA is
 *    enforced by the API on every admin session (`core/auth.py::verify_token`, the
 *    `fva` claim), so this whole screen is already behind it. The confirmation is the
 *    other half — MFA says WHO holds the session, for the next twelve hours; the typed
 *    word says WHICH act they meant, on this click. A fully verified operator is exactly
 *    who mis-clicks the big red switch, so neither replaces the other (ops/routes.py
 *    records the rejected alternative of dropping it).
 *
 *    ONE asymmetry remains and it is argued at its panel: the audit-chain verification
 *    takes neither a typed word nor a header, because it writes nothing and a
 *    confirmation on a read only teaches operators to type past them. The outbox replay
 *    used to be the second: it collected the typed word and sent NO header, honestly,
 *    because the route accepted none — and the route was the half that was wrong. It is
 *    the most outward-facing write on this screen (it redelivers other people's clients'
 *    data into other people's systems) and it was the only one a single unconfirmed POST
 *    could reach. Both halves closed together; `WriteFailure` renders what a refused
 *    confirmation now means.
 * 4. **`tm_registration.is_live` is DISPLAYED, never computed.** The launch gate refuses
 *    every tenant's campaign with `tm_registration_missing` from the same property, so a
 *    console that decided for itself whether `submitted` counts would be capable of
 *    showing a green platform while every client's launch was being refused. The same
 *    rule governs the two new readouts: the replay renders the server's count and the
 *    verification renders the server's verdict, including a FAILURE, which stays on
 *    screen in the stop palette rather than passing as a notification.
 *
 * 5. **A control whose blast radius can be MEASURED shows the measurement before the
 *    confirmation.** The dead-letter replay used to be the exception and said so in its
 *    own words: there was no count to publish, so an operator confirmed a redelivery of
 *    unknown size, mix and age while every other confirmation here named something
 *    visible. `outbox_dead_letters` closed that, and the three properties it must hold are
 *    property 1 again in another dialect — a depth we could not read is not a zero, an
 *    empty queue is not an unreadable one, and neither is a reason to hide the control.
 *
 * WHAT ELSE THE DESIGN PASS FIXED: `halt_reason` was on the wire (`PlatformStateOut`) and
 * on no screen. The API added the column precisely because "why is outbound stopped" was
 * answerable only by whoever knew which log stream to grep — and this is the screen the
 * person who found it stopped is looking at. It is rendered beside the halt now.
 *
 * NOT HERE, and argued rather than forgotten: `POST /v1/ops/tenants/{id}/spend-cap/
 * recompute`. It is the fourth curl the runbook printed and it is the one control on that
 * list that names a TENANT — so it lives on that tenant's own screen
 * (`/admin/tenants/[tenantId]`), beside the ceilings that decide it. A picker here would
 * be a uuid typed into a form with no client's name, ceilings or counters next to it,
 * which is the curl's failure mode in a nicer font.
 *
 * NO `<h1>`: the admin shell (layout.tsx) derives the page title from the same nav list
 * it renders, so a heading here would print "Operations" twice — and would let the nav
 * entry be renamed while this screen went on arguing with it.
 *
 * ## Why the panels are seven files and not one
 *
 * This module was 2,173 lines, which is UX-DOCTRINE §6's smell with its named remedy:
 * extract by SUBJECT. Each panel below is a subject — one switch, one summary, one
 * recovery lever — with its own preconditions and its own confirmation, and each is now
 * its own file beside this one. Nothing about what any of them does changed; what changed
 * is that the hierarchy is visible from the directory listing rather than from a scroll.
 */

/**
 * The screen's field and control styling, written once.
 *
 * COPIED VERBATIM from `/c/[slug]/campaigns` — same strings, same order — because its
 * author flagged them as belonging in `ui.tsx` once a second screen needed them, and
 * copying identically is what makes that promotion a lift rather than a reconciliation.
 * `DANGER_BUTTON` is the one addition and it exists only here: it is the button that
 * stops every tenant's dialling, and `PRIMARY_BUTTON` (brand green) is the wrong colour
 * for it in a way that matters — an operator's eye should not find it in the same class
 * as "Create campaign".
 */

export function OpsSurface() {
  const state = usePlatformState();
  const [jumps, setJumps] = useState<Readonly<Record<string, number>>>({});
  const jump = useCallback((id: string) => setJumps((was) => ({ ...was, [id]: (was[id] ?? 0) + 1 })), []);
  const mayManage = useAdminAccess("ops:manage", "change platform-wide switches");
  // The SAME permission — every route on `/v1/ops` is `ops:manage` — asked with a second
  // sentence, because the refusal is read beside the control and "you cannot change
  // platform-wide switches" is the wrong description of a button that replays a dead
  // letter queue. `useAdminMe` shares one query key, so this is a second verdict on one
  // request, not a second request.
  const mayRecover = useAdminAccess("ops:manage", "run the platform recovery tools");
  // TWO VERDICTS, NOT FOUR. `platform:config` and `platform:secrets` were read here as
  // well until their panels moved to `/admin/ops/config`; this screen now asks about one
  // permission, which is what its own nav entry has always declared.
  const access = opsAccess(mayManage, state);

  // Error before data, as the three readers below already do: a failed poll leaves the last
  // answer in `data`, and a halt applied since would otherwise sit under a green "Running".
  const platform = state.error ? undefined : state.data;
  /*
   * The SAME readers the panels below are given, computed once and handed to both, so the
   * facts and the panels cannot disagree about whether the platform row is readable.
   */
  const deadLetters = deadLetterState(state);
  const engineDrift = engineDriftState(state);
  /*
   * THE OPERATIONS SURFACE, DECLARED TO THE SCREEN ASSISTANT.
   *
   * NOT CROSS-TENANT AT ALL — this is the one admin screen whose whole subject is the
   * PLATFORM, so there is no per-client detail to weigh. Everything here is a switch
   * position, a queue depth or a count of agents, and every one of those applies to every
   * client at the same moment.
   *
   * NO FIELDS, and that is the decision worth recording. Each of the three switches below
   * is a typed confirmation plus a written reason, deliberately: the halt stops every
   * client's outbound dialling, and the TM registration is a legal fact about this company.
   * A model that could put a value in those forms would be one keystroke from moving them,
   * and the person's typed confirmation is the whole control. So the assistant reads this
   * screen and explains it; the levers stay in human hands.
   *
   * `halt_reason` IS DELIBERATELY WITHHELD even though it is on screen. It is operator free
   * text, and free text about an incident is where a phone number ends up. Whether a reason
   * was recorded is the fact worth having; the words are on the screen the operator is
   * already looking at.
   */
  useCopilotSurface({
    route: "/admin/ops",
    title: "Operations",
    realm: "admin",
    fields: [],
    facts: platform
      ? [
          {
            key: "outbound_halted",
            label: "Big red switch — outbound dialling halted platform-wide",
            value: platform.outbound_halted ? "yes, halted" : "no, running",
          },
          {
            key: "halt_reason_recorded",
            label: "Is a halt reason on file (the text itself is not sent)",
            value: platform.halt_reason ? "yes" : "no",
          },
          { key: "load_shed_mode", label: "Load-shed mode", value: platform.load_shed_mode },
          {
            key: "tm_registration",
            label: "WHYB Voice's telemarketer registration",
            value: `${platform.tm_registration.status}${platform.tm_registration.is_live ? " (live)" : " (not live)"}`,
          },
          {
            key: "outbox_dead_letters",
            label: "Outbox dead-letter queue",
            value:
              deadLetters.status === "read"
                ? `${deadLetters.queue.depth} dead-lettered, ${deadLetters.queue.deferred} deferred`
                : "could not be read",
          },
          {
            key: "engine_drift",
            label: "Engine agents by engine-config drift",
            value:
              engineDrift.status === "read"
                ? `${engineDrift.drift.in_sync} in sync, ${engineDrift.drift.out_of_sync} out of sync, ${engineDrift.drift.undetermined} undetermined, ${engineDrift.drift.never_checked} never checked, of ${engineDrift.drift.live_agents} live`
                : "could not be read",
          },
          {
            key: "may_manage",
            label: "May this operator move these switches",
            value: mayManage.allowed ? "yes" : "no",
          },
        ]
      : [
          {
            key: "platform",
            label: "The platform state row",
            // The `boolean | null` the whole screen is built around: "we could not read it"
            // is never rendered as "outbound is running", here least of all.
            value: state.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  return (
    <PageStack>
      <PageTop
        summary="Each switch here affects every client and needs a reason."
      />
      {/* An account that may not see them is told so below, where the switches would be. */}
      {state.error && !mayManage.refused && (
        <Panel>
          <ReadFailure
            error={state.error}
            what="We could not load the platform's switches"
            onRetry={() => state.refetch()}
          />
        </Panel>
      )}
      {/* Every part has its own boundary: one that meets a value it does not know must not take the
          big red switch off the page with it. */}
      <PanelBoundary title="The summary">
        <OpsStatusStrip platform={platform} deadLetters={deadLetters} engineDrift={engineDrift} onJump={jump} />
      </PanelBoundary>

      {/* The switches are never folded: in an incident they must be one glance away. They come first,
          side by side where there is room, then what the platform says of itself. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-(--panel-gap,1.25rem) *:scroll-mt-4 @4xl:grid-cols-2 @4xl:*:grid">
          {state.isLoading ? (
            <>
              <KeepRoom name="ops.outbound">
                <Panel>
                  <Skeleton rows={3} />
                </Panel>
              </KeepRoom>
              <KeepRoom name="ops.slowdown">
                <Panel>
                  <Skeleton rows={3} />
                </Panel>
              </KeepRoom>
            </>
          ) : (
            <>
              {!platform && (
                <div className="@4xl:col-span-2">
                  <UnknownStatePanel reason={access.reason} />
                </div>
              )}
              {/* Out of sight, not taken down, while the state cannot be read: a poll that fails once
                  would otherwise throw away the reason somebody is typing. */}
              {state.data && (
                <>
                  <div id={platform && "outbound"} hidden={!platform}>
                    <PanelBoundary title="Outbound calling">
                      <KeepRoom name="ops.outbound">
                        <OutboundHaltPanel state={state.data} known={platform !== undefined} access={access} />
                      </KeepRoom>
                    </PanelBoundary>
                  </div>
                  <div id={platform && "slowdown"} hidden={!platform}>
                    <PanelBoundary title="Slowdown">
                      <KeepRoom name="ops.slowdown">
                        <LoadShedPanel state={state.data} known={platform !== undefined} access={access} />
                      </KeepRoom>
                    </PanelBoundary>
                  </div>
                </>
              )}
            </>
          )}
          <div id="engine-health">
            <PanelBoundary title="Whether the voice platform answers">
              <KeepRoom name="ops.health">
                <EngineHealthPanel />
              </KeepRoom>
            </PanelBoundary>
          </div>
          {/* READ-ONLY: the sweep re-publishes nothing, and the repair a drift invites starts on
              the agent's own screen (D-121/D-123). */}
          <div id="drift">
            <PanelBoundary title="What the voice platform is running">
              <KeepRoom name="ops.drift">
                <Section
                  panel
                  title="What the voice platform is running"
                  info={
                    <p>
                      Every half hour we read each agent back from the voice platform (one for each live
                      line, running campaign, test copy and script test) and compare it with what we
                      published. The check only reads; it changes nothing.
                    </p>
                  }
                >
                  <EngineDriftPanel drift={engineDrift} />
                </Section>
              </KeepRoom>
            </PanelBoundary>
          </div>
        </div>
      </div>

      {/* Gated on the permission and NOT on `access`: none of these but the registration acts on
          the platform row, so an unreadable row is no reason to withhold them. */}
      <OpsJumps.Provider value={jumps}>
        <FoldPanels header={<h2 className="text-heading text-ink">Recovery and records</h2>}>
          <PanelBoundary title="Stuck outbound messages">
            <OutboxReplayPanel access={mayRecover} queue={deadLetters} />
          </PanelBoundary>
          {/* Where vendors report to us: set up or not, last heard, last refused (D-1136). */}
          <PanelBoundary title="Webhooks">
            <WebhooksPanel access={mayRecover} />
          </PanelBoundary>
          {/* What an erasure leaves for a person to ask a vendor for (D-1097). */}
          <PanelBoundary title="Deletions to ask for">
            <VendorDeletionsPanel access={mayRecover} />
          </PanelBoundary>
          {/* Recordings the phone company holds, which we never ask it to make (WP5). */}
          <PanelBoundary title="Carrier recordings">
            <CarrierRecordingsPanel access={mayRecover} />
          </PanelBoundary>
          {/* Our call loop on Pipecat Cloud: instances, calls, secret set, logs. */}
          <PanelBoundary title="Call loop on Pipecat Cloud">
            <PipecatCloudPanel access={mayRecover} />
          </PanelBoundary>
          <PanelBoundary title="Activity-log tamper check">
            <AuditChainPanel access={mayRecover} />
          </PanelBoundary>
          {state.data ? (
            <div hidden={!platform}>
              <PanelBoundary title="Our telemarketer registration">
                <TmRegistrationPanel registration={state.data.tm_registration} access={access} />
              </PanelBoundary>
            </div>
          ) : null}
        </FoldPanels>
      </OpsJumps.Provider>
    </PageStack>
  );
}
