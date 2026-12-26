#!/usr/bin/env bash
# agent-factory container entrypoint: load the optional per-factory env file (systemd EnvironmentFile-style
# KEY=value lines, quotes allowed), then run the real command. PID 1 stays tini, which reaps the agents' children.
set -e
# Long-lived Claude Code token for unattended factories (`claude setup-token`, saved by `./af token`): wins over the
# browser login in ~/.claude, which expires after a few weeks.
TOKEN_FILE="${AF_HOME:-$HOME/.agent-factory}/claude-token"
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ -r "$TOKEN_FILE" ]; then CLAUDE_CODE_OAUTH_TOKEN=$(tr -d ' \n\r' < "$TOKEN_FILE"); export CLAUDE_CODE_OAUTH_TOKEN; fi
if [ -n "${AF_ENV_FILE:-}" ] && [ -r "$AF_ENV_FILE" ]; then set -a; . "$AF_ENV_FILE"; set +a; fi
exec "$@"
