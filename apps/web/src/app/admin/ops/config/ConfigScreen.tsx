"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { identityAnswerPending, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { KeyManagementPanel, SecretsPanel, inForce } from "@/app/admin/ops/SecretsPanel";
import { Wrong } from "@/app/admin/ops/ToolFold";
import { isForbidden } from "@/app/admin/withheld";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection, NOT_LOADED, openFold } from "@/app/c/[slug]/campaigns/FoldSection";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { useOpsConfig, type ConfigList } from "@/lib/api/opsConfig";
import { useSecrets } from "@/lib/api/opsSecrets";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { ConfigSectionBody } from "./ConfigSection";
import { ConfigSearchBar, ConfigSearchResults } from "./ConfigSearch";
import { StoreHealth, WhatChanged } from "./ConfigStatus";
import { configState, type ConfigState } from "./configField";
import { Withheld, WithheldSettings } from "./configPanels";
import {
  CREDENTIALS_SECTION,
  CONFIG_ROUTE,
  SETTINGS_FALLBACK,
  deepLinkAnchor,
  fieldsIn,
  foundHref,
  isFiltering,
  isUnset,
  screenSections,
  sectionAnchor,
  servedSections,
  type ConfigFilter,
  type ScreenSection,
} from "./configSections";
import { rowFacts, sectionLook } from "./sectionRows";

type Access = ReturnType<typeof useAdminAccess>;

const NO_FILTER: ConfigFilter = { query: "", changedOnly: false };

/**
 * PLATFORM CONFIGURATION — every setting this deployment can change without logging into
 * the server, and the vendor keys it signs in with, one row per subject (D-661).
 *
 * Job: find one setting, see its value and who set it, and change it safely.
 *
 * The sections, their order and which setting sits in which are SERVED with the settings
 * (`GET /v1/ops/config`), so this screen arranges and never guesses. Search and the
 * "differs from default" filter look across every section at once.
 *
 * A folded row says what its section holds and what in it is dead or missing. Its contents are mounted
 * when it is first opened and kept from then on: together the panels read a dozen things nobody asked
 * for, and a form half filled in has to survive a fold.
 *
 * Each section gates on ITS OWN permission: `platform:config` for the settings and prices,
 * `platform:secrets` for credentials. Nothing is mounted — and so nothing is requested — for
 * a session the server has refused, because on these surfaces the READ carries the write's
 * permission (`admin/withheld.tsx`). The mount also waits for the identity read to have
 * ANSWERED (`identityAnswerPending`), so nothing appears, populates and is then replaced.
 */
export function ConfigScreen() {
  const mayConfigure = useAdminAccess("platform:config", "change platform configuration");
  const maySecrets = useAdminAccess("platform:secrets", "save or replace credentials");
  const identityLoading = identityAnswerPending(useAdminMe());

  if (identityLoading || mayConfigure.refused) {
    return (
      <ConfigFrame
        state={null}
        identityLoading={identityLoading}
        mayConfigure={mayConfigure}
        maySecrets={maySecrets}
      />
    );
  }
  return <ReadableConfigScreen mayConfigure={mayConfigure} maySecrets={maySecrets} />;
}

/** Mounted only for a session that may read the configuration, so the read fires only then. */
function ReadableConfigScreen({ mayConfigure, maySecrets }: { mayConfigure: Access; maySecrets: Access }) {
  const query = useOpsConfig();
  const state = configState(query);
  return (
    <ConfigFrame
      state={state}
      identityLoading={false}
      mayConfigure={mayConfigure}
      maySecrets={maySecrets}
      problem={
        !query.error ? null : query.data ? (
          <ReadAgainFailed what="The settings did not refresh." read={query} />
        ) : (
          <ProblemNotice
            error={query.error}
            what="The settings did not load."
            note="The settings in force are unaffected."
            onRetry={() => query.refetch()}
          />
        )
      }
    />
  );
}

