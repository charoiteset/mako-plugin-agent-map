# Agent map

![](images/art.jpg)

See which agents are working, which are waiting for you, and how they relate, across your machines and projects.

![The Agent map whiteboard, with agents, sticky notes and a circle drawn around one](images/map.jpg)

- **Board**: agents grouped by whether they need you, are working or are idle.
- **Map**: a whiteboard with your agents, sticky notes, drawings and images. **Put in order** sorts it by task, status or project.
- **Timeline**: who worked and who waited.

## Install

**Let an agent do it.** Paste this into any chat in Mako:

```text
Install the "Agent map" plugin for Mako on this Mac. Download https://raw.githubusercontent.com/charoiteset/mako-plugin-agent-map/main/install.sh, read it, tell me in a sentence or two what it does, then run it with: sh install.sh
If something is missing, such as Node, ask me before you install it. Don't allow the plugin's permissions for me, I'll do that in Mako. Never ask me for a key or password in this chat.
```

**Or from Mako's store.** Open Settings > Plugins > Registries and add `https://github.com/charoiteset/mako-plugin-agent-map`. Install Agent map under Find plugins, allow what it asks for, open it, and press **Set up**. That gives you a prompt that finishes the job.

**Or in Terminal.** `curl -fsSL https://raw.githubusercontent.com/charoiteset/mako-plugin-agent-map/main/install.sh | sh`

Update and remove it in Mako, under Settings > Plugins. Its helper follows by itself.

## Good to know

- Needs a Mac, Mako 0.32.3 or later, [Node](https://nodejs.org) and [Claude Code](https://claude.com/claude-code), signed in.
- Put in order sends the titles of your agents' tasks and your notes to the model you picked, on your own account, and only when you press it.
- Based on the agent-map example in [ironpark/mako](https://github.com/ironpark/mako/tree/main/examples/plugins/agent-map).

The package is signed with the key fingerprint `85af-15c2-763d-c46d-2a2d-e364-690b-0b0f`. Something broken? [Open an issue](https://github.com/charoiteset/mako-plugin-agent-map/issues). It builds on ironpark's example, so it has no licence of its own.
