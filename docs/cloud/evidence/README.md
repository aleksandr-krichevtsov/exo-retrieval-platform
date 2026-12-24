# Evidence of the cloud deployment

Files of the deployment on Azure (19 December 2026, and the measurement of 24 December 2026); what each one shows and the command that made it are listed in [../README.md](../README.md#evidence). Subscription and tenant identifiers, object IDs, e-mail addresses and tokens are redacted before saving; nothing is added before it exists.

One file is not from that deployment: [inference-threads-2026-12-22.txt](inference-threads-2026-12-22.txt) is a local measurement of one surrogate prediction with 1 and 2 OpenBLAS threads under a CPU quota (`scripts/bench-inference-threads.py`), the reason `services/inference/Dockerfile` pins the maths libraries to one thread. It does not show how the platform behaves in Azure.
