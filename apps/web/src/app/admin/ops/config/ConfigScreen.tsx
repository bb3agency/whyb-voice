"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { identityAnswerPending, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { Drawer } from "@/components/console/drawer";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useOpsConfig, type ConfigGroup } from "@/lib/api/opsConfig";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { ConfigSearchBar, ConfigSearchResults } from "./ConfigSearch";
import { StoreHealth } from "./ConfigStatus";
import { ConfigTopicBody } from "./ConfigTopic";
import { configState, type ConfigState } from "./configField";
import { WithheldSettings, type PanelAccess } from "./configPanels";
import {
  CONFIG_ROUTE,
  KEYS_ALONE,
  fieldsIn,
  foundHref,
  isFiltering,
  lacking,
  landingOf,
  servedGroups,
  topicsOf,
  type ConfigFilter,
  type Landing,
} from "./configTopics";
import { TopicRow } from "./TopicRow";

type Access = ReturnType<typeof useAdminAccess>;

const NO_FILTER: ConfigFilter = { query: "", changedOnly: false };

/**
 * CONFIGURATION (D-1405): every setting this deployment can change without logging into the server,
 * and the keys our services sign in with, as a few cards of topics. Each topic opens beside the page.
 *
 * Job: find one setting, see its value and who set it, and change it safely.
 *
 * The cards, their topics and which setting sits where are SERVED with the settings
 * (`GET /v1/ops/config`), so this page arranges and never guesses. The search and its filters look
 * across every topic at once.
 *
 * What a topic holds is mounted when it is opened: together the panels read a dozen things nobody
 * asked for.
 *
 * Settings and prices gate on `platform:config`, keys on `platform:secrets`. Nothing is mounted, and
 * so nothing is requested, for a session the server has refused, because on these surfaces the READ
 * carries the write's permission (`admin/withheld.tsx`). The mount also waits for the identity read
 * to have ANSWERED (`identityAnswerPending`), so nothing appears and is then replaced.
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
  /** Null when this session does not read the configuration at all. */
  state: ConfigState | null;
  identityLoading: boolean;
  mayConfigure: Access;
  maySecrets: Access;
  problem?: ReactNode;
}) {
  const [filter, setFilter] = useState<ConfigFilter>(NO_FILTER);
  const [open, setOpen] = useState<string | null>(null);
  const config = state?.status === "read" ? state.config : undefined;
  const topic = topicsOf(config).find((each) => each.id === open) ?? null;
  const access: PanelAccess = { settings: mayConfigure, keys: maySecrets };
  const waiting = identityLoading || state?.status === "loading";
  const filtering = config !== undefined && isFiltering(filter);
  const params = useSearchParams();
  const wanted = params.get("find") ?? params.get("setting");
  const router = useRouter();
  useEffect(() => {
    if (wanted === null || config === undefined) return;
    const found = foundHref(wanted, config);
    // A name alone, or a setting that is on the Client features page, goes on to its own link.
    if (params.has("find") || !found.startsWith(`${CONFIG_ROUTE}?`)) router.replace(found, { scroll: false });
  }, [wanted, params, config, router]);
  useLanding(config === undefined ? undefined : landingOf(params, config), landingOf(params, undefined), waiting, setOpen);

  const close = () => {
    setOpen(null);
    // The link that opened it is spent, so the same link can open it again.
    if (params.toString() !== "") router.replace(CONFIG_ROUTE, { scroll: false });
  };

  /*
   * DECLARED TO THE SCREEN ASSISTANT WITH NO INVENTORY. Which vendor credentials a
   * deployment holds is a targeting oracle (`apps/api/ops/secret_routes.py`), so no key
   * name, count or "none installed" leaves this screen, not even for a `platform:secrets`
   * holder. What it declares is which topic is open and whether this operator may see
   * it, because "why can I not see the credentials" is answered by a permission.
   */
  useCopilotSurface({
    route: CONFIG_ROUTE,
    title: "Platform configuration",
    realm: "admin",
    fields: [],
    facts: [
      { key: "identity", label: "Has the permission check answered", value: identityLoading ? "not yet" : "yes" },
      { key: "topic", label: "Topic open", value: topic?.label ?? (filtering ? "none, a search is on" : "none") },
      {
        key: "platform_config",
        label: "Topics on platform:config: all of them except Keys",
        value: identityLoading ? "unknown" : mayConfigure.refused ? "withheld" : "shown",
      },
      {
        key: "platform_secrets",
        label: "The topic Keys, on platform:secrets",
        value: identityLoading ? "unknown" : maySecrets.refused ? "withheld" : "shown",
      },
      {
        key: "no_inventory",
        label: "What this screen tells Pip about stored credentials",
        value: "nothing: not a key name, not a count",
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
          unset={lacking(config.fields.filter((field) => !field.feature)).unset}
          onChange={setFilter}
        />
      )}
      {config && problem && <Panel>{problem}</Panel>}
      {config && <StoreHealth config={config} />}

      {waiting ? (
        <Panel>
          <Skeleton rows={8} label="Loading the configuration" />
        </Panel>
      ) : filtering && config ? (
        <ConfigSearchResults
          config={config}
          filter={filter}
          access={access}
          onClear={() => setFilter(NO_FILTER)}
          onOpen={setOpen}
        />
      ) : config ? (
        // Columns, not a grid: a card is as tall as its topics, and a grid would leave holes beside it.
        <div className="@container">
          <div className="gap-x-(--panel-gap,1.25rem) *:mb-(--panel-gap,1.25rem) *:break-inside-avoid @4xl:columns-2">
            {servedGroups(config).map((group) => (
              <GroupCard key={group.id} group={group}>
                {group.topics.map((each) => (
                  <TopicRow key={each.id} topic={each} config={config} access={access} onOpen={() => setOpen(each.id)} />
                ))}
              </GroupCard>
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Refused or failed: the reason is what there is to see. The keys have a read of their own. */}
          {state?.status === "unreadable" ? (
            <Panel>{problem}</Panel>
          ) : (
            <WithheldSettings
              reason={
                state?.status === "forbidden"
                  ? (state.said ?? "Your admin role cannot see platform configuration.")
                  : mayConfigure.reason
              }
            />
          )}
          <GroupCard group={{ id: "keys", label: "Connections", note: null, topics: [KEYS_ALONE] }}>
            <TopicRow topic={KEYS_ALONE} config={undefined} access={access} onOpen={() => setOpen(KEYS_ALONE.id)} />
          </GroupCard>
        </>
      )}
      <Drawer
        // What is half typed in one topic is not carried into the next.
        key={topic?.id}
        open={topic !== null}
        onClose={close}
        title={topic?.label ?? ""}
        description={topic?.line}
        width={topic && config && fieldsIn(topic, config).length === 0 ? "xl" : "lg"}
        initialFocus="container"
      >
        {topic && <ConfigTopicBody topic={topic} config={config} access={access} />}
      </Drawer>
    </PageStack>
  );
}

function GroupCard({ group, children }: { group: ConfigGroup; children: ReactNode }) {
  return (
    <Panel as="section">
      <h2 className="text-heading text-ink">
        {group.label}
        {group.note && <span className="block text-meta font-normal text-ink-muted sm:ml-2 sm:inline">{group.note}</span>}
      </h2>
      <ul className="-mx-(--panel-x) -mb-(--panel-y) mt-(--panel-y) divide-y divide-line border-t border-line">{children}</ul>
    </Panel>
  );
}

/** How long a search hit stays highlighted after the jump. */
const HIGHLIGHT_MS = 2500;
/** How long the jump waits for its target to render: a panel reads its own data first. */
const FIND_TARGET_MS = 3000;
const HIGHLIGHT = ["ring-2", "ring-brand", "ring-offset-2"];

/**
 * A link from another screen (`configHref`): its topic opens, and the setting, panel or key it names is
 * scrolled to and outlined briefly once it has rendered. Once per link, so closing the drawer does not
 * bring it back on the next render.
 *
 * `alone` is the landing where the settings could not be read: a link to a key still opens the keys.
 */
function useLanding(
  read: Landing | null | undefined,
  alone: Landing | null,
  waiting: boolean,
  open: (topic: string) => void,
): void {
  const link = useSearchParams().toString();
  const landing = read === undefined ? alone : read;
  const [done, setDone] = useState<string | null>(null);
  const topic = waiting || done === link ? null : (landing?.topic ?? null);
  const anchor = landing?.anchor ?? null;
  useEffect(() => {
    if (link === "") setDone(null);
  }, [link]);
  const show = useRef(open);
  show.current = open;

  useEffect(() => {
    if (topic === null) return;
    show.current(topic);
    if (anchor === null) {
      setDone(link);
      return;
    }
    const started = Date.now();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const find = () => {
      const element = document.getElementById(anchor);
      if (element) {
        // A folded part hides its rows behind the button that names them.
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
          setDone(link);
        }, HIGHLIGHT_MS);
        return;
      }
      if (Date.now() - started < FIND_TARGET_MS) frame = requestAnimationFrame(find);
      else setDone(link);
    };
    frame = requestAnimationFrame(find);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [topic, anchor, link]);
}
