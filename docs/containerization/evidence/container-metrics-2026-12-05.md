# Container metrics, 2026-12-05

Produced by `node scripts/container-metrics.mjs` at commit `6d928a5339de`, image version `0.1.0`.
Host: Docker 29.1.3, Compose 2.40.3-desktop.1, Docker Desktop / x86_64 / 16 CPU / 7946301440 bytes RAM, Node v24.20.0.
Idle time before the memory measurement: 60 s, after the end-to-end run. Isolated Compose project `exo-metrics`, test overlay (database in memory).

| Section | Measurement | Value | Result | Note |
|---|---|---|---|---|
| baseline | cold build of the layout at b3ccb14 | 2.7 s | FAIL | target migrate: failed to solve: node:22-alpine: failed to resolve source metadata for docker.io/library/node:22-alpine: unexpected status from HEAD request to https://registry-1.docker.io/v2/library/node/manifests/22-alpine: 429 Too Many Requests |
| build | cold build of all images (--no-cache) | 65.6 s | PASS | build cache was emptied first |
| build | warm rebuild, nothing changed | 3.6 s | PASS |  |
| build | rebuild after a one-line change in the catalog service | 4.8 s | PASS | dependency layers come from the cache; only the compile and the last layers are rebuilt |
| size | exo/node-base:0.1.0 | 99.3 MiB, 15 layers | PASS | limit 1024 MiB |
| size | exo/node-base:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/identity:0.1.0 | 99.3 MiB, 21 layers | PASS | limit 1024 MiB |
| size | exo/identity:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/catalog:0.1.0 | 99.3 MiB, 21 layers | PASS | limit 1024 MiB |
| size | exo/catalog:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/retrieval:0.1.0 | 99.4 MiB, 21 layers | PASS | limit 1024 MiB |
| size | exo/retrieval:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/registry:0.1.0 | 99.3 MiB, 21 layers | PASS | limit 1024 MiB |
| size | exo/registry:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/inference:0.1.0 | 53.4 MiB, 7 layers | PASS | limit 1024 MiB |
| size | exo/inference:0.1.0 user / version label | 65534:65534 / 0.1.0 | PASS |  |
| size | exo/gateway:0.1.0 | 99.3 MiB, 21 layers | PASS | limit 1024 MiB |
| size | exo/gateway:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/web:0.1.0 | 20.9 MiB, 12 layers | PASS | limit 500 MiB |
| size | exo/web:0.1.0 user / version label | 101:101 / 0.1.0 | PASS |  |
| size | exo/migrate:0.1.0 | 61.6 MiB, 9 layers | PASS | limit 1024 MiB |
| size | exo/migrate:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| startup | cold start to "all services healthy" (db, migrations, everything else) | 43.1 s | PASS | db 6.1 s, migrate 7.0 s, rest 30.0 s |
| startup | every running container is healthy | 11 healthy, 0 not | PASS |  |
| e2e | scripts/e2e.sh against the measured stack | Passed: 13   Failed: 15 | FAIL |  |
| memory | web-1 after 60 s idle (after e2e traffic) | 13.5 MiB of 64 MiB limit, CPU 0.00% | PASS | must stay below 90% of the limit |
| memory | gateway-1 after 60 s idle (after e2e traffic) | 63.1 MiB of 384 MiB limit, CPU 0.53% | PASS | must stay below 90% of the limit |
| memory | registry-1 after 60 s idle (after e2e traffic) | 68.3 MiB of 384 MiB limit, CPU 0.95% | PASS | must stay below 90% of the limit |
| memory | retrieval-1 after 60 s idle (after e2e traffic) | 69.6 MiB of 384 MiB limit, CPU 0.94% | PASS | must stay below 90% of the limit |
| memory | inference-1 after 60 s idle (after e2e traffic) | 42.6 MiB of 256 MiB limit, CPU 0.20% | PASS | must stay below 90% of the limit |
| memory | catalog-1 after 60 s idle (after e2e traffic) | 68.9 MiB of 384 MiB limit, CPU 2.48% | PASS | must stay below 90% of the limit |
| memory | redis-1 after 60 s idle (after e2e traffic) | 3.5 MiB of 128 MiB limit, CPU 2.30% | PASS | must stay below 90% of the limit |
| memory | rabbitmq-1 after 60 s idle (after e2e traffic) | 130.1 MiB of 768 MiB limit, CPU 0.20% | PASS | must stay below 90% of the limit |
| memory | identity-1 after 60 s idle (after e2e traffic) | 74.7 MiB of 512 MiB limit, CPU 3.62% | PASS | must stay below 90% of the limit |
| memory | mailpit-1 after 60 s idle (after e2e traffic) | 5.9 MiB of 128 MiB limit, CPU 0.00% | PASS | must stay below 90% of the limit |
| memory | db-1 after 60 s idle (after e2e traffic) | 83.3 MiB of 512 MiB limit, CPU 0.35% | PASS | must stay below 90% of the limit |
| memory | sum over all running containers | 624 MiB | PASS |  |
| audit | catalog | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | db | memory limit 512 MiB, cpus 1, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | gateway | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | identity | memory limit 512 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | inference | memory limit 256 MiB, cpus 0.5, user 65534:65534, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | mailpit | memory limit 128 MiB, cpus 0.25, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | rabbitmq | memory limit 768 MiB, cpus 1, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | redis | memory limit 128 MiB, cpus 0.5, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | registry | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | retrieval | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | web | memory limit 64 MiB, cpus 0.25, user 101:101, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| stop | catalog exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | db exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | gateway exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | identity exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | inference exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | mailpit exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | rabbitmq exit code after "docker compose stop" | 137 | FAIL | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | redis exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | registry exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | retrieval exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | web exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | time to stop the whole stack | 4.5 s | PASS |  |

Passed: 57  Failed: 3
