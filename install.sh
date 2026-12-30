#!/usr/bin/env bash
# Start lactory on this computer (macOS or Linux). Safe to run again: it continues or updates.
#   bash install.sh          everything goes into ~/LactoryHome (AF_DIR changes it, AF_SOURCE the repo to install from)
set -euo pipefail
main() {
  local dir=${AF_DIR:-$HOME/LactoryHome} src=${AF_SOURCE:-https://github.com/dowitsch/lactory.git} port=${AF_HQ_PORT:-4300} mac='' free
  [ "$(uname -s)" = Darwin ] && mac=1
  say() { printf '  %s\n' "$*"; }
  stop() { printf '\n  ✖ %s\n' "$*" >&2; exit 1; }
  [ "$(id -u)" != 0 ] || stop "Please run this as your normal user, without sudo."

  printf '\n🏭 Lactory\n\n'
  if ! command -v docker >/dev/null; then
    if [ -n "$mac" ]; then stop "Docker is missing. Install Docker Desktop (https://docs.docker.com/desktop/setup/install/mac-install/), open it once, then run this again."; fi
    stop "Docker is missing. Install it (https://docs.docker.com/engine/install/), then run this again."
  fi
  if ! docker info >/dev/null 2>&1; then
    if [ -n "$mac" ]; then open -a Docker 2>/dev/null || true; say "… Waiting for Docker. Open it if it doesn't open by itself."
    else stop "Docker isn't reachable. Start it, and make sure your user is in the 'docker' group (sudo usermod -aG docker \$USER, then log in again)."; fi
    local i=0; until docker info >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 90 ] || stop "Docker still isn't running. Open it, then run this again."; sleep 2; done
  fi
  docker compose version >/dev/null 2>&1 || stop "Docker Compose is missing. Update Docker, then run this again."
  say "✓ Docker is running"
  free=$(df -Pk "$HOME" | awk 'NR==2{print int($4/1048576)}')
  [ "$free" -ge 20 ] || say "⚠ Only $free GB of disk space is free. 20 GB is recommended."

  [ ! -e "$dir/.git" ] || stop "$dir is a code checkout. Choose another folder: AF_DIR=~/OtherFolder bash install.sh"
  mkdir -p "$dir"
  if [ -d "$dir/repo/.git" ]; then
    git -C "$dir/repo" pull -q --ff-only 2>/dev/null && say "✓ Factory is up to date" || say "⚠ Couldn't update. Continuing with the version you have."
  else
    # macOS without the developer tools has only a git stub that opens an installer: use git from a container there
    if command -v git >/dev/null && { [ -z "$mac" ] || xcode-select -p >/dev/null 2>&1; }; then git clone -q "$src" "$dir/repo" || stop "The download failed. Check your connection, then run this again."
    else docker run --rm -u "$(id -u):$(id -g)" -v "$dir:/w" alpine/git clone -q "$src" /w/repo || stop "The download failed. Check your connection, then run this again."; fi
    say "✓ Factory downloaded"
  fi
  touch "$dir/.af-local"
  mkdir -p "$dir/.lactory"
  # Easy on your Claude plan: the Chief answers when asked, but doesn't run every hour
  [ -f "$dir/.lactory/chief.json" ] || echo '{"enabled": false}' > "$dir/.lactory/chief.json"

  say "… Starting (the first time takes a few minutes)"
  "$dir/repo/lactory" up > "$dir/install.log" 2>&1 < /dev/null || { tail -15 "$dir/install.log" >&2; stop "It didn't start. The full log is in $dir/install.log"; }
  say "✓ Factory is running"

  if ! docker exec af-hq claude auth status >/dev/null 2>&1; then
    say "→ Sign in to Claude. This is Claude Code's own sign-in:"; echo
    if (exec < /dev/tty) 2>/dev/null; then "$dir/repo/lactory" login < /dev/tty || true; fi
    docker exec af-hq claude auth status >/dev/null 2>&1 || stop "Claude isn't connected yet. Run this again, or: $dir/repo/lactory login"
  fi
  say "✓ Claude is connected"
  printf '\n  Ready: http://localhost:%s\n\n' "$port"
  if [ -n "$mac" ]; then say "Work pauses while your Mac sleeps."; open "http://localhost:$port" || true
  elif command -v xdg-open >/dev/null; then xdg-open "http://localhost:$port" >/dev/null 2>&1 || true; fi
}
main "$@"
