// Agent map views: one render pass builds a Scene from the block's state,
// then the toolbar, the facet strip, the chosen view (map, board or
// timeline) are drawn from that Scene.

import type {
  BlockContext,
  GraphEdge,
  GraphNode,
  Node as MeshNode,
  TimelineLane,
  Tone,
  Ui,
  UiBadge,
  UiNode,
} from "@mako/plugin";

import {
  FACETS,
  PHASES,
  VIEWS,
  WINDOWS,
  agentIcon,
  agentLabel,
  approvalTool,
  buildMachines,
  byUrgency,
  countFacets,
  graphStatus,
  groupByProject,
  matchesFacet,
  osIcon,
  phaseOf,
  phaseOfStatus,
  projectDisplayNames,
  safeKeyPart,
  sanitizeInline,
  sanitizeText,
  sessionLabel,
  sessionTone,
  spansInWindow,
  stableHash,
  statusSince,
  statusToken,
  statusTone,
  totalsOf,
  utilization,
} from "./model";
import type {
  Facet,
  MachineGroup,
  MergedSession,
  Phase,
  Place,
  ProjectGroup,
  RecordedMessage,
  Transition,
  ViewMode,
} from "./model";

export type Modal =
  | { kind: "message"; sessionId: string }
  | { kind: "subagent"; parentSessionId: string; agent: string; root: string };

export interface MapState {
  sessions: MergedSession[];
  nodes: MeshNode[];
  /** The space of each session, by its ID; empty when that isn't known. */
  places: Record<string, Place>;
  messages: RecordedMessage[];
  history: Transition[];
  now: number;
  view: ViewMode;
  facet: Facet;
  windowHours: number;
  /** The space whose map this is; empty for the one map of every space. */
  space: string;
  /** The whiteboard's address, once its helper runs. */
  url: string;
  hydrated: boolean;
  modal: Modal | null;
  modalText: string;
}

// @ts-ignore: plain JavaScript, the same in every plugin
import { setup } from "../setup.js";

export const SESSION_MENU = "session-menu";
export const MAP_SESSION_MENU = "map-session-menu";
export const PROJECT_MENU = "project-menu";

const MAX_GRAPH_NODES = 120;
/** Sessions the map takes, the rest of the graph's cards left to their projects and machines. */
const MAX_MAP_SESSIONS = 80;
const MAX_GRAPH_EDGES = 400;
const MAX_BOARD_CARDS = 24;
const MAX_TIMELINE_LANES = 40;
const MAX_TIMELINE_SPANS = 480;
const UTILIZATION_SLICES = 24;

interface Scene {
  state: MapState;
  ui: Ui;
  ctx: BlockContext;
  now: number;
  all: MergedSession[];
  /** What the facet leaves, most urgent first. */
  visible: MergedSession[];
  byId: Map<string, MergedSession>;
  children: Map<string, MergedSession[]>;
  machines: MachineGroup[];
  projectNames: Map<string, string>;
  since: (s: MergedSession) => number;
}

export function sessionNodeId(sessionId: string): string {
  return `sess:${sessionId}`;
}

export function sessionIdOfNode(arg: unknown): string {
  const raw = String(arg ?? "").trim();
  return raw.startsWith("sess:") ? raw.slice(5) : "";
}

function key(prefix: string, id: string): string {
  return `${prefix}-${safeKeyPart(id, "x")}`;
}

