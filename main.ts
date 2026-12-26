// Agent map — who is working, who is waiting on you, and how your agents
// relate, across every machine and project Mako knows.
//
// A sidebar view (`slots = ["sidebar"]`) with three ways to look at the same
// sessions: a status board, a whiteboard (helper/page.html) and an activity
// timeline (`ui.timeline` + `ui.chart`).
//
// Status changes are recorded plugin-wide (`[[contributes.events]]`,
// `mako.events.on`) so the timeline has history from before the view opened.

// @ts-ignore: plain JavaScript, the same in every plugin
import { chooseModel } from "./models.js";
import type { BlockContext, GestureContext, Mako, Node as MeshNode, Plugin, PluginEvent, Project, Session } from "@mako/plugin";

// @ts-ignore: plain JavaScript, the same in every plugin
import { setUp } from "./setup.js";
import { I18N } from "./lib/i18n";
import {
  DEFAULT_PREFS,
  FACETS,
  VIEWS,
  WINDOWS,
  appendTransition,
  buildMachines,
  byUrgency,
  errorCode,
  errorMessage,
  groupByProject,
  placesOf,
  mapOf,
  mergeSessions,
  parseHistory,
  parsePrefs,
  phaseOf,
  reconcileHistory,
  sanitizeInline,
  sanitizeText,
  serializeHistory,
  statusSince,
  statusToken,
} from "./lib/model";
import type { Facet, MergedSession, Prefs, ProjectGroup, RecordedMessage, SpaceList, Transition } from "./lib/model";
import { boardCards, cardIds, projectNodeId, render, sessionIdOfNode } from "./lib/views";
import type { MapState } from "./lib/views";

const PREFS_KEY = "prefs-v1";
const HISTORY_KEY = "status-history-v1";
const MAX_MESSAGES = 24;

interface Snapshot {
  sessions: MergedSession[];
  nodes: MeshNode[];
}

async function fetchSnapshot(mako: Mako): Promise<Snapshot> {
  const local = await mako.sessions.listSessions();
  let nodes: MeshNode[] = [];
  let meshSessions: Session[] = [];
  // The mesh is a bonus: a node that cannot reach it still maps its own sessions.
  try {
    nodes = (await mako.mesh.listNodes())?.nodes ?? [];
  } catch {
    nodes = [];
  }
  try {
    meshSessions = (await mako.mesh.listSessions())?.sessions ?? [];
  } catch {
    meshSessions = [];
  }
  return { sessions: mergeSessions(local?.sessions ?? [], meshSessions), nodes };
}

/** Plugin-wide JSON kept in storage, read once per runtime. */
function stored<T>(mako: Mako, key: string, parse: (raw: unknown) => T, serialize: (value: T) => string) {
  let cache: T | null = null;
  return {
    async get(): Promise<T> {
      if (cache === null) {
        try {
          const item = await mako.storage.getItem({ key });
          cache = parse(item?.found ? item.value : "");
        } catch {
          cache = parse("");
        }
      }
      return cache;
    },
    async save(): Promise<void> {
      if (cache === null) return;
      try {
        await mako.storage.setItem({ key, value: serialize(cache) });
      } catch {
        // Storage is full or gone: what is in memory still serves this runtime.
      }
    },
  };
}

