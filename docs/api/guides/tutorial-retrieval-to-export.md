# Tutorial: from a spectrum to an export

This tutorial follows the main use case of the platform (UC-1 and UC-2 of the business analysis): a researcher
retrieves the atmospheric parameters of one transit spectrum and shares the result; a curator exports it with its
provenance. It takes about 15 minutes.

You need the sandbox from [Getting started](getting-started.md). The same steps are in three runnable scripts:
[`examples/tutorial.sh`](../examples/tutorial.sh) (curl), [`examples/tutorial.mjs`](../examples/tutorial.mjs)
(Node.js, no packages) and [`examples/tutorial.py`](../examples/tutorial.py) (Python, standard library only).

![Sequence of the tutorial](diagrams/sequence-tutorial.png)

*Source: [diagrams/sequence-tutorial.mmd](diagrams/sequence-tutorial.mmd)*

The answers below are real answers of the sandbox (27 November 2026; the fields of version 2.0.0 added from the answers
of 2 January 2027), recorded by the capture script
([`examples/captured`](../examples/captured)), which uploads files of its own (`example-<time>.csv`). IDs, times and
file names differ on your machine. Long values are cut with `…`.

## Step 1. Sign in as a researcher

```bash
BASE=http://localhost:8080
curl -X POST $BASE/api/identity/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"tom.novak@example.org","password":"Test-password-1"}'
```

```json
{"accessToken":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>","expiresIn":3600}
```

```bash
TOKEN='<accessToken>'
```

If the e-mail or password is wrong, the answer is `401` with `"E-mail or password is not correct"`; it never says
which of the two is wrong.

## Step 2. Choose a model version

Only model versions that are active, passed their calibration report and retrieve atmospheric parameters (stage 2)
may be used; `usable=true` lists exactly these:

```bash
curl "$BASE/api/catalog/model-versions?usable=true" -H "Authorization: Bearer $TOKEN"
```

```json
[{"id":"00000000-0000-4000-8000-000000000211","model":"surrogate","stage":2,"version":"0.1.0","status":"active",
  "calibrationPassed":true,"trainedOn":{"code":"abc","name":"Atmospheric Big Challenge (ABC) database",
  "licence":{"code":"CC-BY-4.0",…},"derivedExportAllowed":true,…},"parameters":[…]}]
```

```bash
MODEL=00000000-0000-4000-8000-000000000211
```

`trainedOn.derivedExportAllowed` already tells you whether results of this model may be exported later (step 8).

## Step 3. Prepare the file

The file must match the active wavelength grid:

```bash
curl $BASE/api/retrieval/grid -H "Authorization: Bearer $TOKEN"
```

```json
{"code":"demo-8","bins":[{"binIndex":0,"wavelengthUm":1},{"binIndex":1,"wavelengthUm":1.9}, … ,
 {"binIndex":7,"wavelengthUm":7.3}],"maxFileBytes":1048576}
```

Rules of the CSV file (checked before anything is stored):

- a header row with the columns `wavelength_um`, `depth`, `depth_err` (any order, letter case ignored);
- one row per bin of the grid, the wavelength within 0.001 µm of the bin centre;
- `depth` is the transit depth as a fraction (0.0145, not 1.45 %), between 0 and 1;
- `depth_err` is the 1σ uncertainty, greater than 0;
- at most 1 MB, file name ending in `.csv`.

[`examples/spectrum-example.csv`](../examples/spectrum-example.csv) follows these rules:

```csv
wavelength_um,depth,depth_err
1.0,0.014520,0.00004
1.9,0.014610,0.00004
…
7.3,0.014620,0.00004
```

## Step 4. Upload the spectrum

Say where the spectrum comes from (`source`) and how it was made (`reductionPipeline`); both are required, because they
go into the provenance of every result. `targetName` is optional; curators can search by it.

```bash
curl -X POST $BASE/api/retrieval/spectra -H "Authorization: Bearer $TOKEN" \
  -F "source=Simulation, API example" -F "reductionPipeline=none: forward model" -F "targetName=Example planet b" \
  -F "file=@docs/api/examples/spectrum-example.csv"
```

```json
{"id":"4cc2d043-2e01-41b3-9b1f-5f376875dcc4","fileName":"example-20261127050350.csv",
 "checksumSha256":"ef778e49…","grid":"demo-8","bins":8,"uploadedAt":"2026-11-27T05:04:05.525Z",
 "source":"Simulation, API example","reductionPipeline":"none: forward model","targetName":"Example planet b"}
```

```bash
SPECTRUM=<id>
```

What can go wrong here:

| Answer | Meaning | What to do |
|---|---|---|
| `400` `"Enter the source of the spectrum (1 to 200 characters)"` | `source` or `reductionPipeline` is missing or too long | Send both fields |
| `422` `"The column depth_err is missing. The file needs wavelength_um, depth, depth_err."` | The file breaks a rule; the message names it | Fix the file and upload again |
| `409` `"You have already uploaded this file (spectrum …)."` | You uploaded the same file before (same SHA-256) | Use the spectrum ID from the message, or find it in `GET /api/retrieval/spectra` by `checksumSha256` |
| `413` `"File too large"` (seen by hand, not recorded) | Larger than 2 MB (between 1 and 2 MB the answer is the 422 above) | Use a file of up to 1 MB |
| `403` `"This action needs the role: researcher"` | You signed in as a curator or administrator | Sign in as a researcher |

