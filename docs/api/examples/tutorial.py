"""
The integration tutorial (docs/api/guides/tutorial-retrieval-to-export.md) in Python, for scripts and notebooks:
sign in -> choose a model version -> upload a spectrum -> start a retrieval -> wait -> read the result -> share it ->
a curator exports it with its provenance.

    python3 tutorial.py [gateway URL, default http://localhost:8080]

Needs Python 3.8 or later and nothing else (standard library only), and the local stack with the test data
(docker compose, root README). Every run uploads a new file (the depths get a small random change), because one user
cannot upload the same file twice (409).
"""
import json
import random
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
PASSWORD = "Test-password-1"  # documented password of the invented test users, not a secret


def api(method, path, token=None, body=None, file=None, fields=None, retried=False):
    """One API call. Raises SystemExit with the API's error message, which says what went wrong."""
    headers = {}
    data = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    if file is not None:  # multipart/form-data: the text fields and the field "file"
        name, text = file
        boundary = uuid.uuid4().hex
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        text_fields = "".join(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n"
            for key, value in (fields or {}).items()
        )
        data = (
            f"{text_fields}--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
            f"Content-Type: text/csv\r\n\r\n{text}\r\n--{boundary}--\r\n"
        ).encode()
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        problem = json.loads(error.read() or b"{}")
        if error.code == 429 and not retried:  # rate limit: wait as the gateway asks, then try once more
            time.sleep(int(error.headers.get("Retry-After", "1")))
            return api(method, path, token, body, file, fields, retried=True)
        message = problem.get("message")
        message = "; ".join(message) if isinstance(message, list) else message
        raise SystemExit(f"{method} {path} -> {error.code}: {message} (correlation ID {problem.get('correlationId')})")


# 1. Sign in as a researcher.
researcher = api("POST", "/api/identity/auth/login", body={"email": "tom.novak@example.org", "password": PASSWORD})["accessToken"]
print("1. Signed in as a researcher")

# 2. Choose a model version that may be used, and read the grid the file must match.
model = api("GET", "/api/catalog/model-versions?usable=true", token=researcher)[0]
grid = api("GET", "/api/retrieval/grid", token=researcher)
print(f"2. Model {model['model']} {model['version']}; grid {grid['code']} with {len(grid['bins'])} bins")

# 3. Upload a spectrum: one row per bin of the grid. Its source and reduction pipeline are required, the target is not;
#    they go into the provenance of every result.
rows = [f"{b['wavelengthUm']},{0.0145 + random.random() * 1e-4:.7f},0.00004" for b in grid["bins"]]
spectrum = api("POST", "/api/retrieval/spectra", token=researcher,
               fields={"source": "Simulation, tutorial", "reductionPipeline": "none: forward model", "targetName": "Tutorial planet b"},
               file=("my-planet.csv", "\n".join(["wavelength_um,depth,depth_err", *rows]) + "\n"))
print(f"3. Uploaded spectrum {spectrum['id']} ({spectrum['bins']} bins)")

# 4. Start the retrieval. Repeating this call is safe: it returns the same job.
job = api("POST", "/api/retrieval/jobs", token=researcher, body={"spectrumId": spectrum["id"], "modelVersionId": model["id"]})
print(f"4. Job {job['id']} is {job['status']}")

# 5. Wait until the job has finished (poll once a second, at most one minute).
for _ in range(60):
    if job["status"] in ("succeeded", "failed"):
        break
    time.sleep(1)
    job = api("GET", f"/api/retrieval/jobs/{job['id']}", token=researcher)
if job["status"] != "succeeded":
    raise SystemExit(f"The job ended as {job['status']}: {job.get('error', 'no reason given')}")
print(f"5. Job {job['status']}")

# 6. Read the result: parameters with credible intervals, reliability flag, provenance.
page = api("GET", "/api/registry/results?limit=20", token=researcher)
result = next(r for r in page["items"] if r["jobId"] == job["id"])
names = {p["id"]: f"{p['name']} ({p['unit']})" for p in api("GET", "/api/catalog/parameters")}
flag = "in distribution" if result["isInDistribution"] else "UNUSUAL INPUT, check with nested sampling"
print(f"6. Result {result['id']}: {flag}")
for p in result["parameters"]:
    print(f"   {names[p['parameterId']]}: {p['median']}, 68 % {p['ci68Low']} to {p['ci68High']}")
if result["provenance"]["softwareVersion"].startswith("stub-"):
    print("   (placeholder values of the inference stub)")

# 7. Share it with the registry. This cannot be undone.
api("POST", f"/api/registry/results/{result['id']}/share", token=researcher)
print("7. Shared with the registry")

# 8. A curator exports it as CSV; results whose training data forbid export would be listed in "refused".
curator = api("POST", "/api/identity/auth/login", body={"email": "anna.weber@example.org", "password": PASSWORD})["accessToken"]
exported = api("POST", "/api/registry/exports", token=curator, body={"resultIds": [result["id"]], "format": "csv"})
print(f"8. Export {exported['id']}: {len(exported['included'])} included, {len(exported['refused'])} refused")
print(exported["content"])
