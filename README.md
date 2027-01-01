# Vessel DSP MCP server

Lets an AI agent (Claude, Cursor, VS Code, or anything else that speaks [MCP](https://modelcontextprotocol.io)) design a guitar
pedal circuit, check that it makes sound, and save it as a project in your [Vessel DSP](https://vesseldsp.com) account. You
then open it in the browser to hear it, change it, and lay out the board and the box.

`check_circuit`, `get_circuit_guide`, `get_format_docs`, `search_projects` and `get_project` need no account and no key.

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
| `create_project` | Checks a circuit and saves it as a new project, private unless you say otherwise | yes |

A check is a simulation. It says the circuit runs and how loud a test tone comes out, not that a pedal built from it will work.
It runs in a separate process and is stopped after 30 seconds, so a very large circuit gets a message instead of a result.

## What a key can do

A key can create new projects in your account, public or private, within your plan's limits (a free account holds 3 private
projects). That is all. It cannot change or delete a project, read your private projects, or make or revoke keys. Anyone who
has the key can create projects in your name, so revoke it if it leaks.

Public projects are written by other people. The server tells your agent to treat them as data, but no label can fully stop a
hidden instruction in one, so read what your agent asks to do before you allow it.

`create_project` saves the circuit only. Board and enclosure files are documented here, but you make them on the website.

## Settings

| Variable | Meaning |
|---|---|
| `VESSEL_DSP_API_KEY` | Your API key. Only `create_project` sends it. |
| `VESSEL_DSP_API_URL` | Another API, over https or on localhost. Default `https://api.vesseldsp.com`. |
| `VESSEL_DSP_SITE_URL` | The website in the links, for an API that is not one of Vessel DSP's own (such as localhost). |

For staging, set `VESSEL_DSP_API_URL` to `https://api-staging.vesseldsp.com` and use a key made on
https://staging.vesseldsp.com. The links then point there too.

## Development

```
bun install
bun run typecheck
bun run test     # includes building, packing, installing and running the package against a fake API
```

To release, set the version in `package.json`, commit, then push a matching tag
(`git tag v0.1.0 && git push origin v0.1.0`). GitHub Actions publishes it to npm with the repository secret `NPM_TOKEN`.

The pages in `docs/` are copies of the [docs site](https://vessel-dsp.github.io/core/formats/)'s. Edit them in the `core` repo, then
run `bun run sync-docs <path to core>` here.

MIT license.
