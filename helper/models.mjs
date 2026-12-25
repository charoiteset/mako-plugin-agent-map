// The agents and models Mako has, whichever they are, and asking one of them. Every plugin here carries the same copy of this file.
// The plugin's page "Choose a model" (../models.js) shows them. A plugin's settings can only list models fixed when it was published.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const ID = "agent-map";
const MAKO = path.join(os.homedir(), "Library/Application Support/mako"), DATA = path.join(MAKO, "plugin-data", ID), FILES = path.join(DATA, "files/global");
const TOOL = path.join(DATA, "bin/mako"); // Mako's own command, where install.sh puts it
const CHOSEN = path.join(FILES, "chosen-models.json"), OFFERED = path.join(FILES, "models.json"), IN = path.join(FILES, "in"), ASKED = "models.json";
const PATH = `${process.env.PATH}:${path.join(os.homedir(), ".local/bin")}`; // macOS starts some helpers without it
const NAMES = { claude: "Claude", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
const NEWEST = ["haiku", "sonnet", "opus", "fable"].map((id) => ({ agent: "claude", id, name: id[0].toUpperCase() + id.slice(1), efforts: ["low"] })); // Claude's own names for them
const nameOf = (agent) => NAMES[agent] ?? agent;
const find = (program) => PATH.split(":").map((folder) => path.join(folder, program)).find((file) => fs.existsSync(file));
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const say = (...words) => console.error(new Date().toISOString(), ...words);
function save(file, what) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify(what));
  fs.renameSync(`${file}.new`, file);
}
const call = async (method, request, timeout = 10_000) => JSON.parse((await run(TOOL, ["api", "call", "--timeout", `${timeout / 1000}s`, method, JSON.stringify(request)], { timeout: timeout + 2000, maxBuffer: 16 << 20 })).stdout);

// What's picked on the page, by the name of the job. Null means Auto.
export function picked(key) {
  let chosen = json(CHOSEN);
  if (!chosen) { // the settings had it before
    const before = json(path.join(DATA, "settings.json")) ?? {};
    chosen = Object.fromEntries(["model", "fix_model", "making_model"].map((k) => [k, NEWEST.find(({ name }) => name === before[k])]).filter(([, model]) => model));
    save(CHOSEN, chosen);
  }
  return chosen[key] ?? null;
}

// The agents that are installed and switched on in Mako on this Mac, the one Mako starts with first. Null if Mako can't be asked.
let known = { at: 0, agents: null };
export async function agentsInMako() {
  if (Date.now() - known.at < 60_000) return known.agents;
  let agents = null;
  try {
    const { nodes } = await call("list_nodes", {});
    const { default_agent: first } = json(path.join(MAKO, "gui.json")) ?? {};
    agents = nodes.find(({ source }) => source === "self").agents.filter(({ name }) => name !== "shell").sort((a, b) => (b.name === first) - (a.name === first));
  } catch (e) {
    if (e.code !== "ENOENT") say("Couldn't ask Mako for its agents:", e.message);
  }
  if (agents) known = { at: Date.now(), agents };
  return agents;
}

// The model for a job: the one that's picked, or on Auto the agent Mako starts with. quick is the one that suits the job when that's Claude.
export async function modelFor(key, quick) {
  const agents = await agentsInMako(), chosen = picked(key);
  if (chosen && (!agents || agents.some(({ name }) => name === chosen.agent))) return chosen;
  const [first] = agents ?? [];
  if (!first || first.name === "claude") return quick;
  return { agent: first.name, id: first.model ?? "", efforts: first.name === "codex" ? ["low"] : [] };
}

// The model with the name or ID typed in a setting. Empty, or a name Mako doesn't have, is Auto.
export async function modelNamed(key, quick) {
  const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, ""), said = json(path.join(DATA, "settings.json"))?.[key]?.trim() ?? "";
  if (said && !said.startsWith("Auto")) {
    const model = [...await listAll(await agentsInMako()), ...NEWEST].find(({ id, name }) => [id, name].some((x) => plain(x) === plain(said)));
    if (model) return model;
    say(`Mako has no model called ${said}, so it's on Auto`);
  }
  return modelFor(key, quick);
}

const listAll = async (agents) => (await Promise.all((agents ?? []).map(async ({ name: agent }) => {
  try {
    return ((await call("list_agent_models", { agent }, 20_000)).models ?? []).map(({ id, name, efforts }) => ({ agent, id, name: name || id, efforts }));
  } catch (e) {
    say(`Couldn't list the models of ${agent}:`, e.message); // it isn't signed in, perhaps
    return [];
  }
}))).flat();

