# Lactory documentation

The [main README](../README.md) introduces Lactory and gets it running. These pages go deeper.

## Start here

| Page | Read it when |
|---|---|
| [Getting started](getting-started.md) | You want to install Lactory and ship a first feature |
| [Features](features.md) | You want to know everything it can do, with screenshots |

## How it is built

| Page | What it covers |
|---|---|
| [Architecture](architecture.md) | Layers, containers, networking, the main data flows |
| [Factory console](components/factory-console.md) | The per-factory server: lanes, state, the browser UI |
| [Agent team](components/agent-team.md) | The 18 agents, the lanes that lead them, the lean pipeline, prompts and rules |
| [The framework](designer.md) | The designer's successor: stations, handovers and paths instead of built-in teams |
| [Avenger mode](avengers.md) | The budget mode: only a senior team works |
| [Ship pipeline](components/ship-pipeline.md) | `make ci`, previews, merge trains, the shipper, deploys |
| [Factory designer](components/factory-designer.md) | Teams, rights, saved designs, moving to a new factory |
| [Chief Janitor](chief-janitor.md) | The supervisor above all factories, and its directives |
| [Workers](workers.md) | Lending another machine's CPU for CI |
| [Bob](bob.md) | The optional support lane for your app's users |
| [Data and state](data-and-state.md) | Every file Lactory keeps, and what to back up |

## Reference

| Page | What it covers |
|---|---|
| [CLI](cli.md) | `./lactory`, `lactory`, the factory CLI and `make` targets |
| [HTTP API](api.md) | Endpoints of the HQ, the console and the worker |
| [Configuration](configuration.md) | Environment variables, `project.env`, `config.json`, secrets |

## Running it

| Page | What it covers |
|---|---|
| [Production, previews and exposing the HQ](production.md) | Deploy targets, reverse proxy, access from outside |
| [Upgrading](upgrading.md) | `lactory sync` and updating Lactory itself |
| [Security](security.md) | What agents can reach, the guards, secrets, known limits |
| [Troubleshooting](troubleshooting.md) | Symptoms and fixes, including macOS notes |

## Working on Lactory

| Page | What it covers |
|---|---|
| [Development and testing](development.md) | Running it from source, tests, conventions, where to add things |

## Other material

- `superpowers/` holds dated design specs and plans written while features were built. They record decisions at that time and are not kept current.
- `assets/screenshots/` holds the images used in these pages. They show a demo factory with sample data.

## For AI coding agents

Read [architecture](architecture.md) and [development](development.md) first. Three facts matter most:

1. `kit/` is a template. It is copied into every factory and later updated by `lactory sync`, so a change there reaches running factories through a 3-way merge, not directly.
2. Nothing here has npm dependencies or a build step. Keep it that way.
3. Limits on agents are enforced by hooks (`kit/.claude/hooks/guard.mjs`, `hq/chief-guard.mjs`), not by prompts. Change them with care and with tests.
