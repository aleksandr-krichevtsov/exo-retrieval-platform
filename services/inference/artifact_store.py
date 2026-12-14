"""Fetches the model bundle from object storage (Azure Blob Storage) when the deployment asks for it.

Why: in the cloud the weights of the surrogate are an artifact of the model registry, kept in a private storage account
next to the platform, and not only bytes baked into the container image. The service therefore starts like this:

    MODEL_URL=https://<account>.blob.core.windows.net/models/surrogate-abc-v1.npz
    MODEL_SHA256=<64 hex characters>       # mandatory with MODEL_URL: the downloaded bytes are accepted only if they match

    1. a token for https://storage.azure.com/ is requested from the managed identity of the container app
       (IDENTITY_ENDPOINT / IDENTITY_HEADER, the REST endpoint of Azure Container Apps; no key and no password exist);
    2. the blob is downloaded over HTTPS with that token, into a temporary file in the model directory;
    3. SHA-256 of the file is compared with MODEL_SHA256 (constant time); only then is it moved into place;
    4. MODEL_PATH is pointed at the downloaded file.

Without MODEL_URL nothing happens and the bundle baked into the image (or MODEL_PATH) is used: local runs, Docker
Compose and CI do not need a cloud. Standard library only. Any failure raises ModelFetchError and the service does not
start (fail closed): the platform restarts the replica and the problem is visible in the logs.
"""
import hashlib
import hmac
import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

STORAGE_RESOURCE = "https://storage.azure.com/"
TOKEN_API_VERSION = "2019-08-01"
BLOB_API_VERSION = "2021-08-06"
MAX_BYTES = 256 * 1024 * 1024
CHUNK = 1024 * 1024
SHA256_HEX = re.compile(r"^[0-9a-f]{64}$")
# The bearer token is sent only to the storage service of Azure (a mistyped URL must not leak it).
ALLOWED_HOST_SUFFIXES = (".blob.core.windows.net",)


class ModelFetchError(RuntimeError):
    """The model bundle could not be fetched or is not the pinned one."""


def check_url(url, allowed_suffixes=ALLOWED_HOST_SUFFIXES):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ModelFetchError("MODEL_URL must be an https URL")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ModelFetchError("MODEL_URL must not contain credentials, a query string or a fragment")
    if allowed_suffixes and not parsed.hostname.lower().endswith(allowed_suffixes):
        raise ModelFetchError(f"MODEL_URL host must end with one of {', '.join(allowed_suffixes)}")
    return parsed


def managed_identity_token(env=None, opener=urllib.request.urlopen, timeout=10):
    """Access token of the managed identity of this container app for Azure Storage."""
    env = os.environ if env is None else env
    endpoint, header = env.get("IDENTITY_ENDPOINT"), env.get("IDENTITY_HEADER")
    if not endpoint or not header:
        raise ModelFetchError("IDENTITY_ENDPOINT / IDENTITY_HEADER are not set: this is not an Azure Container Apps "
                              "replica with a managed identity")
    if "://" not in endpoint:
        endpoint = "http://" + endpoint
    query = {"resource": STORAGE_RESOURCE, "api-version": TOKEN_API_VERSION}
    client_id = env.get("AZURE_CLIENT_ID")  # needed for a user-assigned identity
    if client_id:
        query["client_id"] = client_id
    request = urllib.request.Request(endpoint + "?" + urllib.parse.urlencode(query), headers={"X-IDENTITY-HEADER": header})
    try:
        with opener(request, timeout=timeout) as response:
            token = json.loads(response.read().decode("utf-8")).get("access_token")
    except (OSError, ValueError) as error:  # URLError and HTTPError are OSError
        raise ModelFetchError(f"cannot get a token from the managed identity endpoint: {type(error).__name__}") from error
    if not token:
        raise ModelFetchError("the managed identity endpoint answered without an access_token")
    return token


def download_verified(url, dest, expected_sha256, token, opener=urllib.request.urlopen, max_bytes=MAX_BYTES, timeout=60):
    """Downloads url into dest (atomically) only if the bytes have the SHA-256 expected_sha256. Returns the digest."""
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "x-ms-version": BLOB_API_VERSION})
    directory = os.path.dirname(os.path.abspath(dest))
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".model-", suffix=".part")
    digest = hashlib.sha256()
    size = 0
    try:
        with os.fdopen(fd, "wb") as out, opener(request, timeout=timeout) as response:
            while True:
                chunk = response.read(CHUNK)
                if not chunk:
                    break
                size += len(chunk)
                if size > max_bytes:
                    raise ModelFetchError(f"the model is larger than {max_bytes} bytes; refusing to continue")
                digest.update(chunk)
                out.write(chunk)
        actual = digest.hexdigest()
        if not hmac.compare_digest(actual, expected_sha256):
            raise ModelFetchError(f"downloaded model has SHA-256 {actual}, but MODEL_SHA256 pins {expected_sha256}")
        os.replace(tmp, dest)
        return actual
    except urllib.error.HTTPError as error:
        raise ModelFetchError(f"storage answered HTTP {error.code} for the model") from error
    except OSError as error:
        raise ModelFetchError(f"cannot download the model: {type(error).__name__}") from error
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def resolve_model_path(env=None, token_provider=managed_identity_token, opener=urllib.request.urlopen,
                       attempts=3, pause=2.0, sleep=time.sleep, log=lambda level, message: None):
    """The path of the model bundle to load: a downloaded copy when MODEL_URL is set, else MODEL_PATH (or None)."""
    env = os.environ if env is None else env
    url = (env.get("MODEL_URL") or "").strip()
    if not url:
        return env.get("MODEL_PATH") or None
    pin = (env.get("MODEL_SHA256") or "").strip()
    if not SHA256_HEX.match(pin):
        raise ModelFetchError("MODEL_URL needs MODEL_SHA256 (64 lowercase hexadecimal characters): a downloaded model "
                              "is never loaded without a pin")
    check_url(url)
    dest = env.get("MODEL_PATH") or os.path.join(tempfile.gettempdir(), "exo-model", os.path.basename(urllib.parse.urlsplit(url).path))
    last = None
    for attempt in range(1, attempts + 1):
        try:
            token = token_provider(env)
            digest = download_verified(url, dest, pin, token, opener=opener)
            log("info", f"model bundle downloaded from object storage and verified (sha256 {digest[:12]}…, attempt {attempt})")
            return dest
        except ModelFetchError as error:
            last = error
            if "SHA-256" in str(error):  # a wrong file does not become right by retrying
                break
            log("warning", f"model download attempt {attempt}/{attempts} failed: {error}")
            if attempt < attempts:
                sleep(pause * attempt)
    raise last
