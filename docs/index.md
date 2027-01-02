# Plaud plugin for OpenCode

Plaud records conversations on a small device and uploads them when its app connects. This plugin connects OpenCode to
your recordings through Plaud's hosted MCP server, so an agent can list the newest ones, follow them as a cursor-based
feed, and export one recording's audio, transcript or note to a local file. Plaud's own MCP tools pass through
unchanged.

It is for a person with a Plaud device who works in OpenCode and wants what they recorded in the agent's hands: the
title of the meeting, when it started, how long it ran, and a file on disk when the words themselves are needed.
Several Plaud accounts can be signed in at once, one per alias.

## How it fits together

The table reads as directed links from the source to the target.

| Source | Through | Target |
|---|---|---|
| OpenCode | leads to | Plaud plugin |
| Plaud plugin | MCP tools | Plaud hosted MCP server |
| Plaud hosted MCP server | serves | Your recordings |
| Plaud plugin | export | File inside an export root |

## Where to start

- [Installation](getting-started/installation.md): add the plugin to OpenCode and sign in.
- [Quickstart](getting-started/quickstart.md): the first read, and the first export.
- [Configuration](configuration.md): every option and a full example.
- [Accounts](accounts.md): one Plaud MCP server per alias.
- [Exporting a recording](guides/export.md): the plan, the commit and where it may write.
- [Contract](reference/contract.md): what this repository is for, publishes, consumes and who runs it.
- [Capabilities](capabilities.md): the methods, the sources, the action and the pass-through tools.
- [Errors](reference/errors.md): what each code means and what to do next.
- [Security](security.md): what leaves the machine and what the plugin never does.