## Step 5. Start the retrieval

```bash
curl -X POST $BASE/api/retrieval/jobs -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"spectrumId\":\"$SPECTRUM\",\"modelVersionId\":\"$MODEL\"}"
```

```json
{"id":"a09d599f-1048-4e4e-8ab9-a84c1d35325d","spectrumId":"4cc2d043-…","modelVersionId":"00000000-…-000000000211",
 "status":"queued","submittedAt":"2026-11-27T05:04:08.637Z"}
```

The answer comes at once; the model runs in the background. Sending the same request again is safe: you get the same
job back, and a job that failed is queued again ([Idempotency](idempotency.md)).

## Step 6. Wait for the job

Poll the job once a second until its status is `succeeded` or `failed`:

```bash
JOB=<id>
curl $BASE/api/retrieval/jobs/$JOB -H "Authorization: Bearer $TOKEN"
```

```json
{"id":"a09d599f-…","spectrumId":"4cc2d043-…","modelVersionId":"00000000-…-000000000211","status":"succeeded",
 "submittedAt":"2026-11-27T05:04:08.637Z","startedAt":"2026-11-27T05:04:08.645Z","finishedAt":"2026-11-27T05:04:08.696Z"}
```

A failed job has `error` with the reason. Do not poll faster than once a second: the gateway allows 120 requests per
minute per user ([Rate limits](rate-limits.md)).

## Step 7. Read the result and share it

The result is in your list of results, newest first:

```bash
curl "$BASE/api/registry/results?limit=5" -H "Authorization: Bearer $TOKEN"
```

Pick the item whose `jobId` is your job, then read it:

```json
{"id":"e397ba15-e46e-48e6-88af-610e815feaaa","jobId":"a09d599f-…","isInDistribution":true,
 "oodScore":0.8,"oodThreshold":3,"visibility":"private",
 "parameters":[{"parameterId":1,"median":1199.1,"ci68Low":1109.1,"ci68High":1289.1,"ci95Low":1019.1,"ci95High":1379.1},…],
 "provenance":{"spectrumSha256":"ef778e49…","spectrumSource":"Simulation, API example","reductionPipeline":"none: forward model",
   "targetName":"Example planet b","modelArtifactSha256":"4fa2901a…","datasetVersionId":"00000000-…-000000000111",
   "softwareVersion":"stub-0.1.0","activityStartedAt":"2026-11-27T05:04:08.645Z","activityEndedAt":"2026-11-27T05:04:08.660Z",
   "agentUserId":"00000000-…-000000000001","agentService":"retrieval-service"},…}
```

- `parameters`: median and the 68 % and 95 % credible intervals; names and units from `GET /api/catalog/parameters`.
- `isInDistribution: false` means the input is unusual for the model (`oodScore` above `oodThreshold`): run the
  full nested-sampling retrieval before you trust the values.
- `softwareVersion` starting with `stub-` marks placeholder values of the inference stub.

Share it with the registry, so curators can see it. **This cannot be undone**: from then on the database refuses any
change or deletion of the result.

```bash
RESULT=<id>
curl -X POST $BASE/api/registry/results/$RESULT/share -H "Authorization: Bearer $TOKEN"
```

The answer is the result with `"visibility":"shared"` and `sharedAt`.

## Step 8. Export it as a curator

Sign in as `anna.weber@example.org` (step 1) and keep that token in `CURATOR`. Find the result in the registry, by
the start of its ID, a public identifier or a spectrum checksum (`q`), or by the start of its target (`target`):

```bash
curl "$BASE/api/registry/registry/results?q=e397ba15" -H "Authorization: Bearer $CURATOR"
```

Export it. **The export also makes the result public**: anyone can then read it at `/public/<identifier>` of the web
interface or at `GET /api/registry/public/results/<identifier>`, without the researcher's ID. This cannot be undone.

```bash
curl -X POST $BASE/api/registry/exports -H "Authorization: Bearer $CURATOR" -H 'Content-Type: application/json' \
  -d "{\"resultIds\":[\"$RESULT\"],\"format\":\"csv\"}"
```

```json
{"id":"005fa809-ed8e-4c2e-83ed-d6a394e5e34f","included":["e397ba15-…"],"refused":[],"mediaType":"text/csv",
 "content":"result_id,public_identifier,parameter,median,ci68_low,ci68_high,ci95_low,ci95_high,in_distribution,method,model_version,calibration_report,training_dataset,licence,spectrum_sha256,model_sha256,run_ended_at,target,spectrum_source,reduction_pipeline\ne397ba15-…,exo.e397ba15-…,temperature,1199.1,1109.1,1289.1,1019.1,1379.1,true,model-derived (neural surrogate),surrogate 0.1.0,passed,Atmospheric Big Challenge (ABC) database,CC-BY-4.0,…"}
```

Save `content` as a file. The terms of the training data are checked for every result: a result produced by a model
trained on data that forbid derived exports would be in `refused` with the reason, and the rest would still be
exported. If any selected ID is unknown or private, nothing is exported and the answer is `404`, the same for both,
so a curator cannot discover private results.

## What you have built

A client that signs in, checks its input against the grid, starts a retrieval, waits for it, reads the result with
its reliability flag and provenance, shares it and exports it under the terms of the training data. For batches of up
to 1,000 spectra use `POST /api/retrieval/batches` instead of step 5 and follow `GET /api/retrieval/batches/{id}`.
