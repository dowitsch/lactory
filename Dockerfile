# agent-factory runtime image — the HQ (Chief Janitor) and every factory console run from this one image.
# Built locally by `./af up` with YOUR uid/gid/home baked in, so files the agents write are owned by you and
# same-path bind mounts work for the Docker daemon (docker-outside-of-docker: dev stacks, previews, ships).
FROM node:22-trixie-slim

ARG AF_UID=1000
ARG AF_GID=1000
ARG AF_USER=af
ARG AF_HOME_DIR=/home/af

# Everything the agents and scripts call on a "host": git, make, jq, curl, ssh, ps/pgrep, rsync, openssl, python3 …
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg git make jq openssh-client procps psmisc rsync less unzip xz-utils \
      python3 openssl tini sqlite3 iproute2 lsof file tzdata bash-completion ripgrep \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin docker-buildx-plugin \
 && rm -rf /var/lib/apt/lists/*

# Claude Code (fallback when your home has no ~/.local/bin/claude; a native install in your home wins via PATH).
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

# You, inside the container: same uid/gid/home path as on the host (ssh, git and Claude Code need a passwd entry).
RUN set -eux; \
    if getent passwd node >/dev/null; then userdel node; fi; \
    if getent group node >/dev/null; then groupdel node; fi; \
    getent group "$AF_GID" >/dev/null || groupadd -g "$AF_GID" "$AF_USER"; \
    getent passwd "$AF_UID" >/dev/null || useradd -u "$AF_UID" -g "$AF_GID" -M -d "$AF_HOME_DIR" -s /bin/bash "$AF_USER"

COPY docker/entrypoint.sh /usr/local/bin/af-entry
RUN chmod 0755 /usr/local/bin/af-entry
ENV TINI_SUBREAPER=1 AF_RUNTIME=docker
USER ${AF_UID}:${AF_GID}
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "/usr/local/bin/af-entry"]
CMD ["node", "--version"]
