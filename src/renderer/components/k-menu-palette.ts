/**
 * The K-Menu command palette: plain DOM, mounted on `document.body` of the root
 * window. A cluster's resources only exist in its frame, so the palette asks
 * that frame for them (and to open, delete or show logs) by `postMessage`; see
 * `frame-request.ts`.
 *
 * Whatever the palette shows is a list of rows computed from its state (the
 * typed text, the filters, the resources, the open action menu), with one
 * selection that follows the row's key. Every view goes through the same
 * keyboard handling and the same renderer.
 */

import { Renderer } from "@freelensapp/extensions";
import { KMenuPreferencesStore } from "../../common/store";
import { frameRequestTypes, requestFromFrame } from "../frame-request";
import { RecentResources } from "../recent";
import {
  type Filter,
  type FilterType,
  filterValues,
  matchesFilters,
  matchRanges,
  parseFilterInput,
  parseKindPrefix,
  rankValues,
  searchResources,
  searchTerms,
} from "../search";
import { NavigationService } from "../services/navigation-service";
import { displayShortcut, matchesShortcut } from "../shortcut";

import type { K8sResource } from "../services/k8s-resource-service";

/** At most this many rows are drawn; the status line says how many matched. */
const maxRows = 50;

interface Row {
  key: string;
  /** A heading drawn above the row when it differs from the previous row's. */
  section?: string;
  title: string;
  /** Character ranges of the title to highlight. */
  ranges?: Array<[number, number]>;
  badge?: string;
  meta?: string;
  /** Shown at the right: a count, "current", ... */
  aside?: string;
  danger?: boolean;
  /** What Enter does, for the footer. */
  enterLabel: string;
  run: () => void | Promise<void>;
  /** What Tab does on this row, if anything. */
  tab?: { label: string; run: () => void };
  /** The resource the row stands for: Tab, → and Cmd/Ctrl+Enter open its actions. */
  resource?: K8sResource;
}

interface View {
  rows: Row[];
  /** Shown in place of the list when it is empty. */
  empty?: string;
  loading?: boolean;
  status?: string;
  /** A line above the list naming what the rows act on. */
  context?: string;
  placeholder: string;
}

type Mode =
  | { name: "search" }
  | { name: "actions"; resource: K8sResource; previousInput: string }
  | { name: "confirm-delete"; resource: K8sResource; previousInput: string };

interface CommandDefinition {
  name: string;
  description: string;
  /** What follows the command name: a cluster, or a resource of `kinds`. */
  argument?: "cluster" | "resource";
  kinds?: string[];
  needsCluster: boolean;
}

const commands: CommandDefinition[] = [
  { name: "cluster", description: "Switch to another cluster", argument: "cluster", needsCluster: false },
  { name: "logs", description: "Show the logs of a pod", argument: "resource", kinds: ["Pod"], needsCluster: true },
  { name: "delete", description: "Delete a resource (asks first)", argument: "resource", needsCluster: true },
  { name: "refresh", description: "Reload the resources from the cluster", needsCluster: true },
];

interface ClusterEntry {
  id: string;
  name: string;
  meta?: string;
}