/** The project and folder an agent started beside a session should run in. */
function resolveProjectRoot(projects: readonly Project[], target: string): { project: string; root: string } {
  const norm = (v: string): string => String(v || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const want = norm(target);
  let best: { project: string; root: string; len: number } | null = null;
  let first: { project: string; root: string } | null = null;
  for (const p of projects) {
    for (const r of Array.isArray(p?.roots) ? p.roots : []) {
      const root = norm(r);
      if (!root) continue;
      first ??= { project: p.id || "", root: r };
      // The session's folder itself, or the deepest project folder holding it.
      const holds = want === root || (want !== "" && want.startsWith(root === "/" ? "/" : `${root}/`));
      if (holds && (!best || root.length > best.len)) best = { project: p.id || "", root: r, len: root.length };
    }
  }
  return best ?? first ?? { project: "", root: target };
}

const plugin: Plugin = {
  activate(mako: Mako) {
    chooseModel(mako, { id: "agent-map", title: "Agent map", icon: "layout-grid", jobs: [{"key": "model", "label": "Model", "about": "Sorts notes and agents when you press Put in order. Auto uses Haiku if Mako starts with Claude, and otherwise the agent it does start with."}] });
    mako.i18n.register(I18N);

    const history = stored<Transition[]>(mako, HISTORY_KEY, parseHistory, serializeHistory);

    const recordStatus = async (sessionId: string, status: string, at: number): Promise<void> => {
      if (appendTransition(await history.get(), { s: sessionId, st: status, t: at })) await history.save();
    };
    // The "activity" route in plugin.toml wakes the plugin for these, so the
    // timeline keeps its record while the view is closed.
    mako.events.on("session.status", async (ev) => {
      if (ev.topic === "session.status" && ev.session && ev.payload?.status) {
        await recordStatus(ev.session, ev.payload.status, Date.now());
      }
    });
    mako.events.on("session.started", async (ev) => {
      if (ev.topic === "session.started" && ev.payload?.id) {
        await recordStatus(ev.payload.id, statusToken(ev.payload), Date.now());
      }
    });
    for (const topic of ["session.ended", "session.slept"] as const) {
      mako.events.on(topic, async (ev) => {
        const id = ev.topic === topic ? ev.payload?.id || ev.session : "";
        if (id) await recordStatus(id, "ended", Date.now());
      });
    }
    const applyPrefs = (state: MapState, prefs: Prefs): void => {
      state.view = prefs.view;
      state.facet = prefs.facet;
      state.windowHours = prefs.windowHours;
    };
    const savePrefs = async (state: MapState): Promise<void> => {
      const prefs: Prefs = { view: state.view, facet: state.facet, windowHours: state.windowHours };
      try {
        await mako.storage.setItem({ key: PREFS_KEY, value: JSON.stringify(prefs) });
      } catch {
        // The choice still holds for this session of the view.
      }
    };

    const findSession = (state: MapState, sessionId: string): MergedSession | undefined =>
      (state.sessions || []).find((s) => s.id === sessionId);

    const openSession = async (state: MapState, ctx: GestureContext, sessionId: string): Promise<void> => {
      if (!sessionId) return;
      await ctx.window.openSession({ sessionId, node: findSession(state, sessionId)?.nodeId || "" });
    };

    /** Sends text to a session; reports whether it is on its way. */
    const deliver = async (state: MapState, ctx: GestureContext, sessionId: string, text: string): Promise<boolean> => {
      try {
        await mako.messages.sendMessage({ sessionId, text });
        ctx.toast(ctx.t("toast.sent"));
        return true;
      } catch (err) {
        if (errorCode(err) !== "permission-denied") {
          ctx.toast(errorMessage(err, "send failed"));
          return false;
        }
        // A session running without permission prompts takes a plugin's
        // message only if the user allowed that. Hand the text to the user
        // instead: in that session's composer, theirs to send.
        try {
          await openSession(state, ctx, sessionId);
          await ctx.window.draftMessage({ text });
          ctx.toast(ctx.t("toast.sentDraft"));
          return true;
        } catch {
          ctx.toast(errorMessage(err, "send failed"));
          return false;
        }
      }
    };

    const findProject = (state: MapState, ctx: BlockContext, nodeId: unknown): ProjectGroup | undefined => {
      for (const m of buildMachines(state.nodes || [], state.sessions || [], ctx.t("machine.local"))) {
        for (const grp of groupByProject(m.sessions, ctx.t("noFolder"))) {
          if (projectNodeId(m, grp) === nodeId) return grp;
        }
      }
      return undefined;
    };

    const askMessage = (state: MapState, ctx: GestureContext, sessionId: string): void => {
      if (!sessionId || !findSession(state, sessionId)) {
        ctx.toast(ctx.t("toast.needSession"));
        return;
      }
      state.modal = { kind: "message", sessionId };
      state.modalText = "";
    };

    const askSubagent = (state: MapState, ctx: GestureContext, sessionId: string): void => {
      const parent = sessionId ? findSession(state, sessionId) : undefined;
      if (!parent) {
        ctx.toast(ctx.t("toast.needSession"));
        return;
      }
      state.modal = {
        kind: "subagent",
        parentSessionId: sessionId,
        // A shell cannot take a task: its subagent defaults to Claude.
        agent: parent.agent && parent.agent !== "shell" ? parent.agent : "claude",
        root: parent.project || "",
      };
      state.modalText = "";
    };

    // Messages seen while the view was open, kept when it closes.
    const shared = {
      messages: [] as RecordedMessage[],
      seenMessageIds: new Set<string>(),
    };
    const recordMessage = (ev: PluginEvent, at: number): void => {
      if (ev.topic !== "session.message") return;
      const msg = ev.payload;
      if (!msg?.fromSessionId || !msg.toSessionId || msg.note) return;
      const dedupKey = ev.id ? `e:${ev.id}` : msg.id ? `m:${msg.id}` : "";
      if (dedupKey) {
        if (shared.seenMessageIds.has(dedupKey)) return;
        shared.seenMessageIds.add(dedupKey);
        if (shared.seenMessageIds.size > MAX_MESSAGES * 4) {
          const oldest = shared.seenMessageIds.values().next().value;
          if (oldest !== undefined) shared.seenMessageIds.delete(oldest);
        }
      }
      shared.messages = [
        ...shared.messages.slice(-(MAX_MESSAGES - 1)),
        { from: msg.fromSessionId, to: msg.toSessionId, text: sanitizeText(msg.text, 480), at },
      ];
    };
    /** The map the window should show, by its space and the "Spaces" setting. */
    const shownMap = async (ctx: BlockContext): Promise<ReturnType<typeof mapOf>> => {
      let setting = "";
      try {
        setting = (await ctx.settings.getSetting("spaces")).setting?.text ?? "";
      } catch {
        // Not told: each space keeps to itself.
      }
      return mapOf(ctx.tab?.params, setting);
    };
    const messagesIn = (ids: Set<string> | null): RecordedMessage[] => shared.messages.filter((m) => !ids || ids.has(m.from) || ids.has(m.to));
    /** The address of a space's whiteboard, which helper/server.mjs leaves here; empty until that has run. */
    const whiteboard = async (ctx: BlockContext, space: string): Promise<string> => {
      try {
        const url = String(JSON.parse((await ctx.datafs.read("view.json")).text ?? "").url);
        return space ? url.replace("/?", `/space/${space}/?`) : url;
      } catch {
        return "";
      }
    };
    /** Mako's spaces, which helper/server.mjs leaves here; null until that has run. */
    const spaceList = async (ctx: BlockContext): Promise<SpaceList | null> => {
      try {
        return JSON.parse((await ctx.datafs.read("spaces.json")).text ?? "");
      } catch {
        return null;
      }
    };
    const put = new Map<string, string>();
    const told = new Set<string>();
    /** Hands the whiteboard its cards when they have changed. */
    const putCards = async (state: MapState, ctx: BlockContext): Promise<void> => {
      const cards = boardCards(state, ctx);
      const { space } = state;
      if (state.view !== "map" || cards === put.get(space)) return;
      await ctx.datafs.write(space ? `spaces/${space}/cards.json` : "cards.json", cards);
      put.set(space, cards);
    };
    // The host's own type of a handler.
    type Handler = (state: MapState, ctx: GestureContext, ...args: any[]) => void | Promise<void>;
    /** Each handler, then the whiteboard given what it changed. */
    const withCards = (handlers: Record<string, Handler>): Record<string, Handler> =>
      Object.fromEntries(
        Object.entries(handlers).map(([name, handler]) => [
          name,
          async (state: MapState, ctx: GestureContext, ...args: unknown[]): Promise<void> => {
            await handler(state, ctx, ...args);
            await putCards(state, ctx);
          },
        ]),
      );

    const initialState = (): MapState => ({
      sessions: [],
      nodes: [],
      places: {},
      messages: [],
      history: [],
      now: 0,
      ...DEFAULT_PREFS,
      space: "",
      url: "",
      hydrated: false,
      modal: null,
      modalText: "",
    });

    mako.blocks.register<MapState>("map", {
      state: initialState(),
      refresh: 15,
      subscribes: [
        { topic: "session.started", reload: true },
        { topic: "session.ended", reload: true },
        { topic: "session.slept", reload: true },
        { topic: "session.status", reload: true },
        { topic: "session.approvalRequested", reload: true },
        { topic: "session.message" },
        { topic: "settings.changed", reload: true },
      ],

      async onEvent(state: MapState, ctx: BlockContext, ev: PluginEvent) {
        state.now = Date.now();
        if (ev.topic === "session.message") {
          recordMessage(ev, state.now);
          state.messages = messagesIn((await shownMap(ctx)).ids);
        }
      },

      async load(state: MapState, ctx: BlockContext) {
        if (!state.hydrated) {
          try {
            const prefs = await mako.storage.getItem({ key: PREFS_KEY });
            applyPrefs(state, parsePrefs(prefs?.found ? prefs.value : ""));
          } catch {
            // The view opens on its defaults.
          }
          state.hydrated = true;
        }
        const { space, ids } = await shownMap(ctx);
        const snap = await fetchSnapshot(mako);
        const now = Date.now();
        const past = await history.get();
        // The history is every space's: a session of another one has not ended.
        if (reconcileHistory(past, snap.sessions, now)) await history.save();
        const url = await whiteboard(ctx, space);
        const sessions = snap.sessions.filter((s) => !ids || ids.has(s.id));
        if (space && !told.has(space)) {
          // For a space's first map: which cards of the shared one are its own.
          const own = cardIds(sessions, snap.nodes, ctx);
          const others = cardIds(snap.sessions.filter((s) => !sessions.includes(s)), snap.nodes, ctx);
          await ctx.datafs.write(`spaces/${space}/ids.json`, JSON.stringify({ own, others }));
          told.add(space);
        }
        const places = placesOf(snap.sessions, await spaceList(ctx), mapOf(ctx.tab?.params, ""));
        // All at once, so one space's sessions are never put on another's map.
        Object.assign(state, { space, sessions, places, nodes: snap.nodes, messages: messagesIn(ids), history: [...past], now, url });
        await putCards(state, ctx);
      },

      render,

      on: withCards({
        async setView(state: MapState, ctx: GestureContext, label: unknown) {
          const view = VIEWS[VIEWS.map((v) => ctx.t(`view.${v}`)).indexOf(String(label))];
          if (!view) return;
          state.view = view;
          await savePrefs(state);
        },
        async setFacetKey(state: MapState, _ctx: GestureContext, facet: unknown) {
          if (!FACETS.includes(facet as Facet)) return;
          state.facet = facet as Facet;
          await savePrefs(state);
        },
        async setWindow(state: MapState, ctx: GestureContext, label: unknown) {
          const hours = WINDOWS[WINDOWS.map((h) => ctx.t("timeline.window", { h })).indexOf(String(label))];
          if (!hours) return;
          state.windowHours = hours;
          await savePrefs(state);
        },
        async clearFilters(state: MapState) {
          state.facet = "all";
          await savePrefs(state);
        },

        /** A stretch of the timeline was picked: its agent's chat. */
        async openSpan(state: MapState, ctx: GestureContext, spanId: unknown) {
          await openSession(state, ctx, sessionIdOfNode(String(spanId ?? "").split("|")[0]));
        },
        async openSession(state: MapState, ctx: GestureContext, sessionId: unknown) {
          await openSession(state, ctx, typeof sessionId === "string" ? sessionId : "");
        },

        async ctxOpenSession(state: MapState, ctx: GestureContext, arg: unknown) {
          const sessionId = sessionIdOfNode(arg);
          if (sessionId) await openSession(state, ctx, sessionId);
          else ctx.toast(ctx.t("toast.needSession"));
        },
        ctxMessage(state: MapState, ctx: GestureContext, arg: unknown) {
          askMessage(state, ctx, sessionIdOfNode(arg));
        },
        ctxSubagent(state: MapState, ctx: GestureContext, arg: unknown) {
          askSubagent(state, ctx, sessionIdOfNode(arg));
        },
        async ctxCopyId(_state: MapState, ctx: GestureContext, arg: unknown) {
          const sessionId = sessionIdOfNode(arg);
          if (!sessionId) return;
          await ctx.window.copyText({ text: sessionId });
          ctx.toast(ctx.t("toast.copied"));
        },
        async ctxCopyProjectPath(state: MapState, ctx: GestureContext, arg: unknown) {
          const project = findProject(state, ctx, arg);
          if (!project?.path) return;
          await ctx.window.copyText({ text: project.path });
          ctx.toast(ctx.t("toast.copied"));
        },

        setUp: (_state: MapState, ctx: GestureContext) => setUp(mako, ctx, "agent-map", "Agent map"),
        setModalText(state: MapState, _ctx: GestureContext, value: unknown) {
          state.modalText = sanitizeInline(value);
        },
        closeModal(state: MapState) {
          state.modal = null;
          state.modalText = "";
        },
        async submitModal(state: MapState, ctx: GestureContext) {
          const modal = state.modal;
          if (!modal) return;
          const close = (): void => {
            state.modal = null;
            state.modalText = "";
          };
          const text = sanitizeInline(ctx.values["dlg-input"] ?? state.modalText).trim();
          if (!text) return;
          if (modal.kind === "message") {
            if (await deliver(state, ctx, modal.sessionId, text)) close();
            return;
          }
          try {
            const listed = await mako.files.listProjects();
            const { project, root } = resolveProjectRoot(listed?.projects ?? [], modal.root);
            await mako.messages.startAgent({ agent: modal.agent, project, root, prompt: text, parentSessionId: modal.parentSessionId, tag: "agent-map" });
            close();
            ctx.toast(ctx.t("toast.subagentAsked"));
          } catch (err) {
            ctx.toast(errorMessage(err, "start failed"));
          }
        },

      }),
    });

    mako.commands.register("refresh-map", async (ctx: GestureContext) => {
      const snap = await fetchSnapshot(mako);
      mako.blocks.reload("map");
      ctx.toast(ctx.t("toast.refreshed", { count: snap.sessions.length }));
    });

    // Jumps to whoever has been blocked the longest, from anywhere in the window.
    mako.commands.register("next-waiting", async (ctx: GestureContext) => {
      const snap = await fetchSnapshot(mako);
      const past = await history.get();
      const waiting = snap.sessions.filter((s) => phaseOf(s) === "attention").sort(byUrgency((s) => statusSince(past, s)));
      if (waiting.length === 0) {
        ctx.toast(ctx.t("toast.noWaiting"));
        return;
      }
      await ctx.window.openSession({ sessionId: waiting[0].id, node: waiting[0].nodeId || "" });
    });
  },
};

export default plugin;
