# Mac test results

Status: **overnight sleep test pending** · MacBook, Apple silicon, 12 CPUs, macOS 15.6.1 · 2026-12-30

The full factory ran on **Colima 0.10.3** (own VM, 4 CPUs, 8 GB) because Docker Desktop on this Mac also serves the
homelab worker. On Docker Desktop 4.37.2 only the network probe ran.

## Answers to the spec's questions

1. **Can everything reach each other?** Yes with `shared`. Probe results:

   | | `shared` | `host` (today) |
   |---|---|---|
   | Docker Desktop, default settings | 6/6 | 4/6: the Mac can't open HQ |
   | Colima | 6/6 | 6/6 |

2. **Is OrbStack simpler?** Not tested.
3. **Files and speed:** no foreign-owned files. `make ci` took 23 s the first time, 9 s the second.
4. **Memory:** about 2 GB in use in the VM with app, Preview and Live idle. Peak during builds: not measured.
5. **Claude sign-in:** works in the container and survives an HQ restart.
6. **After a night asleep:** pending.

## Timings

| Step | Time |
|---|---|
| HQ start, including image build | 68 s |
| Create app, all checks green | 208 s |
| First Live deploy | 66 s |
| Request to waiting preview (one-line change) | about 4 min |
| Approve to Live (measured on the re-ship) | 27 s |

These add up to about 10 minutes, without installing Docker, signing in or human time. The 30-minute target looks
realistic for a tiny first card. Free disk fell by about 8 GB, including Colima. The change cost about $1.25 at API prices.

## Bugs found

| Problem | State |
|---|---|
| `af` failed on stock macOS bash and without `getent` | fixed, tested |
| **A failed merge was reported as "Shipped"**, on any machine without a git identity | fixed, tested, re-shipped successfully |
| App, Vite, Mailpit dashboard and previews listen on the whole network | worked around in the spike; plan 2 |
| Each deploy prunes dangling Docker images machine-wide | removed in the spike; plan 2 |
| Docker's socket group differs (Docker Desktop 0 assumed, Colima 991) | set by hand; plan 2 must detect it from inside a container |
| `af new` prints a console link (`:4301`) that `shared` doesn't publish | plan 2: link to HQ |
| `shared` forwards slot 1's ports only | plan 2: forward every slot |

## Recommendation

- Use **`shared` on macOS**; keep `host` on Linux, so existing installs don't change.
- Installer warnings, provisional: 8 GB for Docker and 20 GB free disk.
- Before release: a full factory run on Docker Desktop, and one on a clean Mac.