// Colours come from the Freelens theme, so the palette follows the light and
// dark themes; the fallbacks are the dark theme's.
const styles = `
  #k-menu-palette-container {
    --km-bg: var(--dialogBackground, var(--mainBackground, #1e1e1e));
    --km-border: var(--borderColor, #333);
    --km-faint: var(--borderFaintColor, #2a2a2a);
    --km-text: var(--textColorAccent, #fff);
    --km-text-2: var(--textColorSecondary, #a0a0a0);
    --km-text-3: var(--textColorDimmed, #777);
    --km-selected: color-mix(in srgb, var(--primary, #007acc) 18%, transparent);
    --km-accent: var(--primary, #007acc);
    --km-badge: color-mix(in srgb, var(--textColorSecondary, #a0a0a0) 16%, transparent);
    --km-error: var(--colorError, #ce3933);
  }
  #k-menu-palette-container .km-backdrop {
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(0, 0, 0, 0.45);
    display: flex; align-items: flex-start; justify-content: center;
    padding-top: 15vh;
    animation: km-fade 0.12s ease-out;
  }
  #k-menu-palette-container .km-modal {
    background: var(--km-bg); color: var(--km-text);
    border: 1px solid var(--km-border); border-radius: 8px;
    width: 640px; max-width: 90vw; max-height: 70vh;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
    display: flex; flex-direction: column; overflow: hidden;
    animation: km-slide 0.15s ease-out;
  }
  #k-menu-palette-container .km-head { padding: 12px 16px 10px; border-bottom: 1px solid var(--km-border); }
  #k-menu-palette-container .km-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  #k-menu-palette-container .km-chips:not(:empty) { margin-bottom: 8px; }
  #k-menu-palette-container .km-chip {
    display: inline-flex; align-items: center; gap: 4px;
    background: var(--km-badge); color: var(--km-text);
    border-radius: 4px; padding: 2px 4px 2px 8px; font-size: 12px;
  }
  #k-menu-palette-container .km-chip b { font-weight: 400; color: var(--km-text-2); }
  #k-menu-palette-container .km-chip button {
    background: none; border: none; color: var(--km-text-2); cursor: pointer;
    font-size: 15px; line-height: 1; padding: 0 2px; border-radius: 3px;
  }
  #k-menu-palette-container .km-chip button:hover { color: var(--km-text); }
  #k-menu-palette-container .km-input {
    width: 100%; box-sizing: border-box; background: transparent; border: none; outline: none;
    color: var(--km-text); font: inherit; font-size: 16px; padding: 4px 0;
  }
  #k-menu-palette-container .km-input::placeholder { color: var(--km-text-3); }
  #k-menu-palette-container .km-context {
    padding: 8px 16px; font-size: 12px; color: var(--km-text-2);
    border-bottom: 1px solid var(--km-faint);
  }
  #k-menu-palette-container .km-context.km-danger { color: var(--km-error); }
  #k-menu-palette-container .km-list { overflow-y: auto; padding: 4px 0; flex: 1 1 auto; min-height: 0; }
  #k-menu-palette-container .km-section {
    padding: 8px 16px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--km-text-3);
  }
  #k-menu-palette-container .km-row {
    display: flex; align-items: center; gap: 12px;
    padding: 8px 16px; cursor: pointer; border-left: 3px solid transparent;
  }
  #k-menu-palette-container .km-row.km-selected { background: var(--km-selected); border-left-color: var(--km-accent); }
  #k-menu-palette-container .km-row-main { flex: 1 1 auto; min-width: 0; }
  #k-menu-palette-container .km-title {
    font-size: 14px; color: var(--km-text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  #k-menu-palette-container .km-title mark { background: none; color: var(--km-accent); font-weight: 600; }
  #k-menu-palette-container .km-row.km-danger .km-title { color: var(--km-error); }
  #k-menu-palette-container .km-meta {
    font-size: 12px; color: var(--km-text-2); margin-top: 2px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  #k-menu-palette-container .km-badge {
    display: inline-block; padding: 1px 6px; margin-right: 8px; border-radius: 3px;
    background: var(--km-badge); color: var(--km-text-2); font-size: 11px;
  }
  #k-menu-palette-container .km-aside { font-size: 12px; color: var(--km-text-3); flex: none; }
  #k-menu-palette-container .km-empty { padding: 28px 16px; text-align: center; color: var(--km-text-2); font-size: 14px; }
  #k-menu-palette-container .km-spinner {
    width: 20px; height: 20px; margin: 0 auto 10px; border-radius: 50%; box-sizing: border-box;
    border: 3px solid var(--km-faint); border-top-color: var(--km-text-2);
    animation: km-spin 0.8s linear infinite;
  }
  #k-menu-palette-container .km-status {
    padding: 6px 16px; font-size: 12px; color: var(--km-text-3); border-top: 1px solid var(--km-faint);
  }
  #k-menu-palette-container .km-status:empty { display: none; }
  #k-menu-palette-container .km-status.km-error { color: var(--km-error); }
  #k-menu-palette-container .km-footer {
    display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 8px 16px;
    font-size: 12px; color: var(--km-text-2); border-top: 1px solid var(--km-border);
  }
  #k-menu-palette-container .km-footer kbd {
    font: inherit; font-size: 11px; color: var(--km-text);
    background: var(--km-badge); border-radius: 3px; padding: 0 5px; margin-right: 4px;
  }
  @keyframes km-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes km-slide { from { transform: translateY(-12px); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes km-spin { to { transform: rotate(360deg); } }
`;

