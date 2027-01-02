# Lactory documentation

The [main README](../README.md) introduces Lactory and gets it running. These pages go deeper.

## Two kinds of factory

| | The newer factory | The old kit |
|---|---|---|
| What it is | One design you draw: stations, arrows, handovers | A fixed team with lanes and a foreman |
| Who uses it | The author, every day | Everything `lactory new` creates |
| Where the code is | In that factory's repository, not here yet | `kit/` in this repository |
| Read | [Features](features.md), [The design](designer.md), [The engine](engine.md) | [The old kit: features](components/kit-features.md) |

The HQ, the Chief Janitor and workers serve both.

## Start here

| Page | Read it when |
|---|---|
| [Features](features.md) | You want to see what it does, page by page |
| [Getting started](getting-started.md) | You want to install Lactory and create a factory (old kit) |

## The factory

| Page | What it covers |
|---|---|
| [The design](designer.md) | Starts, stations, handovers, arrows; the rules and the file |
| [The engine](engine.md) | How it runs: sessions, checks, files, HTTP API, settings |

## Around the factories

| Page | What it covers |
|---|---|
| [Architecture](architecture.md) | Layers, containers, networking, the main data flows |
| [Chief Janitor](chief-janitor.md) | The supervisor above all factories, and its directions |
| [Workers](workers.md) | Lending another machine's CPU for CI |
| [Data and state](data-and-state.md) | Every file Lactory keeps, and what to back up |

## The old kit

| Page | What it covers |
|---|---|
| [Features](components/kit-features.md) | What a factory made by `lactory new` can do, with screenshots |
| [Factory console](components/factory-console.md) | The server: lanes, state, the browser UI |
| [Agent team](components/agent-team.md) | The 18 agents and the lanes that lead them |
| [Factory designer](components/factory-designer.md) | Teams, rights, saved designs |
| [Ship pipeline](components/ship-pipeline.md) | `make ci`, previews, merge trains, deploys |
| [Avenger mode](avengers.md) | The budget mode |
| [Bob](bob.md) | The support lane for your app's users |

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
- `assets/screenshots/` holds the images used in these pages. They show a demo factory with sample data; `old-kit/` holds those of the old kit.

## For AI coding agents

Read [architecture](architecture.md) and [development](development.md) first. Four facts matter most:

1. `kit/` is a template. It is copied into every factory and later updated by `lactory sync`, so a change there reaches running factories through a 3-way merge, not directly.
2. Nothing here has npm dependencies or a build step. Keep it that way.
3. Limits on agents are enforced by hooks (`kit/.claude/hooks/guard.mjs`, `hq/chief-guard.mjs`), not by prompts. Change them with care and with tests.
4. The factory the author uses does not run on `kit/`. Its state reports `"line": 1`, and its code is in its own repository. See [The engine](engine.md) before you draw conclusions from `kit/`.
