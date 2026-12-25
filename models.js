// The page "Choose a model": every model of every agent you have in Mako. The helper lists them, because a plugin can't ask.
import { isReady, setUp, setup } from "./setup.js";

const OLD = 10 * 60_000, SLOW = 30_000;
const read = async (ctx, file) => { try { return JSON.parse((await ctx.datafs.read(file)).text); } catch { return null; } };
const same = (a, b) => a.agent === b.agent && a.id === b.id;

// jobs: what the plugin uses a model for, each with its key, label and about. own: Auto follows the plugin's own choice, not Mako's.
export function chooseModel(mako, { id, title, icon, jobs, own }) {
  mako.commands.register("choose-model", (ctx, arg) => {
    if (arg === "ready") return mako.blocks.reload("models"); // the helper says so
    return ctx.window.openTab({ block: "models", title: `${title}: model`, icon });
  });

  mako.blocks.register("models", {
    state: { ready: true, offered: null, chosen: {}, askedAt: 0 },
    refresh: 15,
    on: {
      setUp: (state, ctx) => setUp(mako, ctx, id, title),
      async pick(state, ctx, key, label) {
        const model = state.offered.models.find((m) => nameOf(state, m) === label);
        if (!model && !label.startsWith("Auto")) return; // still typing
        state.chosen = { ...state.chosen, [key]: model };
        if (!model) delete state.chosen[key];
        await ctx.datafs.write("chosen-models.json", JSON.stringify(state.chosen), { makeDirs: true });
      },
    },
    async load(state, ctx) {
      if (!(state.ready = await isReady(ctx))) return;
      state.offered = await read(ctx, "models.json");
      state.chosen = await read(ctx, "chosen-models.json") ?? {};
      if (Date.now() - (state.offered?.at ?? 0) < OLD || Date.now() - state.askedAt < SLOW) return;
      state.askedAt = Date.now();
      await ctx.datafs.write("in/models.json", "{}", { makeDirs: true });
    },
    render(state, ui) {
      if (!state.ready) return setup(ui, title, icon);
      if (!state.offered) return ui.progress(0, { variant: "spinner", text: "Asking Mako for your models" });
      const { asked, auto, models } = state.offered, usual = auto && !own ? `Auto (${auto}, as in Mako)` : "Auto";
      return ui.column([
        ...jobs.map(({ key, label, about }) => {
          const now = state.chosen[key], listed = now && !models.some((m) => same(m, now)) ? [now, ...models] : models;
          return ui.card([
            ui.text(label, { variant: "heading" }),
            ui.text(about, { size: "small", tone: "muted" }),
            ui.combobox(now ? nameOf(state, now) : usual, [usual, ...new Set(listed.map((m) => nameOf(state, m)))].slice(0, 500), { key: `pick-${key}`, onChange: ["pick", key] }),
          ], { key });
        }),
        ...(asked ? [] : [ui.row([
          ui.text("These are only Claude's. Set it up again to see every model you have in Mako.", { size: "small", tone: "muted", grow: 1 }),
          ui.button("Set up", { key: "set-up", variant: "outline", onTap: ["setUp"] }),
        ], { gap: 8 })]),
      ], { gap: 12 });
    },
  });
}

function nameOf({ offered }, { agent, name }) {
  return `${offered.agents[agent] ?? agent}: ${name}`;
}
