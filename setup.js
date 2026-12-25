// What the plugin shows until its helper runs. A plugin can't start programs, so an agent sets it up.
const promptFor = (id, title) => `Finish setting up the "${title}" plugin of Mako on this Mac. A plugin can't run programs, so it has a small helper that macOS starts.

1. Read ~/Library/Application Support/mako/plugins/${id}/helper/install.sh, and tell me in one or two sentences what it does.
2. Run it with sh. It needs no password.
3. If it says something is missing, tell me what it is and ask me before you install it. Then run it again.
4. Tell me when it's done, and what I still have to do myself. Never ask me for a password or a key in this chat.`;

export const setup = (ui, title, icon) => ui.column([
  ui.empty(`${title} needs one more step`, [
    ui.button("Set up", { key: "set-up", variant: "primary", onTap: ["setUp"] }),
  ], { icon, description: "An agent sets up its helper for you. It takes about a minute." }),
], { key: "setup" });

// Opens a new session with the prompt in it, where Mako tells the plugin of a project. Otherwise the prompt is copied.
export async function setUp(mako, ctx, id, title) {
  const prompt = promptFor(id, title), folders = [];
  try { folders.push(...((await mako.files.listProjects()).projects ?? []).map((p) => p.roots?.[0])); } catch {} // not allowed to ask
  try { folders.push(...((await mako.sessions.listSessions()).sessions ?? []).map((s) => s.project)); } catch {}
  for (const folder of folders.filter(Boolean).slice(0, 3)) {
    try { return await ctx.window.newSession({ folder, prompt }); } catch (e) { console.log("No new session:", e.message); }
  }
  await ctx.window.copyText({ text: prompt });
  ctx.toast("Copied. Paste it into any chat in Mako.");
}

export async function isReady(ctx) {
  try { return Boolean((await ctx.datafs.read("ready.json")).text); } catch { return false; }
}
