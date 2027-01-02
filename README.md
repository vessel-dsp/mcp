# Vessel DSP MCP server

[![vessel-dsp/mcp MCP server](https://glama.ai/mcp/servers/vessel-dsp/mcp/badges/score.svg)](https://glama.ai/mcp/servers/vessel-dsp/mcp)

Lets an AI agent (Claude, Cursor, VS Code, or anything else that speaks [MCP](https://modelcontextprotocol.io)) design a guitar
pedal circuit, check that it makes sound, and save it as a project in your [Vessel DSP](https://vesseldsp.com) account. You
then open it in the browser to hear it and change it. The agent can also lay out the board and the box for it.

`check_circuit`, `get_circuit_guide`, `get_layout_guide`, `get_format_docs`, `search_projects` and `get_project` need no account and no key.

## Install

It needs Node 20 or newer.

To save projects:

1. Create a free account: https://vesseldsp.com/signup
2. Create an API key in Settings, API keys: https://vesseldsp.com/settings/api-keys
3. Add the server to your agent, with the key in `VESSEL_DSP_API_KEY`.

Keep the key in the settings file, not in the chat. You can revoke it on the same page.

### Claude Code

```
claude mcp add vessel-dsp -e VESSEL_DSP_API_KEY=your-key -- npx -y @vessel-dsp/mcp
```

The command line stays in your shell history. Add `--scope user` to use the server in every folder.

### Claude Desktop and Cursor

Add this to `claude_desktop_config.json` (Claude Desktop: Settings, Developer, Edit Config) or to `~/.cursor/mcp.json` (Cursor),
then restart the app:

```json
{
  "mcpServers": {
    "vessel-dsp": {
      "command": "npx",
      "args": ["-y", "@vessel-dsp/mcp"],
      "env": { "VESSEL_DSP_API_KEY": "your-key" }
    }
  }
}
```

Then ask, for example: "Design a simple one-transistor fuzz, check it, and save it to my Vessel DSP account."

## Tools

| Tool | What it does | Key |
|---|---|---|
| `get_started` | Says whether a key is set, and how to get one | no |
| `get_circuit_guide` | How to write a `.vdsp` circuit, with a working example | no |
| `get_format_docs` | The full reference for one format: `vdsp`, `vocabulary`, `panel`, `programs`, `boards`, `vero`, `perf`, `pcb` or `enclosure` | no |
| `check_circuit` | Compiles a circuit and runs a test tone through it, on your computer | no |
| `search_projects` | Finds public pedals | no |
| `get_project` | Reads a public pedal's circuit | no |
| `create_project` | Checks a circuit, draws its schematic and saves it as a new project, private unless you say otherwise | yes |
| `list_my_projects` | Lists the projects made with an API key | yes |
| `get_my_project` | Reads one of them, as it is now | yes |
| `update_project` | Checks a changed circuit, draws what it joins differently and saves it as a new revision of one of them | yes |
| `get_layout_guide` | How to write a `.vero`, `.perf`, `.pcb` or `.enclosure` file, with a working example | no |
| `get_board_parts` | The parts, pads and nets a board of a project must hold, and an empty board file | yes |
| `get_layout_file` | Reads a board or enclosure file of a project | yes |
| `check_layout_file` | Checks one against the project's circuit, by the website editor's rules | yes |
| `save_layout_file` | Checks one and saves it in the project | yes |

A check is a simulation. It says the circuit runs and how loud a test tone comes out, not that a pedal built from it will work.
It runs in a separate process and is stopped after 30 seconds, so a very large circuit gets a message instead of a result.

Your agent lists which pins are joined; the server places the parts and draws the wires before it saves, without changing the
circuit. Wires you drew yourself stay where they still fit. In a very large circuit, connections that could not be wired within
15 seconds get net labels instead: two labels with the same name are joined.

Every knob and switch gets a place on the player's panel. The server adds a knob your agent forgot to declare. It refuses to save a
toggle switch without a name, which the player would hide, and tells the agent what to add.

A board is checked against the circuit saved in the project, so a part left out, a short or an open connection is found before the
file is saved. A file with problems is saved only as unfinished work, when you ask for that. No problems means the board matches the
circuit by the editor's rules. It does not mean that anyone has built it, so look at it on the website first.

## What a key can do

A key can create projects in your account, public or private, within your plan's limits (a free account holds 3 private
projects). It can also read and change the circuit of projects made with any of your keys; every earlier revision is kept. In
those projects it can also read and replace the board and enclosure files, and there the earlier version is not kept. It cannot
see or change projects you made on the website, and it cannot delete or rename a project, make one public, or manage keys. Anyone
who has the key can do the same, so revoke it if it leaks.

Public projects are written by other people. The server tells your agent to treat them as data, but no label can fully stop a
hidden instruction in one, so read what your agent asks to do before you allow it.

Each request names the tool it is for, so that we can count how often each tool is used in a day. The count holds no account, circuit
or address. The links to our website carry `utm_source=mcp`, so our visitor statistics show that an AI assistant gave them.

## Settings

| Variable | Meaning |
|---|---|
| `VESSEL_DSP_API_KEY` | Your API key. Only the tools that need a key send it, and only to the API address below. |
| `VESSEL_DSP_API_URL` | Another API, over https or on localhost. Default `https://api.vesseldsp.com`. |
| `VESSEL_DSP_SITE_URL` | The website in the links, for an API that is not one of Vessel DSP's own (such as localhost). |

For staging, set `VESSEL_DSP_API_URL` to `https://api-staging.vesseldsp.com` and use a key made on
https://staging.vesseldsp.com. The links then point there too.

A version that is still being tested is published as `@vessel-dsp/mcp@next`. Plain `@vessel-dsp/mcp` is always the released one.

## On Glama

The [Glama listing](https://glama.ai/mcp/servers/vessel-dsp/mcp) shows this server's tools and its quality score. You can look
through them there before you install anything.

## Development

```
bun install
bun run typecheck
bun run test     # includes building, packing, installing and running the package against a fake API
```

`plugin/` is the plugin for Claude's directory. It runs the npm package at a fixed version.

To release, set the version in `package.json`, `server.json` and `plugin/.claude-plugin/plugin.json` (twice in each of the last
two), commit, then push a matching tag
(`git tag v0.1.0 && git push origin v0.1.0`). GitHub Actions publishes it to npm with the repository secret `NPM_TOKEN`.
A version with a hyphen, such as `0.6.0-rc.1`, goes to the `next` tag and not to everyone. Set it in
`package.json` only, and do not list it in the MCP Registry.

The pages in `docs/` are copies of the [docs site](https://vessel-dsp.github.io/core/formats/)'s. Edit them in the `core` repo, then
run `bun run sync-docs <path to core>` here.

MIT license.