function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value.toLocaleString("en-US")} ${value === 1 ? singular : plural}`;
}

function describeResource(resource: K8sResource): string {
  return resource.namespace
    ? `${resource.kind} ${resource.namespace}/${resource.name}`
    : `${resource.kind} ${resource.name}`;
}

function resourceKey(resource: K8sResource): string {
  return `resource:${resource.uid || describeResource(resource)}`;
}

function notify(kind: "ok" | "shortInfo", message: string) {
  try {
    Renderer.Component.Notifications[kind](message);
  } catch (error) {
    console.warn("[K-MENU] Could not show a notification:", error);
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");

    area.value = text;
    area.style.cssText = "position: fixed; opacity: 0;";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

/** Appends `text` to `element` with the `ranges` wrapped in <mark>, as text nodes only. */
function appendHighlighted(element: HTMLElement, text: string, ranges: Array<[number, number]>) {
  let position = 0;

  for (const [start, end] of ranges) {
    if (start > position) element.appendChild(document.createTextNode(text.slice(position, start)));

    const mark = document.createElement("mark");

    mark.textContent = text.slice(start, end);
    element.appendChild(mark);
    position = end;
  }

  if (position < text.length) element.appendChild(document.createTextNode(text.slice(position)));
}

export class KMenuPalette {
  private readonly container: HTMLDivElement;
  private readonly chips: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly contextBar: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private readonly statusBar: HTMLDivElement;
  private readonly footer: HTMLDivElement;
  private readonly style: HTMLStyleElement;

  private isOpen = false;
  private mode: Mode = { name: "search" };
  private filters: Filter[] = [];
  private rows: Row[] = [];
  private selectedKey: string | null = null;
  /** Set while an action waits for the cluster frame; Enter does nothing meanwhile. */
  private busy: string | null = null;
  private actionError: string | null = null;

  private allResources: K8sResource[] = [];
  private readonly resourceCache = new Map<string, K8sResource[]>();
  private readonly recent = new RecentResources();
  private clusters: ClusterEntry[] = [];

  private currentClusterId: string | null = null;
  private activeIframeSource: Window | null = null;

  private loadState: "idle" | "loading" | "refreshing" | "error" = "idle";
  private loadError: string | null = null;

  // Aborted by destroy(), which removes the window and document listeners: in
  // Freelens v2 the extension is unloaded and loaded again without a restart
  // (disable, update, development reload), and a listener left behind would keep
  // answering the shortcut for a palette that no longer exists.
  private readonly lifetime = new AbortController();

  constructor() {
    this.style = document.createElement("style");
    this.style.textContent = styles;
    document.head.appendChild(this.style);

    this.container = document.createElement("div");
    this.container.id = "k-menu-palette-container";
    this.container.style.display = "none";
    this.container.innerHTML = `
      <div class="km-backdrop">
        <div class="km-modal" role="dialog" aria-label="K-Menu">
          <div class="km-head">
            <div class="km-chips"></div>
            <input class="km-input" type="text" spellcheck="false" autocomplete="off"
              role="combobox" aria-expanded="true" aria-controls="k-menu-list" aria-autocomplete="list" />
          </div>
          <div class="km-context" hidden></div>
          <div class="km-list" id="k-menu-list" role="listbox"></div>
          <div class="km-status" aria-live="polite"></div>
          <div class="km-footer"></div>
        </div>
      </div>
    `;

    const find = <T extends Element>(selector: string) => this.container.querySelector(selector) as T;

    this.chips = find(".km-chips");
    this.input = find(".km-input");
    this.contextBar = find(".km-context");
    this.list = find(".km-list");
    this.statusBar = find(".km-status");
    this.footer = find(".km-footer");

    const backdrop = find<HTMLDivElement>(".km-backdrop");

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) this.close();
    });
    this.input.addEventListener("input", () => this.onInput());
    this.input.addEventListener("keydown", (event) => this.onKeyDown(event));

    document.body.appendChild(this.container);

    this.setupKeyboardListener();
    this.setupMessageListener();
  }

  // ---------------------------------------------------------------------------
  // Opening, closing and the cluster context

  private setupMessageListener() {
    window.addEventListener(
      "message",
      (event) => {
        if (event.data?.type !== "k-menu-toggle") return;

        // The cluster frame the shortcut was pressed in is the context.
        if (!this.isOpen) {
          this.activeIframeSource = event.source as Window;
          this.currentClusterId = event.data.clusterId ?? null;
        }

        this.toggle();
      },
      { signal: this.lifetime.signal },
    );
  }

  private setupKeyboardListener() {
    document.addEventListener(
      "keydown",
      (event: KeyboardEvent) => {
        const preferences = KMenuPreferencesStore.getInstanceOrCreate<KMenuPreferencesStore>();

        if (!preferences.enabled || !matchesShortcut(event, preferences.keyboardShortcut || "Cmd+K")) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();

        if (!this.isOpen) {
          this.useContextOfRootWindow();
        }

        this.toggle();
      },
      { signal: this.lifetime.signal },
    );
  }

  /**
   * The shortcut was pressed in the root window, not in a cluster frame: the
   * context is the cluster the root window shows, if any.
   */
  private useContextOfRootWindow() {
    const clusterId = window.location.pathname.match(/^\/cluster\/([a-f0-9]+)/)?.[1] ?? null;
    const frame = clusterId
      ? Array.from(document.querySelectorAll("iframe")).find((iframe) => {
          try {
            return new URL(iframe.src, window.location.href).hostname.startsWith(`${clusterId}.`);
          } catch {
            return false;
          }
        })
      : undefined;

    this.currentClusterId = frame?.contentWindow ? clusterId : null;
    this.activeIframeSource = frame?.contentWindow ?? null;
  }

  private get inCluster(): boolean {
    return this.activeIframeSource !== null && this.currentClusterId !== null;
  }

  public toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  public open() {
    this.isOpen = true;
    this.mode = { name: "search" };
    this.filters = [];
    this.busy = null;
    this.actionError = null;
    this.input.value = "";
    this.selectedKey = null;
    this.clusters = this.readClusters();
    this.container.style.display = "block";

    // Focus at once, so that what is typed right after the shortcut lands here.
    window.focus();
    this.input.focus();

    if (!this.inCluster) {
      this.allResources = [];
      this.loadState = "idle";
      this.loadError = null;
      this.render();
      return;
    }

    const cached = this.resourceCache.get(this.currentClusterId!);

    // Show the last list at once and refresh it in the background; nothing of
    // another cluster may stay in the list while this one loads.
    this.allResources = cached ?? [];
    void this.loadResources(cached !== undefined);
  }

  public close() {
    this.isOpen = false;
    this.container.style.display = "none";
    this.input.value = "";
    this.filters = [];
    this.rows = [];
    this.mode = { name: "search" };
  }

  // ---------------------------------------------------------------------------
  // Data

  private async loadResources(background: boolean): Promise<void> {
    const clusterId = this.currentClusterId;
    const frame = this.activeIframeSource;

    if (!clusterId || !frame) return;

    this.loadState = background ? "refreshing" : "loading";
    this.loadError = null;
    this.render();

    try {
      const { resources = [] } = await requestFromFrame<{ resources?: K8sResource[] }>(
        frame,
        frameRequestTypes.list,
        {},
        30000, // every store has its own, shorter limit in the cluster frame
        "The cluster did not answer in time",
      );

      this.resourceCache.set(clusterId, resources);

      // The user may have switched cluster while this was loading.
      if (clusterId !== this.currentClusterId) return;

      this.allResources = resources;
      this.loadState = "idle";
      // "deploy:" typed before the kinds were known.
      this.applyKindPrefix();
    } catch (error) {
      console.error("[K-MENU] Error loading resources:", error);

      if (clusterId !== this.currentClusterId) return;

      // A failed refresh keeps the resources already shown; only a first load
      // that fails leaves the list empty, and then says why.
      this.loadState = this.allResources.length === 0 ? "error" : "idle";
      this.loadError = error instanceof Error ? error.message : String(error);
    }

    this.render();
  }

  private readClusters(): ClusterEntry[] {
    let entities: any[] = [];

    try {
      entities = Renderer.Catalog.catalogEntities.getItemsForApiKind(
        "entity.k8slens.dev/v1alpha1",
        "KubernetesCluster",
      ) as any[];
    } catch (error) {
      console.warn("[K-MENU] Could not read the clusters from the catalog:", error);
    }

    // Several kubeconfig files can hold a context of the same name (a backup
    // of ~/.kube/config, say); name the file then.
    const nameCounts = new Map<string, number>();

    for (const entity of entities) {
      const name = entity?.metadata?.name;
      if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }

    return entities
      .filter((entity) => entity?.metadata?.name)
      .map((entity) => {
        const name: string = entity.metadata.name;
        const file: string | undefined = entity.metadata.labels?.file;
        const phase: string | undefined = entity.status?.phase;
        const meta = [phase, (nameCounts.get(name) ?? 0) > 1 ? file : undefined].filter(Boolean).join(" · ");

        return { id: entity.getId?.() ?? entity.metadata.uid ?? name, name, meta: meta || undefined };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------------------
  // Views

  private computeView(): View {
    if (this.mode.name === "actions") return this.actionsView(this.mode.resource);
    if (this.mode.name === "confirm-delete") return this.confirmDeleteView(this.mode.resource);

    const text = this.input.value;

    // Outside a cluster there is nothing to search; what is typed looks for a
    // command or a cluster to switch to.
    if (text.startsWith("/") || !this.inCluster) {
      return this.commandView(text.startsWith("/") ? text.slice(1) : text);
    }

    return this.searchView(text, "", undefined);
  }

  /**
   * Resources matching `text`, or the values of the filter being typed in it
   * (`kind:dep`). `prefix` is what stands before the text in the input
   * ("/logs "), kept when a filter is added; a command limits the kinds.
   */
  private searchView(text: string, prefix: string, command: CommandDefinition | undefined): View {
    const pool = command?.kinds
      ? this.allResources.filter((resource) => command.kinds!.includes(resource.kind))
      : this.allResources;
    const typedFilter = parseFilterInput(text);

    if (typedFilter) {
      return this.filterValueView(typedFilter.type, typedFilter.value, pool, prefix, command);
    }

    const results = searchResources(pool, text, this.filters);
    const terms = searchTerms(text);
    const recentResources =
      !text && this.filters.length === 0 && !command
        ? this.recentUids()
            .map((uid) => results.find(({ resource }) => resource.uid === uid)?.resource)
            .filter((resource): resource is K8sResource => resource !== undefined)
        : [];
    const recentSet = new Set(recentResources);
    const ordered = [...recentResources, ...results.map(({ resource }) => resource).filter((r) => !recentSet.has(r))];

    // Tab after "k", "na" or "no" completes the filter keyword.
    const keyword =
      !prefix && /^\w+$/.test(text)
        ? ["kind", "namespace", "node"].find((name) => name.startsWith(text.toLowerCase()))
        : undefined;

    const rows = ordered.slice(0, maxRows).map((resource): Row => {
      const row = this.resourceRow(resource, terms, command);

      if (recentResources.length > 0) {
        row.section = recentSet.has(resource) ? "Recent" : "All resources";
      }

      if (keyword) {
        row.tab = { label: `${keyword}:`, run: () => this.setInput(`${keyword}:`) };
      }

      return row;
    });

    let status: string | undefined;

    if (this.allResources.length > 0) {
      const [singular, plural] =
        text || this.filters.length > 0 ? ["match", "matches"] : command?.kinds ? ["pod", "pods"] : ["resource"];
      const total = count(results.length, singular, plural);

      status = results.length > rows.length ? `Showing ${rows.length} of ${total}, type to narrow` : total;
    }

    if (this.loadState === "refreshing") {
      status = status ? `${status} · refreshing…` : "Refreshing…";
    } else if (this.loadError && this.allResources.length > 0) {
      status = `${status} · could not refresh: ${this.loadError}`;
    }

    return {
      rows,
      empty: this.emptyMessage(text, command),
      loading: this.loadState === "loading" && this.allResources.length === 0,
      status,
      context: command ? `/${command.name}: ${command.description}` : undefined,
      placeholder: command
        ? `Search ${command.kinds ? "pods" : "resources"}`
        : "Search resources · pod: deploy: ns: node: to filter · / for commands",
    };
  }

  private filterValueView(
    type: FilterType,
    value: string,
    pool: K8sResource[],
    prefix: string,
    command: CommandDefinition | undefined,
  ): View {
    // Every value is offered; the count is what it leaves with the filters
    // already chosen.
    const counts = filterValues(
      pool.filter((resource) => matchesFilters(resource, this.filters)),
      type,
    );
    const chosen = new Set(this.filters.filter((filter) => filter.type === type).map((filter) => filter.value));
    const values = rankValues(filterValues(pool, type).keys(), value, type).filter(
      (candidate) => !chosen.has(candidate),
    );

    return {
      rows: values.slice(0, maxRows).map((candidate) => {
        const add = () => this.addFilter({ type, value: candidate }, prefix);

        return {
          key: `filter:${type}:${candidate}`,
          title: candidate,
          ranges: matchRanges(candidate, searchTerms(value)),
          badge: type,
          aside: count(counts.get(candidate) ?? 0, type === "node" ? "pod" : "resource"),
          enterLabel: "Add filter",
          run: add,
          tab: { label: "Add filter", run: add },
        };
      }),
      empty:
        this.allResources.length === 0
          ? this.emptyMessage("", undefined)
          : value
            ? `No ${type} matches "${value}"`
            : `No ${type} to filter by`,
      loading: this.loadState === "loading" && this.allResources.length === 0,
      status: values.length > maxRows ? `Showing ${maxRows} of ${count(values.length, type)}` : undefined,
      context: command ? `/${command.name}: ${command.description}` : undefined,
      placeholder: "",
    };
  }

  /** "/lo nginx" → the command it names (a unique prefix will do) and what follows it. */
  private parseCommand(text: string) {
    const match = /^(\S*)(\s+)?(.*)$/s.exec(text)!;
    const name = match[1].toLowerCase();
    const hasArgument = match[2] !== undefined;
    const available = commands.filter((command) => !command.needsCluster || this.inCluster);
    const prefixed = available.filter((candidate) => candidate.name.startsWith(name));
    const command = hasArgument
      ? (available.find((candidate) => candidate.name === name) ?? (prefixed.length === 1 ? prefixed[0] : undefined))
      : undefined;

    return { name, hasArgument, argument: match[3], available, command };
  }

  private commandView(text: string): View {
    const { name, argument, available, command } = this.parseCommand(text);

    if (command?.argument === "cluster") {
      return this.clusterView(argument);
    }

    if (command?.argument === "resource") {
      return this.searchView(argument, `/${command.name} `, command);
    }

    const words = searchTerms(text);
    const rows: Row[] = available
      .filter((candidate) => candidate.name.startsWith(name))
      .map((candidate) => {
        const complete = () => this.setInput(`/${candidate.name} `);

        return {
          key: `command:${candidate.name}`,
          section: "Commands",
          title: `/${candidate.name}`,
          ranges: name ? matchRanges(`/${candidate.name}`, [name]) : undefined,
          meta: candidate.description,
          enterLabel: candidate.argument ? "Choose" : "Run",
          run: candidate.argument ? complete : () => this.runCommand(candidate),
          tab: candidate.argument ? { label: "Complete", run: complete } : undefined,
        };
      });

    // Clusters are found by name without typing /cluster first.
    if (words.length > 0 || !this.inCluster) {
      rows.push(...this.clusterRows(words));
    }

    return {
      rows,
      empty: words.length > 0 ? `No command or cluster matches "${text}"` : "No clusters in the catalog",
      placeholder: this.inCluster ? "Type a command" : "Switch cluster · / for commands",
    };
  }

  private clusterView(text: string): View {
    return {
      rows: this.clusterRows(searchTerms(text)),
      empty: text ? `No cluster matches "${text}"` : "No clusters in the catalog",
      context: "/cluster: Switch to another cluster",
      placeholder: "",
    };
  }

  private clusterRows(terms: string[]): Row[] {
    // "/cluster" itself matches every cluster.
    const words = terms.filter((term) => !"cluster".startsWith(term) || term.length < 3);
    const matching = this.clusters.filter((cluster) =>
      words.every((word) => cluster.name.toLowerCase().includes(word)),
    );
    // The current cluster goes last: it is rarely the one wanted.
    const ordered = [
      ...matching.filter((cluster) => cluster.id !== this.currentClusterId),
      ...matching.filter((cluster) => cluster.id === this.currentClusterId),
    ];

    return ordered.map((cluster) => {
      const current = cluster.id === this.currentClusterId;

      return {
        key: `cluster:${cluster.id}`,
        section: "Clusters",
        title: cluster.name,
        ranges: matchRanges(cluster.name, words),
        badge: "cluster",
        meta: cluster.meta,
        aside: current ? "current" : undefined,
        enterLabel: current ? "Close" : "Switch",
        run: () => {
          if (!current) NavigationService.navigateToCluster(cluster.id);
          this.close();
        },
      };
    });
  }

  private actionsView(resource: K8sResource): View {
    const query = this.input.value.toLowerCase();
    const kubectl = this.kubectlCommand(resource);
    const actions: Row[] = [
      {
        key: "action:open",
        title: "Open details",
        enterLabel: "Open",
        run: () => this.openResource(resource),
      },
      ...(resource.kind === "Pod"
        ? [{ key: "action:logs", title: "Show logs", enterLabel: "Show logs", run: () => this.showLogs(resource) }]
        : []),
      {
        key: "action:copy-name",
        title: "Copy name",
        meta: resource.name,
        enterLabel: "Copy",
        run: () => this.copy(resource.name, "Name"),
      },
      {
        key: "action:copy-kubectl",
        title: "Copy kubectl command",
        meta: kubectl,
        enterLabel: "Copy",
        run: () => this.copy(kubectl, "kubectl command"),
      },
      {
        key: "action:delete",
        title: "Delete…",
        danger: true,
        enterLabel: "Delete…",
        run: () => this.confirmDelete(resource),
      },
    ];

    return {
      rows: actions.filter((action) => !query || action.title.toLowerCase().includes(query)),
      empty: `No action matches "${this.input.value}"`,
      context: describeResource(resource),
      placeholder: "Choose an action",
    };
  }

  private confirmDeleteView(resource: K8sResource): View {
    return {
      rows: [
        { key: "confirm:cancel", title: "Cancel", enterLabel: "Cancel", run: () => this.back() },
        {
          key: "confirm:delete",
          title: `Delete ${describeResource(resource)}`,
          danger: true,
          enterLabel: "Delete",
          run: () => this.deleteResource(resource),
        },
      ],
      context: `Delete ${describeResource(resource)}? This cannot be undone.`,
      placeholder: "Enter cancels · ↓ then Enter deletes",
    };
  }

  private resourceRow(resource: K8sResource, terms: string[], command: CommandDefinition | undefined): Row {
    const row: Row = {
      key: resourceKey(resource),
      title: resource.name,
      ranges: matchRanges(resource.name, terms),
      badge: resource.kind,
      meta: [resource.namespace, resource.nodeName && `on ${resource.nodeName}`].filter(Boolean).join(" · "),
      resource,
      enterLabel: "Open",
      run: () => this.openResource(resource),
      tab: { label: "Actions", run: () => this.showActions(resource) },
    };

    if (command?.name === "logs") {
      row.enterLabel = "Show logs";
      row.run = () => this.showLogs(resource);
    } else if (command?.name === "delete") {
      row.enterLabel = "Delete…";
      row.run = () => this.confirmDelete(resource);
    }

    return row;
  }

  private emptyMessage(text: string, command: CommandDefinition | undefined): string {
    if (this.loadState === "error") {
      return `Could not load the cluster's resources: ${this.loadError}. Run /refresh to try again.`;
    }

    if (this.allResources.length === 0) {
      return this.loadState === "loading" ? "Loading resources…" : "This cluster has no resources to show";
    }

    const what = command?.kinds ? "pods" : "resources";

    if (!text) {
      return `No ${what} match the filters`;
    }

    return `No ${what} match "${text}"`;
  }

  private recentUids(): string[] {
    return this.currentClusterId ? this.recent.get(this.currentClusterId) : [];
  }

  // ---------------------------------------------------------------------------
  // Rendering

  private render() {
    if (!this.isOpen) return;

    const view = this.computeView();

    this.rows = view.rows;

    if (!this.rows.some((row) => row.key === this.selectedKey)) {
      this.selectedKey = this.rows[0]?.key ?? null;
    }

    this.input.placeholder = view.placeholder;
    this.renderChips();

    this.contextBar.hidden = !view.context;
    this.contextBar.textContent = view.context ?? "";
    this.contextBar.classList.toggle("km-danger", this.mode.name === "confirm-delete");

    this.list.replaceChildren();

    if (this.rows.length === 0) {
      const empty = document.createElement("div");

      empty.className = "km-empty";

      if (view.loading) {
        const spinner = document.createElement("div");

        spinner.className = "km-spinner";
        empty.appendChild(spinner);
      }

      empty.appendChild(document.createTextNode(view.empty ?? ""));
      this.list.appendChild(empty);
    }

    let section: string | undefined;

    this.rows.forEach((row, index) => {
      if (row.section && row.section !== section) {
        const heading = document.createElement("div");

        heading.className = "km-section";
        heading.textContent = row.section;
        this.list.appendChild(heading);
      }

      section = row.section;
      this.list.appendChild(this.renderRow(row, index));
    });

    this.statusBar.textContent = this.busy ?? this.actionError ?? view.status ?? "";
    this.statusBar.classList.toggle("km-error", !this.busy && !!this.actionError);

    this.updateSelection();
  }

  private renderRow(row: Row, index: number): HTMLElement {
    const element = document.createElement("div");

    element.className = row.danger ? "km-row km-danger" : "km-row";
    element.id = `k-menu-row-${index}`;
    element.dataset.key = row.key;
    element.setAttribute("role", "option");

    const main = document.createElement("div");
    const title = document.createElement("div");

    main.className = "km-row-main";
    title.className = "km-title";
    appendHighlighted(title, row.title, row.ranges ?? []);
    main.appendChild(title);

    if (row.badge || row.meta) {
      const meta = document.createElement("div");

      meta.className = "km-meta";

      if (row.badge) {
        const badge = document.createElement("span");

        badge.className = "km-badge";
        badge.textContent = row.badge;
        meta.appendChild(badge);
      }

      if (row.meta) meta.appendChild(document.createTextNode(row.meta));
      main.appendChild(meta);
    }

    element.appendChild(main);

    if (row.aside) {
      const aside = document.createElement("div");

      aside.className = "km-aside";
      aside.textContent = row.aside;
      element.appendChild(aside);
    }

    // Following the pointer only when it moves keeps a list that scrolls under
    // a resting pointer from taking the keyboard's selection.
    element.addEventListener("mousemove", () => {
      if (this.selectedKey !== row.key) {
        this.selectedKey = row.key;
        this.updateSelection(false);
      }
    });
    element.addEventListener("click", () => {
      void this.activate(row);
      this.input.focus();
    });

    return element;
  }

  private renderChips() {
    this.chips.replaceChildren(
      ...this.filters.map((filter) => {
        const chip = document.createElement("span");
        const label = document.createElement("b");
        const remove = document.createElement("button");

        chip.className = "km-chip";
        label.textContent = `${filter.type}:`;
        chip.append(label, filter.value);
        remove.type = "button";
        remove.textContent = "×";
        remove.title = `Remove ${filter.type}:${filter.value}`;
        remove.addEventListener("click", () => {
          this.filters = this.filters.filter((other) => other !== filter);
          this.selectedKey = null;
          this.render();
          this.input.focus();
        });
        chip.appendChild(remove);

        return chip;
      }),
    );
  }

  private updateSelection(scroll = true) {
    const index = this.rows.findIndex((row) => row.key === this.selectedKey);

    for (const element of this.list.querySelectorAll<HTMLElement>(".km-row")) {
      const selected = element.dataset.key === this.selectedKey;

      element.classList.toggle("km-selected", selected);
      element.setAttribute("aria-selected", String(selected));

      if (selected && scroll) element.scrollIntoView({ block: "nearest" });
    }

    if (index >= 0) {
      this.input.setAttribute("aria-activedescendant", `k-menu-row-${index}`);
    } else {
      this.input.removeAttribute("aria-activedescendant");
    }

    this.renderFooter(this.rows[index]);
  }

  private renderFooter(row: Row | undefined) {
    const preferences = KMenuPreferencesStore.getInstanceOrCreate<KMenuPreferencesStore>();
    const hints: Array<[string, string]> = [];

    if (this.rows.length > 1) hints.push(["↑↓", "Select"]);
    if (row) hints.push(["↵", row.enterLabel]);
    if (row?.tab) hints.push(["Tab", row.tab.label]);
    if (this.mode.name === "search" && this.filters.length > 0 && !this.input.value) {
      hints.push(["⌫", "Remove filter"]);
    }
    hints.push(["Esc", this.escLabel()]);
    hints.push([displayShortcut(preferences.keyboardShortcut || "Cmd+K"), "Close"]);

    this.footer.replaceChildren(
      ...hints.map(([key, label]) => {
        const hint = document.createElement("span");
        const kbd = document.createElement("kbd");

        kbd.textContent = key;
        hint.append(kbd, label);

        return hint;
      }),
    );
  }

  private escLabel(): string {
    if (this.input.value) return "Clear";
    if (this.mode.name === "confirm-delete") return "Cancel";
    if (this.mode.name === "actions") return "Back";
    return "Close";
  }

  // ---------------------------------------------------------------------------
  // Input

  /**
   * Turns a kind typed as a prefix ("deploy:", "pod:nginx") into a kind filter
   * and the rest of the text, in the resource search and after /logs or /delete.
   */
  private applyKindPrefix() {
    if (this.mode.name !== "search" || !this.inCluster || this.allResources.length === 0) return;

    const value = this.input.value;
    let prefix = "";
    let text = value;
    let command: CommandDefinition | undefined;

    if (value.startsWith("/")) {
      const parsed = this.parseCommand(value.slice(1));

      if (parsed.command?.argument !== "resource") return;

      command = parsed.command;
      prefix = `/${parsed.command.name} `;
      text = parsed.argument;
    }

    const kinds = new Set(this.allResources.map((resource) => resource.kind));
    const typed = parseKindPrefix(text, kinds);

    if (!typed || (command?.kinds && !command.kinds.includes(typed.kind))) return;

    if (!this.filters.some((filter) => filter.type === "kind" && filter.value === typed.kind)) {
      this.filters = [...this.filters, { type: "kind", value: typed.kind }];
    }

    this.input.value = prefix + typed.rest;
  }

  private onInput() {
    this.applyKindPrefix();

    // A new query starts at its best match.
    this.selectedKey = null;
    this.actionError = null;
    this.render();
  }

  private setInput(value: string) {
    this.input.value = value;
    this.input.setSelectionRange(value.length, value.length);
    this.onInput();
  }

  private moveSelection(delta: number) {
    if (this.rows.length === 0) return;

    const index = this.rows.findIndex((row) => row.key === this.selectedKey);
    const next = Math.max(0, Math.min(this.rows.length - 1, (index < 0 ? 0 : index) + delta));

    this.selectedKey = this.rows[next].key;
    this.updateSelection();
  }

  private onKeyDown(event: KeyboardEvent) {
    const row = this.rows.find((candidate) => candidate.key === this.selectedKey);

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        this.moveSelection(event.key === "ArrowDown" ? 1 : -1);
        return;

      case "PageDown":
      case "PageUp":
        event.preventDefault();
        this.moveSelection(event.key === "PageDown" ? 10 : -10);
        return;

      case "n":
      case "p":
        // Ctrl+N / Ctrl+P, as in Emacs and most pickers.
        if (event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          this.moveSelection(event.key === "n" ? 1 : -1);
        }
        return;

      case "Enter":
        event.preventDefault();

        if ((event.metaKey || event.ctrlKey) && row?.resource && this.mode.name === "search") {
          this.showActions(row.resource);
        } else if (row) {
          void this.activate(row);
        }
        return;

      case "Tab":
        event.preventDefault();
        if (!event.shiftKey && row?.tab && !this.busy) row.tab.run();
        return;

      case "ArrowRight":
        if (this.input.selectionStart === this.input.value.length && row?.resource && this.mode.name === "search") {
          event.preventDefault();
          this.showActions(row.resource);
        }
        return;

      case "ArrowLeft":
        if (this.mode.name !== "search" && !this.input.value) {
          event.preventDefault();
          this.back();
        }
        return;

      case "Backspace":
        if (this.input.value) return;

        if (this.mode.name !== "search") {
          event.preventDefault();
          this.back();
        } else if (this.filters.length > 0) {
          event.preventDefault();
          this.filters = this.filters.slice(0, -1);
          this.selectedKey = null;
          this.render();
        }
        return;

      case "Escape":
        event.preventDefault();
        event.stopPropagation();

        if (this.input.value) {
          this.setInput("");
        } else if (this.mode.name !== "search") {
          this.back();
        } else {
          this.close();
        }
        return;
    }
  }

  private async activate(row: Row) {
    if (this.busy) return;

    try {
      await row.run();
    } catch (error) {
      console.error("[K-MENU] Action failed:", error);
      this.busy = null;
      this.actionError = error instanceof Error ? error.message : String(error);
      this.render();
    }
  }

  // ---------------------------------------------------------------------------
  // Filters, modes and actions

  private addFilter(filter: Filter, prefix: string) {
    if (!this.filters.some((other) => other.type === filter.type && other.value === filter.value)) {
      this.filters = [...this.filters, filter];
    }

    this.setInput(prefix);
  }

  private showActions(resource: K8sResource) {
    this.mode = { name: "actions", resource, previousInput: this.input.value };
    this.input.value = "";
    this.selectedKey = null;
    this.actionError = null;
    this.render();
  }

  private confirmDelete(resource: K8sResource) {
    const previousInput = this.mode.name === "search" ? this.input.value : this.mode.previousInput;

    this.mode = { name: "confirm-delete", resource, previousInput };
    this.input.value = "";
    // Enter right away cancels; deleting takes ↓ first.
    this.selectedKey = "confirm:cancel";
    this.actionError = null;
    this.render();
  }

  /** From the action menu or the delete confirmation back to the list it came from. */
  private back() {
    if (this.mode.name === "search") return;

    const { previousInput, resource } = this.mode;

    this.mode = { name: "search" };
    this.input.value = previousInput;
    this.selectedKey = resourceKey(resource);
    this.actionError = null;
    this.render();
  }

  private requireFrame(): { frame: Window; clusterId: string } {
    if (!this.activeIframeSource || !this.currentClusterId) {
      throw new Error("Open a cluster first");
    }

    return { frame: this.activeIframeSource, clusterId: this.currentClusterId };
  }

  private async whileBusy(message: string, action: () => Promise<unknown>) {
    this.busy = message;
    this.actionError = null;
    this.render();

    try {
      await action();
    } finally {
      this.busy = null;
    }
  }

  private async openResource(resource: K8sResource) {
    const { frame, clusterId } = this.requireFrame();

    await this.whileBusy("Opening…", () =>
      requestFromFrame(
        frame,
        frameRequestTypes.navigate,
        { clusterId, resource },
        5000,
        "The cluster did not open the resource",
      ),
    );
    this.recent.add(clusterId, resource.uid);
    this.close();
  }

  private async showLogs(resource: K8sResource) {
    const { frame, clusterId } = this.requireFrame();

    await this.whileBusy("Opening logs…", () =>
      requestFromFrame(frame, frameRequestTypes.logs, { resource }, 10000, "The cluster did not open the logs"),
    );
    this.recent.add(clusterId, resource.uid);
    this.close();
  }

  private async deleteResource(resource: K8sResource) {
    const { frame, clusterId } = this.requireFrame();

    await this.whileBusy(`Deleting ${describeResource(resource)}…`, () =>
      requestFromFrame(frame, frameRequestTypes.delete, { resource }, 15000, "The cluster did not answer in time"),
    );

    const remaining = this.allResources.filter((other) => other.uid !== resource.uid);

    this.allResources = remaining;
    this.resourceCache.set(clusterId, remaining);
    notify("ok", `Deleted ${describeResource(resource)}`);
    this.close();
  }

  private async copy(text: string, what: string) {
    await copyText(text);
    notify("shortInfo", `${what} copied`);
    this.close();
  }

  private kubectlCommand(resource: K8sResource): string {
    const namespace = resource.namespace ? ` -n ${resource.namespace}` : "";

    return `kubectl get ${resource.kind.toLowerCase()} ${resource.name}${namespace} -o yaml`;
  }

  private runCommand(command: CommandDefinition) {
    if (command.name === "refresh") {
      this.setInput("");
      void this.loadResources(this.allResources.length > 0);
    }
  }

  public destroy() {
    this.lifetime.abort();
    this.container.remove();
    this.style.remove();
  }
}