// Writes down every model for the page, and tells it to look.
async function offerModels(only) {
  const agents = (await agentsInMako())?.filter(({ name }) => !only || only.includes(name));
  const models = agents ? await listAll(agents) : NEWEST;
  picked(); // moves what was in the settings
  save(OFFERED, { at: Date.now(), asked: Boolean(agents), auto: agents?.[0] ? nameOf(agents[0].name) : "", agents: Object.fromEntries((agents ?? []).map(({ name }) => [name, nameOf(name)])), models });
  if (agents) await call("plugin_action", { plugin_id: ID, op: "run", command: "choose-model", value: "ready" }).catch((e) => say("Couldn't tell the page:", e.message));
}

// For a helper that runs only when it's asked something.
export async function offerIfAsked(only) {
  const file = path.join(IN, ASKED);
  if (!fs.existsSync(file)) return;
  fs.rmSync(file, { force: true });
  await offerModels(only).catch((e) => say("Couldn't list the models:", e.message));
}
// For one that's always there.
export function offerWhenAsked(only) {
  fs.mkdirSync(IN, { recursive: true });
  fs.watch(IN, (_, name) => { if (name === ASKED) offerIfAsked(only); });
  offerIfAsked(only);
}

// Codex may read this folder and nothing else of the user's, and never the files that hold keys. It also has to start itself in there, which only works from where it really is.
const reader = (itself) => ['default_permissions="reader"', `permissions.reader.filesystem={${JSON.stringify(itself)}="read",":minimal"="read",":project_roots"={"."="read","**/.env*"="deny"}}`, "permissions.reader.network.enabled=false"].flatMap((set) => ["-c", set]);
const HANDS = ["shell_tool", "unified_exec"], REST = ["apps", "hooks", "plugins", "image_generation", "browser_use", "computer_use", "view_image"];

// How to ask a model one question on the user's own account: the program, what it's started with, what it's told, and how it answers. No tools, unless it's given a folder to read.
// stream: Claude's answer comes as it's written.
export function question({ agent, id, efforts }, rules, text, { folder, schema, stream } = {}) {
  const low = efforts?.includes("low"), effort = low ? ["--effort", "low"] : [], whole = [rules, text].filter(Boolean).join("\n\n"), program = find(agent);
  if (agent === "claude" && program) return { how: "claude", program, args: ["-p", "--model", id, ...effort, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", ...(stream ? ["--output-format", "stream-json", "--include-partial-messages", "--verbose"] : []), "--system-prompt", rules], input: text };
  if (agent === "codex" && program) {
    const itself = fs.realpathSync(program);
    return { how: "codex", program: folder ? itself : program, args: ["exec", ...(id ? ["-m", id] : []), ...effort, "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", ...(folder ? reader(itself) : ["-s", "read-only"]), ...(schema ? ["--output-schema", schema] : []), "--web-search", "disabled", "--no-read-memories", "--no-subagents",
      ...[...(folder ? [] : HANDS), ...REST].flatMap((tool) => ["--disable", tool]), "-"], input: whole };
  }
  // Mako knows how to ask the others. They have no switch for their tools, but nobody is there to approve one.
  const answer = schema && { format: "json", jsonSchema: fs.readFileSync(schema, "utf8") };
  return { how: "mako", program: TOOL, args: ["api", "call", "--timeout", "4m", "run_agent_prompt", "-"], input: JSON.stringify({ agent, model: id, effort: low ? "low" : "", yolo: false, project: folder ?? os.tmpdir(), prompt: whole, ...answer }) };
}

export async function askModel(model, rules, text, timeout, { folder, schema } = {}) {
  const name = nameOf(model.agent), { how, program, args, input } = question(model, rules, text, { folder, schema });
  const asking = run(program, args, { cwd: folder ?? os.tmpdir(), timeout: how === "claude" ? timeout : Math.max(timeout, 90_000), maxBuffer: 16 << 20, env: { ...process.env, PATH } }); // the others take longer to start
  asking.child.stdin.on("error", () => {}); // it stopped before reading, which its end tells
  asking.child.stdin.end(input);
  const { stdout } = await asking.catch((e) => { throw new Error(e.code === "ENOENT" ? `${name} can't be asked yet. Run the plugin's helper/install.sh again.` : e.killed ? `${name} took too long` : `${name} failed: ${(e.stdout || e.stderr || e.message).slice(0, 300)}`); });
  if (how === "claude") return stdout;
  if (how === "mako") return JSON.parse(stdout).output;
  const said = stdout.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)).filter(({ type, item }) => type === "item.completed" && item.type === "agent_message").map(({ item }) => item.text);
  return schema ? said.at(-1) ?? "" : said.join(""); // before the answer it can say what it's looking at
}
