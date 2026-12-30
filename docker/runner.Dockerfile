# Runner for agent-factory remote workers: just what a factory's `make <step>` needs on the outside — make, bash, git and
# the Docker CLI (the step itself runs in the factory's own dev image, started through the mounted Docker socket).
# Built once on each worker, natively for its CPU (arm64 on Apple Silicon, amd64 on a PC).
FROM docker:27-cli
RUN apk add --no-cache bash make git grep sed gawk coreutils findutils util-linux diffutils jq nodejs curl \
 && git config --system --add safe.directory '*'
ENTRYPOINT []
