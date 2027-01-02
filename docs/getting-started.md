# Getting started

This guide takes you from nothing to a shipped first feature. There are two ways to install: on a **server** that runs day and night, or on **your own computer** to try it out.

## Before you start

| You need | Notes |
|---|---|
| Linux or macOS | Windows is not supported as a host. You can use the HQ from any browser. |
| Docker with Compose v2 | Linux: your user in the `docker` group. macOS: Docker Desktop or Colima. |
| A Claude subscription or API credits | Max is recommended. Agents run on your account. |
| git | To clone the repository. |
| About 20 GB of free disk | For images, dependencies and databases. |

Run everything as your normal user. `./lactory` refuses to run as root, because agents get the rights of the user who starts it.

## Install on a server

```bash
git clone https://github.com/dowitsch/lactory ~/lactory
cd ~/lactory
./lactory up
```

`./lactory up` does the following:

1. Checks that Docker and Compose answer.
2. Builds the image `lactory:latest` with your user id, group id and home path baked in. This takes about 2 minutes the first time.
3. On macOS, starts a small network container `af-net` (see [architecture](architecture.md#networking)).
4. Starts the HQ container `af-hq` and waits until it answers.
5. Starts every factory that was running before.

It prints the HQ's address: http://127.0.0.1:4300. Run it again at any time; it is idempotent.

### Log Claude Code in

```bash
./lactory token     # creates a 1-year token and saves it to ~/.lactory/claude-token
```

`./lactory token` runs `claude setup-token` inside the HQ container, then asks you to paste the token it printed. Use this for unattended work.

`./lactory login` runs the normal browser login instead. It expires after a few weeks, which is fine for trying things out.

Containers read the token when they start. After changing it, run `./lactory up && ./lactory restart --all`.

### Open the HQ

On the server itself: http://127.0.0.1:4300.

From another machine, tunnel it:

```bash
ssh -L 4300:127.0.0.1:4300 you@server
```

To reach it without a tunnel, put a reverse proxy with authentication in front. See [production.md](production.md#exposing-the-hq). The HQ has no login of its own.

### Optional: `lactory` on your PATH

```bash
./lactory install     # links ~/.local/bin/lactory to this checkout
```

## Install on your own computer

```bash
git clone https://github.com/dowitsch/lactory && bash lactory/install.sh
```

The installer:

1. Checks Docker, and on a Mac opens Docker Desktop and waits for it.
2. Puts everything into `~/LactoryHome` (change it with `AF_DIR=~/Other bash install.sh`): the code in `repo/`, state and factories next to it.
3. Switches the Chief Janitor's hourly run off, to go easy on your Claude plan. It still answers when you write to it.
4. Runs `./lactory up`, then Claude Code's sign-in.
5. Opens http://localhost:4300.

On your own computer, apps, previews and the Live version listen on `localhost` only. Work pauses while the computer sleeps.

Only one HQ can run per computer. If another checkout already runs one, the installer says where and stops.

## Create your first factory

> **What you get:** `lactory new` installs [the old kit](components/kit-features.md). The newer factory with the Design page ([Features](features.md)) can't be created with it yet.

In the HQ, click **New factory**. Give it a name, say who uses the app and for what, and pick a factory design:

- **Standard:** the full team.
- **Mini:** one builder with two engineers and a reviewer. Lighter on your Claude plan.

From the shell:

```bash
lactory new "Plant Diary" --pitch "Track watering and photos of our house plants, used on phones"
lactory new "Plant Diary" --design mini
```

Setup takes about 10 minutes and shows its steps:

1. Writes `~/factories/plant-diary/project.env`.
2. Builds the app's dev image.
3. Creates a Laravel app with the official installer (`laravel new --vue --pest --boost`).
4. Copies the kit on top: agents, hooks, console, scripts, Makefile, compose files.
5. Writes the app's `.env` with ports, PostgreSQL, Redis and Mailpit.
6. Creates the git repository and the console and janitor worktrees.
7. Runs `make setup`: containers, Composer, npm, migrations.
8. Starts the console container `af-plant-diary`.
9. Runs a baseline `make ci`.
10. On your own computer only: publishes a first Live version.

Every step can be repeated. If setup stops, run the same command again, or press **Try again** in the HQ.

## Ship your first feature

1. Open the factory in the HQ and go to the **Product** chat.

   ![Product chat with a request and the card it created](assets/screenshots/old-kit/product-chat.png)

2. Describe what you want. Product asks a few questions, writes the spec and adds cards.
3. The foreman picks the top card. Planning, building, CI and reviews happen without you. Watch it on the **Factory** page or in **Pulse**.
4. When the card reaches **Waiting**, it has a preview link. The seed login on every preview is `test@example.com` / `password`.
5. Open the card. Press **Approve & ship**, or **Send feedback** to send it back.

   ![Card panel with Approve and ship](assets/screenshots/old-kit/card-review.png)

6. The shipper merges the card, runs the tests on the merged result, deploys if production is configured and smoke-tests it. The card moves to **Done**.

If an agent needs a decision from you, such as a new dependency, it appears in the **Inbox** as a card with Approve and Reject:

![An approval request in the Builder's conversation](assets/screenshots/old-kit/approval-gate.png)

## Next steps

- Turn on **Full send** in Settings and finished cards ship without waiting for you.
- Add a production target: [production.md](production.md).
- See everything this factory can do: [components/kit-features.md](components/kit-features.md).
- Change the team: [components/factory-designer.md](components/factory-designer.md).
- Lend a second machine's CPU: [workers.md](workers.md).

## Setup problems

| Symptom | Fix |
|---|---|
| `cannot talk to Docker` | `sudo usermod -aG docker $USER`, then log out and in again. On macOS, open Docker Desktop. |
| `Docker Compose v2 is missing` | Install the `docker-compose-plugin` package, or update Docker Desktop. |
| `HQ did not come up` | The last 30 log lines are printed. Port 4300 may be taken: `AF_HQ_PORT=4310 ./lactory up`. |
| The HQ says Claude isn't connected | Run `./lactory token` or `./lactory login`, then reload the page. |
| `lactory new` stopped half-way | Run the same command again. It continues where it stopped. |
| The baseline `make ci` is red | The factory still starts. Its janitor takes the red run as its first job. |

More in [troubleshooting.md](troubleshooting.md).
