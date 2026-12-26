# Agent map

![](images/art.jpg)

See which agents are working, which are waiting for you, and how they relate, across your machines and projects.

It has three windows: **Board**, **Map** and **Timeline**. Switch between them at the top left. The menu at the top right picks which agents all three show: Active, Needs you, Working, Idle, Saved or All.

## One map per space, or one for all

Each space has a map of its own, with only its agents, notes, drawings and images. To see every space's agents on one map instead, set **Spaces** to **One map for all** in the plugin's settings. The two are kept apart, so you can switch back and forth.

If you drew on the map before version 0.25.0, each space takes over what was drawn nearest its own agents the first time you open its map. The old map stays as it was, under **One map for all**.

## Open a chat from the map

Double-click an agent, such as "Write the release notes", and Mako takes you to its chat.

![Double-clicking "Write the release notes" on the map opens that chat](images/open-chat.gif)

On the Board one click does it. On the Timeline, click any stretch of an agent's row.

## Board

![The Board, with columns for Needs you, Working and Idle](images/board.jpg)

Agents in columns, by whether they need you, are working or are idle. A card shows:

- how long the agent has been that way, and how long it has worked in all
- its project, its branch, and how many subagents it has
- what it's waiting for, if it needs you, with **Open session** to go and answer

Right-click a card to open the session, send it a message, spawn a subagent or copy its session ID.

## Map

![The Map, with agents, sticky notes, a circle and an arrow](images/map.jpg)

A whiteboard with your agents on it. Each project's card has the name and colour of its space in Mako, with the project's folder below it, such as `#trailhead`. Lines join each project to its agents, and agents to their subagents. A dashed line means two agents sent each other a message while the map was open. Drag anything where you want it, and it stays there.

| Tool | Key | |
|---|---|---|
| Note | N or C | A sticky note. Double-click it to change the text |
| Select and move | V | Drag over empty space to select several, or Shift-click to add one |
| Pen, Highlighter | P, H | Draw freely |
| Arrow | A | |
| Rectangle, Ellipse | R, O | Hold Shift for a square or a circle |
| Text | T | |
| Eraser | E | |

- There are six colours and three widths.
- Paste or drop an image to add it.
- **Undo** is Command+Z and **redo** is Shift+Command+Z. The bin deletes what's selected, or clears all your marks.
- **Zoom** with Command and + or −, or by pinching. Command+0 shows everything.
- **Move around** with two fingers, or hold Space and drag.

### Put in order

When the map gets messy, **Put in order** tidies it. Pick how:

![The messy map, with the Put in order menu open](images/order-menu.jpg)

**By task** groups agents that work towards the same thing. A model reads their titles and names the groups.

![The same map, grouped by task](images/by-task.jpg)

**By status** groups them into Needs you, Working, Idle and Saved.

![The same map, grouped by status](images/by-status.jpg)

**By project** puts each project's agents next to it.

![The same map, grouped by project](images/by-project.jpg)

All three also group your sticky notes by what they say. Circles and arrows move along with what they point at. **Revert** puts everything back where it was, even after you close and reopen the map.

Two things change how it works:

- **Model**: which model does the sorting. Auto uses the agent Mako starts with. To pick another, press Command+K and run **Agent map: choose a model**.
- **Text to add**, in the settings: only sort, add a title to each group, or add a title and a line of detail, as in the pictures. It starts on titles.

## Timeline

![The Timeline, with a chart of agent work and a row for each agent](images/timeline.jpg)

Who worked, who waited and for how long, over the last 1, 6 or 24 hours.

- **Agent work** adds up the time all your agents worked.
- **Blocked on you** is how long agents sat waiting for an answer from you.
- **Longest wait now** is the agent that has been waiting longest. **Show waiting** shows only the agents that are waiting.
- Each agent has a row: green is working, yellow is waiting for you, grey is idle.

It keeps recording while the window is closed.

## Commands

In Mako's command palette:

- **Open the Agent Waiting Longest** takes you straight to the chat that has waited longest for you.
- **Refresh Agent map** reads everything again.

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

- Needs a Mac, Mako 0.32.3 or later, [Node](https://nodejs.org), and an agent that works in Mako, signed in, such as Claude Code or Codex.
- Put in order sends the titles of your agents' tasks and your notes to the model you picked, on your own account, and only when you press it.
- It's in English and Korean.
- The agents and notes in the pictures are made up.
- Based on the agent-map example in [ironpark/mako](https://github.com/ironpark/mako/tree/main/examples/plugins/agent-map).

The package is signed with the key fingerprint `85af-15c2-763d-c46d-2a2d-e364-690b-0b0f`. Something broken? [Open an issue](https://github.com/charoiteset/mako-plugin-agent-map/issues). It builds on ironpark's example, so it has no licence of its own.
