# Vessel DSP MCP server

Lets an AI agent (Claude, Cursor, VS Code, or anything else that speaks [MCP](https://modelcontextprotocol.io)) design a guitar
pedal circuit, check that it makes sound, and save it as a project in your [Vessel DSP](https://vesseldsp.com) account. You
then open it in the browser to hear it, change it, and lay out the board and the box.

> **Status:** in development. The package is not on npm yet and API keys are not available on vesseldsp.com yet.
> `check_circuit`, `get_circuit_guide`, `get_format_docs`, `search_projects` and `get_project` need no key.

## Install

1. Create a free account: https://vesseldsp.com/signup
2. Create an API key in Settings, API keys: https://vesseldsp.com/settings/api-keys
3. Add the server to your agent's MCP settings:

```json
{
  "mcpServers": {
    "vessel-dsp": {
      "command": "npx",
      "args": ["-y", "@vessel-dsp/mcp"],
      "env": { "VESSEL_DSP_API_KEY": "your key" }
    }
  }
}
```

It needs Node 20 or newer. Keep the key in the settings file, not in the chat. You can revoke it on the same page.

Then ask, for example: "Design a simple one-transistor fuzz, check it, and save it to my Vessel DSP account."

## Tools

| Tool | What it does | Key |
|---|---|---|
| `get_started` | Says whether a key is set, and how to get one | no |
| `get_circuit_guide` | How to write a `.vdsp` circuit, with a working example | no |
| `get_format_docs` | The full reference for `.vdsp`, `.vero`, `.perf`, `.pcb` and `.enclosure` files | no |
| `check_circuit` | Compiles a circuit and runs a test tone through it, on your computer | no |
| `search_projects` | Finds public pedals | no |
| `get_project` | Reads a public pedal's circuit | no |
| `create_project` | Saves a new project, private unless you say otherwise | yes |

`create_project` saves the circuit only. Board and enclosure files are documented here, but you make them on the website.

It cannot change or delete a project that exists, and it cannot read your private ones.

A check is a simulation. It says the circuit runs and how loud a test tone comes out, not that a pedal built from it will work.

## Development

```
bun install
bun run typecheck
bun run test     # builds, then runs the built server in Node against a fake API
```

The pages in `docs/` are copies of the [docs site](https://vessel-dsp.github.io/core/formats/)'s. Edit them in the `core` repo, then
run `bun run sync-docs <path to core>` here.

`VESSEL_DSP_API_URL` points the server at another API, over https or on localhost.

MIT license.
