## Deployment {#sec:deployment}

The platform has been running in Azure since 19 December 2026; the project page aleksandr-krichevtsov.github.io/exo-retrieval-platform leads to its address. The same images run on the author's computer and in Azure.

The first installation takes about an hour. A script run by the author creates the secret store, the storage and the identities; the pipeline then creates the network, the database and the applications and checks the public address. Every later release repeats only the second part (@@sec:adr-cicd). An archive can also run it on its own computer, by default with a test model. @@app:guide explains its use.

The platform stays on until the final defence. A starting credit covers the cost until about 17 January; afterwards the author pays. On 20 and 21 December, a day cost about 2.60 US dollars. For NFR-5, a workflow on GitHub calls the public address from 9 January on. GitHub starts it rarely (7 times in 37 hours instead of 74), so the result will be the share of successful checks, not of time.