function ConfigFrame({
  state,
  identityLoading,
  mayConfigure,
  maySecrets,
  problem = null,
}: {
  /** `null` when this session does not read the configuration at all. */
  state: ConfigState | null;
  identityLoading: boolean;
  mayConfigure: Access;
  maySecrets: Access;
  problem?: ReactNode;
}) {
  const [filter, setFilter] = useState<ConfigFilter>(NO_FILTER);
  const config = state?.status === "read" ? state.config : undefined;
  const served = config ? servedSections(config) : undefined;
  const sections = screenSections(served);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const tell = useCallback((id: string, open: boolean) => {
    setShown((was) => {
      if (was.has(id) === open) return was;
      const next = new Set(was);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const waiting = identityLoading || state?.status === "loading";
  const filtering = config !== undefined && isFiltering(filter);
  const jump = useJumpTo(() => setFilter(NO_FILTER), !waiting);
  const router = useRouter();
  const wanted = useSearchParams().get("find");
  useEffect(() => {
    if (wanted !== null && config !== undefined) router.replace(foundHref(wanted, config), { scroll: false });
  }, [wanted, config, router]);

  /*
   * DECLARED TO THE SCREEN ASSISTANT WITH NO INVENTORY. Which vendor credentials a
   * deployment holds is a targeting oracle (`apps/api/ops/secret_routes.py`), so no key
   * name, count or "none installed" leaves this screen, not even for a `platform:secrets`
   * holder. What it declares is which section is open and whether this operator may see
   * it, because "why can I not see the credentials" is answered by a permission.
   */
  useCopilotSurface({
    route: CONFIG_ROUTE,
    title: "Platform configuration",
    realm: "admin",
    fields: [],
    facts: [
      { key: "identity", label: "Has the permission check answered", value: identityLoading ? "not yet" : "yes" },
      {
        key: "section",
        label: "Section open",
        value: filtering
          ? "search results"
          : sections.filter(({ id }) => shown.has(id)).map(({ label }) => label).join(", ") || "none, every row is folded",
      },
      {
        key: "platform_config",
        label: "Sections on platform:config — every section except credentials",
        value: identityLoading ? "unknown" : mayConfigure.refused ? "withheld" : "shown",
      },
      {
        key: "platform_secrets",
        label: "Section on platform:secrets — credentials and key management",
        value: identityLoading ? "unknown" : maySecrets.refused ? "withheld" : "shown",
      },
      {
        key: "no_inventory",
        label: "What this screen tells Pip about stored credentials",
        value: "nothing — not a key name, not a count",
      },
    ],
    apply: noFill,
  });

  return (
    // The search is pulled up onto the row of tabs over the page, and stands against this box.
    <PageStack className="relative">
      <CampaignTop list />
      {config && (
        <ConfigSearchBar
          filter={filter}
          unset={config.fields.filter((field) => !field.feature && field.used_by_current_engine && isUnset(field)).length}
          onChange={setFilter}
        />
      )}
      {config && problem && <Panel>{problem}</Panel>}
      {config && <StoreHealth config={config} />}

      {waiting ? (
        <Panel>
          <Skeleton rows={8} label="Loading the platform configuration…" />
        </Panel>
      ) : filtering && config ? (
        <ConfigSearchResults
          config={config}
          filter={filter}
          access={mayConfigure}
          secretsAccess={maySecrets}
          onClear={() => setFilter(NO_FILTER)}
          onJump={jump}
        />
      ) : (
        <>
          <div className={OPEN_ALL_UNDER}>
            <FoldGroup rows className={EVEN_ROWS}>
              {sections.map((section) =>
                section.id === CREDENTIALS_SECTION.id ? (
                  <KeysRow key={section.id} section={section} access={maySecrets} onShown={tell} />
                ) : (
                  <SettingsRow
                    key={section.id}
                    section={section}
                    state={state}
                    config={config}
                    access={mayConfigure}
                    problem={problem}
                    onShown={tell}
                  />
                ),
              )}
            </FoldGroup>
          </div>
          {config && (
            <FoldGroup rows className={EVEN_ROWS}>
              <WhatChanged config={config} />
            </FoldGroup>
          )}
        </>
      )}
    </PageStack>
  );
}

type Shown = (id: string, open: boolean) => void;

/**
 * What an open row holds. The row hides its contents by an attribute and keeps that to itself, so this
 * watches the attribute: nothing in here is mounted, or asks the server anything, before the first look.
 */
function RowContents({ id, onShown, children }: { id: string; onShown: Shown; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const row = box.current?.parentElement;
    if (!row) return undefined;
    const look = () => {
      onShown(id, !row.hidden);
      if (!row.hidden) setSeen(true);
    };
    look();
    const folds = new MutationObserver(look);
    folds.observe(row, { attributes: true, attributeFilter: ["hidden"] });
    return () => {
      folds.disconnect();
      onShown(id, false);
    };
  }, [id, onShown]);
  return <div ref={box}>{seen ? <RowBody className="flex min-w-0 flex-col gap-5">{children}</RowBody> : null}</div>;
}

/** One served section, or the whole of the settings where they could not be read or may not be. */
function SettingsRow({
  section: { id, label, hint },
  state,
  config,
  access,
  problem,
  onShown,
}: {
  section: ScreenSection;
  state: ConfigState | null;
  config: ConfigList | undefined;
  access: Access;
  problem: ReactNode;
  onShown: Shown;
}) {
  const section = config ? servedSections(config).find((served) => served.id === id) : undefined;
  const { icon, tone } = sectionLook(id);
  const facts = config && section ? rowFacts(id, fieldsIn(section, config)) : null;
  return (
    <FoldSection
      id={sectionAnchor(id)}
      title={label}
      tone={tone}
      icon={icon}
      hint={hint}
      // Refused or failed: there is nothing else to look at, and the reason is inside.
      defaultOpen={facts === null ? true : undefined}
      value={
        facts ? (
          <RowValue chip={facts.chip} tone={facts.tone}>
            {facts.value}
          </RowValue>
        ) : state?.status === "unreadable" ? (
          <Wrong>{NOT_LOADED()}</Wrong>
        ) : (
          "Not shown to your account"
        )
      }
      done={facts?.done}
    >
      <RowContents id={id} onShown={onShown}>
        {access.refused || state === null ? (
          <WithheldSettings reason={access.reason} />
        ) : state.status === "forbidden" ? (
          <WithheldSettings reason={state.said ?? "Your admin role cannot see platform configuration."} />
        ) : state.status === "unreadable" ? (
          problem
        ) : config && section ? (
          <ConfigSectionBody section={section} config={config} access={access} />
        ) : (
          // Unreachable while the rows are built from the same read; said rather than blank.
          <p className="text-body text-ink-muted">
            {SETTINGS_FALLBACK.hint} This section is not in the list the platform served.
          </p>
        )}
      </RowContents>
    </FoldSection>
  );
}

/**
 * The vendor keys, on a permission of their own. THE SHARPEST EDGE IN EITHER CONSOLE: refused, the row
 * says what each panel is for and nothing whatever about what is installed.
 */
function KeysRow({ section: { id, label, hint }, access, onShown }: { section: ScreenSection; access: Access; onShown: Shown }) {
  const keys = useSecrets(access.allowed);
  const { icon, tone } = sectionLook(id);
  const held = keys.data?.secrets;
  const missing = held?.filter((key) => !inForce(key)).length ?? 0;
  const why = access.reason ?? "Your admin account cannot save or replace credentials.";
  return (
    <FoldSection
      id={sectionAnchor(id)}
      title={label}
      tone={tone}
      icon={icon}
      hint={hint}
      value={
        access.refused || isForbidden(keys.error) ? (
          "Not shown to your account"
        ) : held ? (
          <RowValue chip={missing > 0 ? `${formatCount(missing)} missing` : null}>
            {formatCount(held.length - missing)} of {formatCount(held.length)} saved
          </RowValue>
        ) : keys.error ? (
          <Wrong>{NOT_LOADED()}</Wrong>
        ) : null
      }
      done={held !== undefined && missing === 0}
    >
      <RowContents id={id} onShown={onShown}>
        {access.refused ? (
          <Withheld
            reason={why}
            holds={[
              ["Vendor credentials", "Key names and their last four characters."],
              ["Key management", "The active master key and how many keys still use an older one."],
            ]}
          />
        ) : (
          <>
            <SecretsPanel access={access} />
            <KeyManagementPanel access={access} />
          </>
        )}
      </RowContents>
    </FoldSection>
  );
}

/** How long a search hit stays highlighted after the jump. */
const HIGHLIGHT_MS = 2500;
/** How long the jump waits for its target to render: a panel reads its own data first. */
const FIND_TARGET_MS = 3000;
const HIGHLIGHT = ["ring-2", "ring-brand", "ring-offset-2"];

/**
 * A search result's jump: clear the search, open the row that holds the target, then
 * scroll to it and outline it briefly once it has rendered. The section is a URL param, so
 * the place can be sent to somebody.
 *
 * A deep link from another screen (`configHref`: `?section=…&panel=…`, `&credential=…` or
 * `&setting=…`) lands through the same find, scroll and outline once the screen has read
 * what it shows (`ready`), and once per link, so the outline does not come back on every
 * re-render.
 */
function useJumpTo(clearSearch: () => void, ready: boolean): (section: string, anchor: string) => void {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [target, setTarget] = useState<{ section: string; anchor: string } | null>(null);
  // A link to a section alone lands on its row and opens it.
  const section = params.get("section");
  const deepLink = deepLinkAnchor(params) ?? (section ? sectionAnchor(section) : null);
  const [landed, setLanded] = useState<string | null>(null);
  const linked = ready && deepLink !== null && deepLink !== landed ? deepLink : null;
  const anchor = target?.anchor ?? linked;
  const within = target?.section ?? section;

  useEffect(() => {
    if (anchor === null) return;
    const finish = () => {
      setTarget(null);
      if (linked !== null) setLanded(linked);
    };
    const started = Date.now();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const find = () => {
      // Its row first: what is in a row that was never opened is not in the page yet.
      const row = within === null ? null : document.getElementById(sectionAnchor(within));
      if (row?.querySelector('h2 [aria-expanded="false"]')) openFold(sectionAnchor(within ?? ""));
      const element = document.getElementById(anchor);
      if (element) {
        // A setting only another engine reads is inside a closed fold.
        for (let fold = element.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) {
          fold.open = true;
        }
        // A folded group hides its rows behind the button that names them.
        const shut = element.closest<HTMLElement>("[hidden]");
        const button = shut?.id ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(shut.id)}"]`) : null;
        if (button) {
          button.click();
          frame = requestAnimationFrame(find);
          return;
        }
        element.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
        element.classList.add(...HIGHLIGHT);
        element.setAttribute("data-search-hit", "true");
        timer = setTimeout(() => {
          element.classList.remove(...HIGHLIGHT);
          element.removeAttribute("data-search-hit");
          finish();
        }, HIGHLIGHT_MS);
        return;
      }
      if (Date.now() - started < FIND_TARGET_MS) frame = requestAnimationFrame(find);
      else finish();
    };
    frame = requestAnimationFrame(find);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [anchor, linked, within]);

  return (section, jumpTo) => {
    clearSearch();
    const next = new URLSearchParams(params.toString());
    next.set("section", section);
    for (const name of ["panel", "credential", "setting"]) next.delete(name);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
    setTarget({ section, anchor: jumpTo });
  };
}
