// The models the user has, for a plugin's "Model" settings, and asking the one that's picked. Agent map, Spotify, Feed and Huddle carry the same copy of this file.
// Definition's setting works the same way, but reads its answers word by word.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const TOOL = path.join(os.homedir(), "Library/Application Support/mako/plugin-data/agent-map/bin/mako"); // where install.sh puts it, for the plugins that need it
const PATH = `${process.env.PATH}:${path.join(os.homedir(), ".local/bin")}`; // macOS starts some helpers without it
const installed = (program) => PATH.split(":").some((folder) => fs.existsSync(path.join(folder, program)));
const CONFIG = path.join(os.homedir(), "Library/Application Support/mako/config.json");
const NAMES = { claude: "Claude", codex: "Codex", agy: "Antigravity" };
const NEWEST = new Map(["haiku", "sonnet", "opus", "fable"].map((id) => [id[0].toUpperCase() + id.slice(1), { agent: "claude", id, efforts: ["low"] }])); // Claude's own names for them

// Every agent that's switched on in Mako and installed.
function inMako() {
  let agents = {};
  try {
    ({ agents = {} } = JSON.parse(fs.readFileSync(CONFIG, "utf8")));
  } catch {} // nothing was changed from how Mako comes
  return [...new Set(["claude", "codex", ...Object.keys(agents)])].filter((name) => agents[name]?.enabled !== false && installed(name));
}

// By the name a setting shows: all that Mako lists, or those of some agents. Without Mako's tool to ask with, it's Claude's newest.
export function listModels(agents) {
  const found = new Map();
  for (const agent of inMako().filter((name) => !agents || agents.includes(name))) {
    try {
      const said = execFileSync(TOOL, ["api", "call", "--timeout", "3s", "list_agent_models", JSON.stringify({ agent })], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
      for (const { id, name, efforts } of JSON.parse(said).models ?? []) if (!found.has(name || id)) found.set(name || id, { agent, id, efforts });
    } catch (e) {
      if (e.code === "ENOENT") return !agents || agents.includes("claude") ? NEWEST : found;
      console.error(new Date().toISOString(), `Couldn't list the models of ${agent}:`, e.message); // Mako isn't open, or the agent isn't signed in
    }
  }
  return found;
}

// The model a setting names, or usual when it's on its first option or names one that's gone.
export function picked(settings, key, usual, agents) {
  let name;
  try {
    name = JSON.parse(fs.readFileSync(settings, "utf8"))[key]; // Mako leaves out what the user hasn't changed
  } catch {} // nothing changed yet
  if (!name || name.startsWith("Auto")) return usual;
  return (listModels(agents).get(name) ?? ((!agents || agents.includes("claude")) && NEWEST.get(name))) || usual;
}

// Puts the user's models behind the first option of a setting. A plugin's options are fixed in its manifest, so that's where they go; Mako notices.
// Only in the user's own folder: Mako stops updating a plugin from a registry once a file in it changes.
export function offer(manifest, key, agents) {
  const before = fs.readFileSync(manifest, "utf8"), models = [...listModels(agents).keys()];
  if (!models.length || !/^publisher = "local"/m.test(before)) return;
  const after = before.replace(new RegExp(`^(${key} = .*options = \\["[^"]*").*?\\]`, "m"), (_, start) => `${[start, ...models.map((name) => JSON.stringify(name))].join(", ")}]`);
  if (after === before) return;
  fs.writeFileSync(`${manifest}.new`, after);
  fs.renameSync(`${manifest}.new`, manifest);
}

// Codex may read this folder and nothing else of the user's, and never the files that hold keys. It also has to start itself in there, which only works from where it really is.
const real = (program) => fs.realpathSync(PATH.split(":").map((folder) => path.join(folder, program)).find((file) => fs.existsSync(file)) ?? program);
const reader = (itself) => ['default_permissions="reader"', `permissions.reader.filesystem={${JSON.stringify(itself)}="read",":minimal"="read",":project_roots"={"."="read","**/.env*"="deny"}}`, "permissions.reader.network.enabled=false"].flatMap((set) => ["-c", set]);
const HANDS = ["shell_tool", "unified_exec"], REST = ["apps", "hooks", "plugins", "image_generation", "browser_use", "computer_use", "view_image"];

// How to ask a model one question on the user's own account: the program, what it's started with and what it's told. No tools, unless it's given a folder to read.
export function question({ agent, id, efforts }, rules, text, { folder, schema } = {}) {
  const low = efforts?.includes("low"), effort = low ? ["--effort", "low"] : [], whole = [rules, text].filter(Boolean).join("\n\n");
  if (agent === "claude") return [agent, ["-p", "--model", id, ...effort, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", rules], text];
  if (agent === "codex") return [folder ? real(agent) : agent, ["exec", "-m", id, ...effort, "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", ...(folder ? reader(real(agent)) : ["-s", "read-only"]), ...(schema ? ["--output-schema", schema] : []), "--web-search", "disabled", "--no-read-memories", "--no-subagents",
    ...[...(folder ? [] : HANDS), ...REST].flatMap((tool) => ["--disable", tool]), "-"], whole];
  // Mako knows how to ask the others. They have no switch for their tools, but nobody is there to approve one.
  const json = schema && { format: "json", jsonSchema: fs.readFileSync(schema, "utf8") };
  return [TOOL, ["api", "call", "--timeout", "4m", "run_agent_prompt", "-"], JSON.stringify({ agent, model: id, effort: low ? "low" : "", yolo: false, project: folder ?? os.tmpdir(), prompt: whole, ...json })];
}

export async function askModel(model, rules, text, timeout, { folder, schema } = {}) {
  const { agent } = model, name = NAMES[agent] ?? agent, [program, args, input] = question(model, rules, text, { folder, schema });
  const asking = promisify(execFile)(program, args, { cwd: folder ?? os.tmpdir(), timeout, maxBuffer: 16 << 20, env: { ...process.env, PATH } });
  asking.child.stdin.on("error", () => {}); // it stopped before reading, which its end tells
  asking.child.stdin.end(input);
  const { stdout } = await asking.catch((e) => { throw new Error(e.killed ? `${name} took too long` : `${name} failed: ${(e.stdout || e.stderr || e.message).slice(0, 300)}`); });
  if (agent === "claude") return stdout;
  if (agent !== "codex") return JSON.parse(stdout).output;
  const said = stdout.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)).filter(({ type, item }) => type === "item.completed" && item.type === "agent_message").map(({ item }) => item.text);
  return schema ? said.at(-1) ?? "" : said.join(""); // before the answer it can say what it's looking at
}
