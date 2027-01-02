# Vessel DSP plugin for Claude

Ask Claude for a guitar pedal. It writes the circuit, checks in a simulation that the circuit makes sound, and saves it as a
project in your [Vessel DSP](https://vesseldsp.com) account. You then open it in the browser to hear it, change it, and lay out
the board and the box.

Try: "Design a simple one-transistor fuzz, check it, and save it to my Vessel DSP account."

## Set up

It needs Node 20 or newer. Checking circuits and reading public projects need no account.

To save projects, create a free account at https://vesseldsp.com/signup and an API key at
https://vesseldsp.com/settings/api-keys, then enter the key in the plugin's settings. Don't paste it in the chat.

## What it runs and sends

- It starts one local server, the npm package `@vessel-dsp/mcp` at a fixed version, with `npx`. npm downloads it on first use. The
  source is at https://github.com/vessel-dsp/mcp.
- Circuit checks run on your computer.
- Searching and reading projects sends your search words or the project's name to `https://api.vesseldsp.com`.
- Saving, listing and updating your projects sends the circuit, its name and description, and your API key to the same address.
- It sends nothing to any other service, and it has no hooks.

A check is a simulation. It says the circuit runs and how loud a test tone comes out, not that a pedal built from it will work.

Privacy: https://vesseldsp.com/privacy. Help: https://github.com/vessel-dsp/mcp/issues.