function buildScene(state: MapState, ui: Ui, ctx: BlockContext): Scene {
  const all = Array.isArray(state.sessions) ? state.sessions : [];
  const history = Array.isArray(state.history) ? state.history : [];
  const now = Number(state.now) || 0;
  const since = (s: MergedSession): number => statusSince(history, s);
  const machines = buildMachines(Array.isArray(state.nodes) ? state.nodes : [], all, ctx.t("machine.local"));
  const byId = new Map<string, MergedSession>(all.map((s) => [s.id, s]));
  const children = new Map<string, MergedSession[]>();
  for (const s of all) {
    const parent = s.parentSessionId || "";
    if (!parent || parent === s.id || !byId.has(parent)) continue;
    const list = children.get(parent);
    if (list) list.push(s);
    else children.set(parent, [s]);
  }
  const visible = all
    .filter((s) => matchesFacet(s, state.facet))
    .sort(byUrgency(since));
  return {
    state,
    ui,
    ctx,
    now,
    all,
    visible,
    byId,
    children,
    machines,
    projectNames: projectDisplayNames(all.map((s) => s.project || "")),
    since,
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

function duration(sc: Scene, ms: number): string {
  const t = (k: string, params?: Record<string, string | number>): string => sc.ctx.t(k, params);
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return t("dur.s", { n: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return t("dur.m", { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return min % 60 ? t("dur.hm", { h: hr, m: min % 60 }) : t("dur.h", { h: hr });
  return hr % 24 ? t("dur.dh", { d: Math.floor(hr / 24), h: hr % 24 }) : t("dur.d", { d: Math.floor(hr / 24) });
}

/** How long ago at was, as a bare duration: "7m". */
function elapsed(sc: Scene, at: number): string {
  if (!(at > 0) || !(sc.now > 0)) return "";
  return sc.now - at < 5000 ? sc.ctx.t("dur.now") : duration(sc, sc.now - at);
}

function statusWord(sc: Scene, status: string): string {
  return sanitizeText(sc.ctx.t(`status.${status}`), 32) || status;
}

/** "waiting · 7m": the status and how long the session has been in it. */
function statusLine(sc: Scene, s: MergedSession): string {
  const status = statusToken(s);
  const word = statusWord(sc, status);
  if (status === "ended") return word;
  const held = elapsed(sc, sc.since(s));
  return held ? `${word} · ${held}` : word;
}

function projectName(sc: Scene, s: MergedSession): string {
  return sc.projectNames.get(s.project || "") || sanitizeText(s.project, 64) || sanitizeText(sc.ctx.t("noFolder"), 64) || "(No folder)";
}

/** What an agent waits for, in a few words. */
function attentionReason(sc: Scene, s: MergedSession): string {
  const tool = approvalTool(s);
  if (tool) return sc.ctx.t("attention.approval", { tool });
  return statusToken(s) === "error" ? sc.ctx.t("attention.error") : sc.ctx.t("attention.input");
}

function sessionBadges(sc: Scene, s: MergedSession): UiBadge[] {
  const badges: UiBadge[] = [];
  const tool = approvalTool(s);
  if (tool) badges.push({ text: tool, icon: "shield-alert", tone: "warning", variant: "soft" });
  const branch = sanitizeText(s.branch, 26);
  if (branch) badges.push({ text: branch, icon: "git-branch", tone: "muted", variant: "soft" });
  const profile = sanitizeText(s.profile, 24);
  if (profile) badges.push({ text: profile, tone: "accent", variant: "soft" });
  if (s.yolo) badges.push({ text: sc.ctx.t("badge.yolo"), icon: "zap", tone: "danger", variant: "outline" });
  return badges;
}

// ---------------------------------------------------------------------------
// Chrome: toolbar and facets
// ---------------------------------------------------------------------------

/** One choice of a few, as Mako's own Needs you screen draws it: the picked one solid, the rest plain. */
function choices(ui: Ui, prefix: string, options: readonly { id: string; label: string }[], picked: string, handler: string): UiNode {
  return ui.toolbar(
    options.map(({ id, label }) =>
      ui.button(label, { key: `${prefix}-${id}`, variant: id === picked ? "primary" : "ghost", onTap: [handler, label] }),
    ),
    { key: prefix, gap: 6 },
  );
}

/** "Working (2)": a count shows only when there is something to count. */
function counted(label: string, n: number): string {
  return n > 0 ? `${label} (${n})` : label;
}

/** The one row over every view: which view, then the filter. */
function renderHeader(sc: Scene): UiNode {
  const { state, ui, ctx } = sc;
  const counts = countFacets(sc.all);
  const row: UiNode[] = [
    choices(ui, "view", VIEWS.map((v) => ({ id: v, label: ctx.t(`view.${v}`) })), state.view, "setView"),
    ui.spacer(),
    ui.menu(
      counted(ctx.t(`facet.${state.facet}`), counts[state.facet]),
      FACETS.map((f) => ui.menuItem(counted(ctx.t(`facet.${f}`), counts[f]), { key: `facet-${f}`, checked: f === state.facet, onTap: ["setFacetKey", f] })),
      { key: "facet-menu", variant: "ghost" },
    ),
  ];
  // A leading toolbar is drawn as a raised strip with a line under it.
  return ui.toolbar(row, { key: "header", gap: 8 });
}

function renderEmpty(sc: Scene): UiNode {
  const { state, ui, ctx } = sc;
  const filtered = sc.all.length > 0;
  const caughtUp = filtered && state.facet === "attention";
  return ui.empty(
    ctx.t(caughtUp ? "empty.attentionDesc" : filtered ? "empty.filteredDesc" : "empty.noneTitle"),
    filtered && !caughtUp ? [ui.button(ctx.t("empty.clear"), { key: "btn-clear-filter", variant: "ghost", onTap: ["clearFilters"] })] : [],
    { key: "empty-main", icon: filtered ? "circle-check" : "bot", tone: filtered ? "success" : "muted", grow: 1 },
  );
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

export function projectNodeId(machine: MachineGroup, project: ProjectGroup): string {
  return `proj:${stableHash(`${machine.id}\n${project.path}`)}`;
}

interface MapModel {
  nodes: GraphNode[];
  /** The space each project's card stands for. */
  places: Map<string, Place>;
  edges: GraphEdge[];
  machines: Map<string, MachineGroup>;
  projects: Map<string, { project: ProjectGroup; machine: MachineGroup }>;
  sessions: Set<string>;
}

/** A project's sessions by the space they are in. */
function bySpace(state: MapState, whole: ProjectGroup): { grp: ProjectGroup; place?: Place }[] {
  const parts = new Map<string, MergedSession[]>();
  for (const s of whole.sessions) {
    const id = state.places?.[s.id]?.id ?? "";
    parts.set(id, [...(parts.get(id) ?? []), s]);
  }
  return [...parts.values()].map((sessions) => ({
    grp: { ...groupByProject(sessions, whole.name)[0], name: whole.name },
    place: state.places?.[sessions[0].id],
  }));
}

function buildMapModel(sc: Scene): MapModel {
  const { state, ctx } = sc;
  const model: MapModel = { nodes: [], places: new Map(), edges: [], machines: new Map(), projects: new Map(), sessions: new Set() };
  // The graph takes a bounded number of cards: past it the most urgent
  // sessions are the ones mapped (sc.visible is in that order).
  const mapped = sc.visible.slice(0, MAX_MAP_SESSIONS);
  const machines = buildMachines(Array.isArray(state.nodes) ? state.nodes : [], mapped, ctx.t("machine.local"));
  // One machine needs no card to say so: its projects are the top of the map.
  const showMachines = machines.length > 1;
  const pending: { session: MergedSession; projectId: string }[] = [];
  const push = (gn: GraphNode): boolean => {
    if (model.nodes.length >= MAX_GRAPH_NODES) return false;
    model.nodes.push(gn);
    return true;
  };
  const link = (edge: GraphEdge): void => {
    if (model.edges.length < MAX_GRAPH_EDGES) model.edges.push(edge);
  };

  for (const m of machines) {
    const machineId = `mach:${m.keyId}`;
    const down = m.link === "down";
    const platform = m.os ? (m.arch ? `${m.os}/${m.arch}` : m.os) : "";
    const badges: UiBadge[] = [];
    if (m.link && m.link !== "up") badges.push({ text: sanitizeText(m.link, 16), tone: down ? "danger" : "warning", variant: "soft" });
    if (
      showMachines &&
      !push({
        id: machineId,
        label: m.name,
        shape: "card",
        icon: osIcon(m.os),
        status: down ? "error" : "idle",
        tone: down ? "danger" : "muted",
        subtitle: sanitizeText([platform, ctx.t(m.self ? "machine.self" : "machine.peer")].filter(Boolean).join(" · "), 120),
        badges,
        weight: 2.6,
      })
    ) {
      break;
    }
    if (showMachines) model.machines.set(machineId, m);

    // Cards keep their order as agents change status, so the layout holds
    // still: projects by name, a project's sessions oldest first.
    const projects = groupByProject(m.sessions, ctx.t("noFolder"))
      .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
      .flatMap((whole) => bySpace(state, whole));
    for (const { grp, place } of projects) {
      // On the map of every space, a project with agents in two has a card in each.
      const projectId = projectNodeId(m, grp) + (place?.away && !state.space ? `-${safeKeyPart(place.id, "x")}` : "");
      if (place) model.places.set(projectId, place);
      const hull = sanitizeText(machines.length > 1 ? `${m.name} · ${grp.name}` : grp.name, 64);
      const summary = [
        ctx.t("project.agents", { n: grp.sessions.length }),
        ...(grp.working > 0 ? [ctx.t("project.working", { n: grp.working })] : []),
        ...(grp.attention > 0 ? [ctx.t("project.attention", { n: grp.attention })] : []),
      ].join(" · ");
      if (
        !push({
          id: projectId,
          label: grp.name,
          group: hull,
          shape: "card",
          icon: "folder",
          status: grp.attention > 0 ? "waiting" : grp.working > 0 ? "working" : grp.running > 0 ? "idle" : "stopped",
          tone: grp.attention > 0 ? "warning" : "muted",
          subtitle: sanitizeText(summary, 120),
          weight: 2.0,
          contextMenu: PROJECT_MENU,
          contextArg: projectId,
        })
      ) {
        break;
      }
      model.projects.set(projectId, { project: grp, machine: m });
      if (showMachines) link({ from: machineId, to: projectId, kind: "machine", tone: down ? "danger" : "muted" });

      const sessions = [...grp.sessions].sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0) || a.id.localeCompare(b.id));
      for (const s of sessions) {
        if (
          !push({
            id: sessionNodeId(s.id),
            label: sessionLabel(s),
            group: hull,
            shape: "card",
            icon: agentIcon(s.agent),
            status: graphStatus(s),
            tone: sessionTone(s),
            subtitle: sanitizeText(`${sanitizeText(s.agent, 24) || "agent"} · ${statusLine(sc, s)}`, 120),
            badges: sessionBadges(sc, s).slice(0, 4),
            weight: 1.2,
            contextMenu: MAP_SESSION_MENU,
            contextArg: sessionNodeId(s.id),
          })
        ) {
          break;
        }
        model.sessions.add(s.id);
        pending.push({ session: s, projectId });
      }
    }
  }

  // A subagent hangs from its parent, and from its project too when the
  // parent is elsewhere: off the map, or in another project, where its own
  // project's card would otherwise lead to nothing.
  const projectOf = new Map(pending.map((p) => [p.session.id, p.projectId]));
  for (const { session: s, projectId } of pending) {
    const parent = s.parentSessionId && s.parentSessionId !== s.id && model.sessions.has(s.parentSessionId) ? s.parentSessionId : "";
    const live = phaseOf(s) !== "saved";
    if (parent) {
      link({ from: sessionNodeId(parent), to: sessionNodeId(s.id), kind: "parent", tone: live ? "muted" : "faint", active: phaseOf(s) === "working", dashed: !live });
    }
    if (projectOf.get(parent) !== projectId) {
      link({ from: projectId, to: sessionNodeId(s.id), kind: "project", tone: live ? sessionTone(s) : "faint", dashed: !live });
    }
  }

  // Messages agents sent each other while the map was open, one edge a pair.
  const traffic = new Map<string, { from: string; to: string; count: number }>();
  for (const msg of state.messages || []) {
    if (!msg.from || !msg.to || msg.from === msg.to || !model.sessions.has(msg.from) || !model.sessions.has(msg.to)) continue;
    const id = `${msg.from}\n${msg.to}`;
    const prev = traffic.get(id);
    if (prev) prev.count += 1;
    else traffic.set(id, { from: msg.from, to: msg.to, count: 1 });
  }
  for (const t of traffic.values()) {
    link({
      from: sessionNodeId(t.from),
      to: sessionNodeId(t.to),
      label: t.count > 1 ? ctx.t("map.messages", { n: t.count }) : ctx.t("map.message"),
      kind: "agentMessage",
      active: true,
      tone: "muted",
      dashed: true,
    });
  }
  return model;
}

/** The IDs of the cards these sessions have, whatever the filter hides. */
export function cardIds(sessions: readonly MergedSession[], nodes: readonly MeshNode[], ctx: BlockContext): string[] {
  const machines = buildMachines(nodes, sessions, ctx.t("machine.local"));
  return [...sessions.map((s) => sessionNodeId(s.id)), ...machines.flatMap((m) => groupByProject(m.sessions, ctx.t("noFolder")).map((grp) => projectNodeId(m, grp)))];
}

/** What the whiteboard draws: the page adds the ink, the notes and where each card sits. */
export function boardCards(state: MapState, ctx: BlockContext): string {
  const { nodes, edges, places } = buildMapModel(buildScene(state, null as unknown as Ui, ctx));
  return JSON.stringify({
    nodes: nodes.map((n) => {
      const place = places.get(n.id);
      return place
        ? { id: n.id, label: place.name, detail: `#${n.label}`, status: n.status, space: place.color }
        : { id: n.id, label: n.label, detail: n.subtitle, status: n.status };
    }),
    edges: edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind, label: e.label })),
  });
}

function renderMap(sc: Scene): UiNode {
  const { state, ui, ctx } = sc;
  // Fills the panel: 1200 is the most Mako allows.
  if (state.url) return { kind: "browser", url: state.url, height: 1200, grow: 1, variant: "minimal" } as unknown as UiNode;
  return setup(ui, "Agent map", "layout-grid");
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------


function phasesOfFacet(facet: Facet): Phase[] {
  if (facet === "all") return [...PHASES];
  if (facet === "active") return ["attention", "working", "idle"];
  return [facet];
}

/** What a card is marked with: only what wants the user, as Needs you marks it. */
function attentionBadge(sc: Scene, s: MergedSession): UiBadge {
  const kind = approvalTool(s) ? "approval" : statusToken(s) === "error" ? "error" : "waiting";
  return { text: sc.ctx.t(`kind.${kind}`), tone: sessionTone(s), variant: "soft" };
}

function boardCard(sc: Scene, s: MergedSession, worked: number): UiNode {
  const { ui, ctx } = sc;
  const nodeId = sessionNodeId(s.id);
  const attention = phaseOf(s) === "attention";
  const kids = sc.children.get(s.id)?.length || 0;
  const branch = sanitizeText(s.branch, 24);
  const fact = (icon: string, text: string, tooltip: string): UiNode =>
    ui.row([ui.icon(icon, { size: "small", tone: "faint", tooltip }), ui.text(text, { size: "small", tone: "muted" })], { gap: 5 });
  const open = { key: key("board-open", s.id), onTap: ["openSession", s.id] as [string, string] };
  return ui.card(
    [
      ui.row(
        [
          fact("clock", (phaseOf(s) !== "saved" && elapsed(sc, sc.since(s))) || statusLine(sc, s), ctx.t("board.status")),
          ui.spacer(),
          ui.button("", { ...open, icon: "arrow-right", variant: "ghost", tooltip: ctx.t("action.open") }),
        ],
        { gap: 8 },
      ),
      ui.text(sessionLabel(s), { weight: "semibold" }),
      // In a row, a long name is cut short rather than wrapped.
      ui.row([
        ui.text(projectName(sc, s), {
          size: "small",
          tone: "muted",
          badges: [{ text: sanitizeText(agentLabel(s), 18), variant: "soft" }, ...(s.yolo ? [{ text: ctx.t("badge.yolo"), tone: "danger" as const, variant: "soft" as const }] : [])],
        }),
      ]),
      ui.divider(),
      ui.row(
        [
          ...(worked > 0 ? [fact("zap", duration(sc, worked), ctx.t("timeline.workTime"))] : []),
          ...(branch ? [fact("git-branch", branch, ctx.t("detail.branch"))] : []),
          ...(kids > 0 ? [fact("git-fork", String(kids), ctx.t(kids === 1 ? "badge.subagent" : "badge.subagents", { n: kids }))] : []),
        ],
        { gap: 12 },
      ),
      ...(attention
        ? [ui.row([ui.text(attentionReason(sc, s), { badges: [attentionBadge(sc, s)] })]), ui.row([ui.button(ctx.t("action.open"), { ...open, key: key("board-answer", s.id), variant: "primary" })])]
        : []),
    ],
    {
      key: key("board", s.id),
      gap: 9,
      ...(attention ? { tone: sessionTone(s) } : {}),
      onTap: ["openSession", s.id],
      contextMenu: SESSION_MENU,
      contextArg: nodeId,
    },
  );
}

/** The mark a lane is told by, in the colours Mako's own status dots have. */
const LANE_TONE: Record<Phase, Tone> = { attention: "warning", working: "accent", idle: "muted", saved: "faint" };

function renderBoard(sc: Scene): UiNode {
  const { state, ui, ctx } = sc;
  const phases = phasesOfFacet(state.facet);
  const worked = new Map<string, number>();
  for (const sp of shownSpans(sc).spans) {
    if (phaseOfStatus(sp.status) === "working") worked.set(sp.session, (worked.get(sp.session) || 0) + sp.end - sp.start);
  }
  const columns = phases.map((phase) => {
    const list = sc.visible.filter((s) => phaseOf(s) === phase);
    const cards = list.slice(0, MAX_BOARD_CARDS).map((s) => boardCard(sc, s, worked.get(s.id) || 0));
    if (list.length > cards.length) {
      cards.push(ui.text(ctx.t("list.more", { n: list.length - cards.length }), { size: "small", tone: "muted" }));
    }
    if (cards.length === 0) {
      cards.push(ui.text(ctx.t(`board.empty.${phase}`), { size: "small", tone: "muted" }));
    }
    return ui.card(
      [
        ui.row(
          [
            ui.icon("circle-dot", { size: "small", tone: LANE_TONE[phase] }),
            ui.text(ctx.t(`facet.${phase}`), { weight: "semibold", badges: [{ text: String(list.length), variant: "soft" }] }),
          ],
          { gap: 8 },
        ),
        // A lone lane has the pane's width to itself: lay its cards three across.
        phases.length === 1 ? ui.grid(3, cards, { gap: 8 }) : ui.column(cards, { gap: 8 }),
      ],
      { key: `board-col-${phase}`, gap: 10, variant: "outline" },
    );
  });
  const board = phases.length === 1 ? columns[0] : ui.grid(phases.length, columns, { key: "board-grid", gap: 10 });
  return ui.scroll([board], { key: "board-scroll", grow: 1 });
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/** The spans of the sessions shown, in the chosen window. */
function shownSpans(sc: Scene): { spans: ReturnType<typeof spansInWindow>; from: number; to: number } {
  const to = sc.now;
  const from = to - sc.state.windowHours * 60 * 60 * 1000;
  const shown = new Set(sc.visible.map((s) => s.id));
  return { spans: spansInWindow(sc.state.history || [], from, to).filter((sp) => shown.has(sp.session)), from, to };
}

/** The graph: how many agents worked, waited on the user, and were idle, over the window. */
function activityChart(sc: Scene): UiNode {
  const { state, ui, ctx } = sc;
  const { spans, from, to } = shownSpans(sc);
  const usage = utilization(spans, from, to, UTILIZATION_SLICES);
  return ui.card(
    [
      ui.row(
        [
          ui.column([ui.text(ctx.t("timeline.workTime"), { size: "small", tone: "muted" }), ui.markdown(`### ${duration(sc, totalsOf(spans).working)}`)], { gap: 2, grow: 1 }),
          choices(ui, "window", WINDOWS.map((h) => ({ id: String(h), label: ctx.t("timeline.window", { h }) })), String(state.windowHours), "setWindow"),
        ],
        { gap: 8 },
      ),
      ui.chart(
        "area",
        [
          // Idle first: the others are drawn over it. No line for what never happened.
          ...(usage.idle.some((n) => n > 0) ? [{ name: ctx.t("facet.idle"), tone: "faint" as const, values: usage.idle }] : []),
          { name: ctx.t("facet.working"), tone: "accent", values: usage.working },
          ...(usage.waiting.some((n) => n > 0) ? [{ name: ctx.t("facet.attention"), tone: "warning" as const, values: usage.waiting }] : []),
        ],
        {
          key: "activity-chart",
          maxHeight: 150,
          // A tick each quarter of the window: how far back that slice began.
          labels: usage.working.map((_, i) =>
            i % (UTILIZATION_SLICES / 4) === 0 ? ctx.t("timeline.back", { d: duration(sc, ((UTILIZATION_SLICES - i) / UTILIZATION_SLICES) * (to - from)) }) : "",
          ),
        },
      ),
    ],
    { key: "activity", gap: 8 },
  );
}

function renderTimeline(sc: Scene): UiNode {
  const { ui, ctx } = sc;
  const { spans, to } = shownSpans(sc);
  const totals = totalsOf(spans);

  const waiting = sc.visible.filter((s) => phaseOf(s) === "attention");
  const longest = waiting.reduce((best, s) => Math.max(best, sc.since(s) > 0 ? to - sc.since(s) : 0), 0);

  const bySession = new Map<string, typeof spans>();
  for (const sp of spans) {
    const list = bySession.get(sp.session);
    if (list) list.push(sp);
    else bySession.set(sp.session, [sp]);
  }
  const lanes: TimelineLane[] = [];
  let budget = MAX_TIMELINE_SPANS;
  for (const s of sc.visible) {
    const list = bySession.get(s.id);
    if (!list || lanes.length >= MAX_TIMELINE_LANES || budget <= 0) continue;
    // The latest spans are the ones worth keeping when there are too many.
    const kept = list.slice(-Math.min(list.length, budget));
    budget -= kept.length;
    lanes.push({
      id: sessionNodeId(s.id),
      label: sessionLabel(s),
      spans: kept.map((sp, i) => ({
        id: `${sessionNodeId(s.id)}|${i}`,
        startMs: sp.start,
        endMs: sp.end,
        label: statusWord(sc, sp.status),
        subtitle: duration(sc, sp.end - sp.start),
        // The graph's colours: green at work, amber waiting on the user.
        tone: phaseOfStatus(sp.status) === "working" ? "accent" : statusTone(sp.status),
        kind: sp.status,
      })),
    });
  }

  const figure = (id: string, value: string, label: string): UiNode =>
    ui.column([ui.text(value, { size: "large", weight: "semibold" }), ui.text(label, { size: "small", tone: "muted" })], { key: `stat-${id}`, gap: 2, grow: 1 });
  const stats = ui.row(
    [
      figure("blocked", duration(sc, totals.waiting), ctx.t("timeline.blockedTime")),
      figure("longest", waiting.length > 0 ? duration(sc, longest) : "—", ctx.t("timeline.longestWait")),
      figure("tracked", String(lanes.length), ctx.t("timeline.tracked")),
      ...(waiting.length > 0
        ? [ui.button(ctx.t("timeline.showWaiting", { n: waiting.length }), { key: "btn-show-waiting", variant: "outline", onTap: ["setFacetKey", "attention"] })]
        : []),
    ],
    { key: "timeline-stats", gap: 10 },
  );
  if (lanes.length === 0) {
    return ui.column(
      [activityChart(sc), ui.card([stats], { variant: "ghost" }), ui.empty(ctx.t("timeline.emptyTitle"), { key: "timeline-empty", icon: "history", tone: "muted", description: ctx.t("timeline.emptyDesc") })],
      { key: "timeline-view", grow: 1, gap: 10 },
    );
  }
  return ui.column(
    [
      activityChart(sc),
      ui.card([stats], { variant: "ghost" }),
      ui.timeline(lanes, { key: "activity-timeline", grow: 1, fill: true, onChange: ["openSpan"] }),
    ],
    { key: "timeline-view", grow: 1, gap: 10 },
  );
}

// ---------------------------------------------------------------------------
// Menus and dialogs
// ---------------------------------------------------------------------------

function renderMenus(sc: Scene, model: MapModel | null): UiNode[] {
  const { ui, ctx } = sc;
  const menus: UiNode[] = [
    ui.contextMenu(SESSION_MENU, [
      ui.menuItem(ctx.t("action.open"), { key: "ctx-open", icon: "external-link", onTap: ["ctxOpenSession"] }),
      ui.menuItem(ctx.t("action.message"), { key: "ctx-send", icon: "message-square", onTap: ["ctxMessage"] }),
      ui.menuItem(ctx.t("action.subagent"), { key: "ctx-subagent", icon: "git-fork", onTap: ["ctxSubagent"] }),
      ui.divider(),
      ui.menuItem(ctx.t("action.copyId"), { key: "ctx-copy", icon: "copy", onTap: ["ctxCopyId"] }),
    ]),
  ];
  if (model && model.sessions.size > 0) {
    // On the map the window adds its own Open, Send, Subagent and Kill to a
    // session's menu; these are the plugin's own, which it lacks.
    menus.push(
      ui.contextMenu(MAP_SESSION_MENU, [
        ui.menuItem(ctx.t("action.quickMessage"), { key: "map-ctx-send", icon: "message-square", onTap: ["ctxMessage"] }),
        ui.menuItem(ctx.t("action.copyId"), { key: "map-ctx-copy", icon: "copy", onTap: ["ctxCopyId"] }),
      ]),
    );
  }
  if (model && model.projects.size > 0) {
    menus.push(
      ui.contextMenu(PROJECT_MENU, [
        ui.menuItem(ctx.t("action.copyPath"), { key: "proj-ctx-copy", icon: "copy", onTap: ["ctxCopyProjectPath"] }),
      ]),
    );
  }
  return menus;
}

function renderDialog(sc: Scene): UiNode | null {
  const { state, ui, ctx } = sc;
  const modal = state.modal;
  if (!modal) return null;
  const cancel = ui.button(ctx.t("dialog.cancel"), { key: "dlg-cancel", variant: "outline", onTap: ["closeModal"] });
  const target = sc.byId.get(modal.kind === "message" ? modal.sessionId : modal.parentSessionId);
  const name = target ? sessionLabel(target) : "";
  const isMessage = modal.kind === "message";
  return ui.dialog(
    ctx.t(isMessage ? "dialog.messageTitle" : "dialog.subagentTitle"),
    [
      ui.textarea(sanitizeInline(state.modalText), {
        key: "dlg-input",
        placeholder: ctx.t(isMessage ? "dialog.messagePlaceholder" : "dialog.subagentPlaceholder"),
        autoFocus: true,
        onChange: ["setModalText"],
        onSubmit: ["submitModal"],
      }),
      ui.row(
        [
          ui.spacer(),
          cancel,
          ui.button(ctx.t(isMessage ? "dialog.send" : "dialog.start"), {
            key: "dlg-submit",
            variant: "primary",
            icon: isMessage ? "send-horizontal" : "git-fork",
            onTap: ["submitModal"],
          }),
        ],
        { gap: 8 },
      ),
    ],
    {
      key: "action-dialog",
      description: isMessage
        ? ctx.t("dialog.messageDesc", { name })
        : ctx.t("dialog.subagentDesc", { name, agent: sanitizeText(modal.kind === "subagent" ? modal.agent : "", 24) }),
      onChange: ["closeModal"],
    },
  );
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export function render(state: MapState, ui: Ui, ctx: BlockContext): UiNode {
  const sc = buildScene(state, ui, ctx);
  const model = state.view === "map" ? buildMapModel(sc) : null;

  let main: UiNode;
  if (state.view === "map") main = renderMap(sc);
  else if (sc.visible.length === 0) main = renderEmpty(sc);
  else if (state.view === "board") main = renderBoard(sc);
  else main = renderTimeline(sc);

  const root: UiNode[] = [renderHeader(sc), main, ...renderMenus(sc, model)];
  const dialog = renderDialog(sc);
  if (dialog) root.push(dialog);
  return ui.column(root, { fill: true, gap: 8 });
}
