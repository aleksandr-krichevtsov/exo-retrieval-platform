# Container metrics, 2027-01-02

Produced by `node scripts/container-metrics.mjs --baseline b3ccb14 --yes-prune --e2e` at commit `bfe9343da742` (tag `predefense-freeze-2`), image version `0.1.0`.
Host: Docker 29.1.3, Compose 2.40.3-desktop.1, Docker Desktop on the student's Windows computer, Node v24.20.0. The run ended at 22:21 UTC on 1 January (time of its build log), which is 2 January local time.
Idle time before the memory measurement: 60 s, after the end-to-end run. Isolated Compose project `exo-metrics`, test overlay (database in memory).

**How this file was made:** every measurement ended, but the script could not write its report (`EPERM`, Windows refused to open the report file of the same UTC date; the cause is not known). The table holds the values that the script printed, taken from the console output of this run; nothing was measured again or changed. There is no JSON file of this run.

| Section | Measurement | Value | Result | Note |
|---|---|---|---|---|
| baseline | cold build of the layout at b3ccb14 | 71.0 s | PASS |  |
| baseline | size of exo-baseline-identity | 98.9 MiB content, uncompressed 345.5 MiB | PASS | 12 layers, user "node" |
| baseline | size of exo-baseline-inference | 52.9 MiB content, uncompressed 150.7 MiB | PASS | 8 layers, user "nobody" |
| baseline | size of exo-baseline-catalog | 98.9 MiB content, uncompressed 345.5 MiB | PASS | 12 layers, user "node" |
| baseline | size of exo-baseline-registry | 98.9 MiB content, uncompressed 345.6 MiB | PASS | 12 layers, user "node" |
| baseline | size of exo-baseline-migrate | 64.4 MiB content, uncompressed 179.3 MiB | PASS | 8 layers, user "root" |
| baseline | size of exo-baseline-gateway | 98.9 MiB content, uncompressed 345.4 MiB | PASS | 12 layers, user "node" |
| baseline | size of exo-baseline-retrieval | 98.9 MiB content, uncompressed 345.6 MiB | PASS | 12 layers, user "node" |
| baseline | size of exo-baseline-web | 20.9 MiB content, uncompressed 48.3 MiB | PASS | 12 layers, user "101" |
| build | cold build of all images (--no-cache) | 82.4 s | PASS | build cache was emptied first |
| build | warm rebuild, nothing changed | 4.7 s | PASS |  |
| build | rebuild after a one-line change in the catalog service | 5.5 s | PASS | dependency layers come from the cache; only the compile and the last layers are rebuilt |
| size | exo/node-base:0.1.0 | 101.0 MiB content, uncompressed 332.6 MiB, disk 542MB, 16 layers | PASS | limit 1024 MiB |
| size | exo/node-base:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/identity:0.1.0 | 101.1 MiB content, uncompressed 333.1 MiB, disk 543MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/identity:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/catalog:0.1.0 | 101.1 MiB content, uncompressed 333.0 MiB, disk 543MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/catalog:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/retrieval:0.1.0 | 101.1 MiB content, uncompressed 333.2 MiB, disk 544MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/retrieval:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/registry:0.1.0 | 101.1 MiB content, uncompressed 333.2 MiB, disk 543MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/registry:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/analytics:0.1.0 | 101.1 MiB content, uncompressed 333.2 MiB, disk 544MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/analytics:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/inference:0.1.0 | 88.3 MiB content, uncompressed 235.5 MiB, disk 363MB, 8 layers | PASS | limit 1024 MiB |
| size | exo/inference:0.1.0 user / version label | 65534:65534 / 0.1.0 | PASS |  |
| size | exo/assistant:0.1.0 | 126.4 MiB content, uncompressed 385.7 MiB, disk 566MB, 9 layers | PASS | limit 1024 MiB |
| size | exo/assistant:0.1.0 user / version label | 65534:65534 / 0.1.0 | PASS |  |
| size | exo/gateway:0.1.0 | 101.1 MiB content, uncompressed 333.0 MiB, disk 543MB, 22 layers | PASS | limit 1024 MiB |
| size | exo/gateway:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | exo/web:0.1.0 | 10.8 MiB content, uncompressed 15.6 MiB, disk 37.8MB, 13 layers | PASS | limit 500 MiB |
| size | exo/web:0.1.0 user / version label | 101:101 / 0.1.0 | PASS |  |
| size | exo/migrate:0.1.0 | 61.9 MiB content, uncompressed 153.5 MiB, disk 257MB, 12 layers | PASS | limit 1024 MiB |
| size | exo/migrate:0.1.0 user / version label | 1000:1000 / 0.1.0 | PASS |  |
| size | sum of all image sizes, before -> after (shared layers counted per image) | 632.6 -> 894.1 MiB content (2105.8 -> 2789.0 MiB uncompressed) | PASS |  |
| startup | cold start to "all services healthy" (db, migrations, everything else) | 41.2 s | PASS | db 6.4 s, migrate 2.0 s, test data 2.0 s, rest 30.8 s |
| startup | every running container is healthy | 13 healthy, 0 not | PASS |  |
| e2e | scripts/e2e.sh against the measured stack | Passed: 37   Failed: 0 | PASS |  |
| memory | web-1 after 60 s idle (after e2e traffic) | 13.1 MiB of 64 MiB limit, CPU 0.00% | PASS | must stay below 90% of the limit |
| memory | gateway-1 after 60 s idle (after e2e traffic) | 64.6 MiB of 384 MiB limit, CPU 9.83% | PASS | must stay below 90% of the limit |
| memory | registry-1 after 60 s idle (after e2e traffic) | 73.7 MiB of 384 MiB limit, CPU 1.25% | PASS | must stay below 90% of the limit |
| memory | retrieval-1 after 60 s idle (after e2e traffic) | 74.6 MiB of 384 MiB limit, CPU 1.33% | PASS | must stay below 90% of the limit |
| memory | analytics-1 after 60 s idle (after e2e traffic) | 67.1 MiB of 384 MiB limit, CPU 0.80% | PASS | must stay below 90% of the limit |
| memory | inference-1 after 60 s idle (after e2e traffic) | 42.7 MiB of 256 MiB limit, CPU 0.24% | PASS | must stay below 90% of the limit |
| memory | identity-1 after 60 s idle (after e2e traffic) | 69.8 MiB of 512 MiB limit, CPU 0.84% | PASS | must stay below 90% of the limit |
| memory | redis-1 after 60 s idle (after e2e traffic) | 6.8 MiB of 128 MiB limit, CPU 0.36% | PASS | must stay below 90% of the limit |
| memory | catalog-1 after 60 s idle (after e2e traffic) | 67.6 MiB of 384 MiB limit, CPU 0.88% | PASS | must stay below 90% of the limit |
| memory | assistant-1 after 60 s idle (after e2e traffic) | 146.5 MiB of 384 MiB limit, CPU 0.27% | PASS | must stay below 90% of the limit |
| memory | rabbitmq-1 after 60 s idle (after e2e traffic) | 150.4 MiB of 768 MiB limit, CPU 0.36% | PASS | must stay below 90% of the limit |
| memory | mailpit-1 after 60 s idle (after e2e traffic) | 16.3 MiB of 128 MiB limit, CPU 0.00% | PASS | must stay below 90% of the limit |
| memory | db-1 after 60 s idle (after e2e traffic) | 101.9 MiB of 512 MiB limit, CPU 0.52% | PASS | must stay below 90% of the limit |
| memory | sum over all running containers | 895 MiB | PASS |  |
| audit | analytics | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | assistant | memory limit 384 MiB, cpus 0.5, user 65534:65534, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | catalog | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | db | memory limit 512 MiB, cpus 1, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | gateway | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | identity | memory limit 512 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | inference | memory limit 256 MiB, cpus 0.5, user 65534:65534, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | mailpit | memory limit 128 MiB, cpus 0.25, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | rabbitmq | memory limit 768 MiB, cpus 1, user image default, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| audit | redis | memory limit 128 MiB, cpus 0.5, user 999:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | registry | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | retrieval | memory limit 384 MiB, cpus 0.5, user 1000:1000, read-only true, health healthy | PASS | limits applied by the engine, not privileged |
| audit | web | memory limit 64 MiB, cpus 0.25, user 101:101, read-only false, health healthy | PASS | limits applied by the engine, not privileged |
| stop | analytics exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | assistant exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | catalog exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | db exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | gateway exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | identity exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | inference exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | mailpit exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | rabbitmq exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | redis exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | registry exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | retrieval exit code after "docker compose stop" | 143 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | web exit code after "docker compose stop" | 0 | PASS | 0 or 143 = shut down on SIGTERM; 137 = killed after the grace period |
| stop | time to stop the whole stack | 5.6 s | PASS |  |

Passed: 79  Failed: 0
