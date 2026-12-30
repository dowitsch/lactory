# shellcheck shell=bash
# What `lactory` needs to know about the host, on macOS and Linux. Sourced under `set -euo pipefail`; must run on bash 3.2
# (stock macOS), without getent or GNU stat. Each function prints one line and never fails.

# Your real home (snap's docker CLI rewrites $HOME to ~/snap/docker/<rev> for everything it runs, compose included)
af_home_dir() {
  local h=${AF_USER_HOME:-}
  [ -n "$h" ] || h=$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f6) || h=''
  printf '%s\n' "${h:-$HOME}"
}

# Group that may use the Docker socket, as containers see it. On macOS the socket lives in Docker's Linux VM as root:root.
af_docker_gid() {
  if [ "$(uname -s)" = Darwin ]; then echo 0; else stat -c %g "$1" 2>/dev/null || echo 0; fi
}

# State folder in $1: ~/.lactory, or ~/.agent-factory on machines set up before the rename. A stray new folder without a
# registry never hides the old one (same rule: lib/af-home.mjs)
af_state_dir() {
  if [ -e "$1/.agent-factory" ] && [ ! -e "$1/.lactory/projects.json" ]; then echo "$1/.agent-factory"; else echo "$1/.lactory"; fi
}

af_timezone() {
  local z=${TZ:-}
  if [ -z "$z" ] && [ "$(uname -s)" = Darwin ]; then
    z=$(readlink /etc/localtime 2>/dev/null) || z=''
    case "$z" in */zoneinfo/*) z=${z##*/zoneinfo/} ;; *) z='' ;; esac
  elif [ -z "$z" ]; then
    z=$(cat /etc/timezone 2>/dev/null || timedatectl show -p Timezone --value 2>/dev/null) || z=''
  fi
  printf '%s\n' "${z:-UTC}"
}
