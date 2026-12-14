import hashlib
import http.server
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.error

import artifact_store as store
from artifact_store import ModelFetchError

BLOB = b"model-bytes-" * 5000
PIN = hashlib.sha256(BLOB).hexdigest()
URL = "https://exoacct.blob.core.windows.net/models/surrogate-abc-v1.npz"


def read_bytes(path):
    with open(path, "rb") as handle:
        return handle.read()


def write_bytes(path, data):
    with open(path, "wb") as handle:
        handle.write(data)


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False


def fake_opener(blob=BLOB, seen=None, fail_times=0):
    state = {"calls": 0}

    def opener(request, timeout=None):
        state["calls"] += 1
        if seen is not None:
            seen.append(request)
        if state["calls"] <= fail_times:
            raise urllib.error.URLError("temporary")
        return FakeResponse(blob)

    opener.state = state
    return opener


class CheckUrlTest(unittest.TestCase):
    def test_accepts_the_blob_endpoint_of_a_storage_account(self):
        self.assertEqual(store.check_url(URL).hostname, "exoacct.blob.core.windows.net")

    def test_refuses_other_hosts_plain_http_credentials_and_queries(self):
        for bad in ("http://exoacct.blob.core.windows.net/m/x.npz", "https://evil.example.org/m/x.npz",
                    "https://exoacct.blob.core.windows.net.evil.org/m/x.npz", "https://u:p@exoacct.blob.core.windows.net/m/x",
                    "https://exoacct.blob.core.windows.net/m/x.npz?sig=abc", "file:///etc/passwd", "https:///x"):
            with self.assertRaises(ModelFetchError, msg=bad):
                store.check_url(bad)


class TokenTest(unittest.TestCase):
    ENV = {"IDENTITY_ENDPOINT": "http://localhost:42356/msi/token", "IDENTITY_HEADER": "secret-header", "AZURE_CLIENT_ID": "cid-1"}

    def test_requests_a_storage_token_with_the_identity_header_and_client_id(self):
        seen = []
        token = store.managed_identity_token(self.ENV, opener=fake_opener(json.dumps({"access_token": "tok"}).encode(), seen))
        self.assertEqual(token, "tok")
        request = seen[0]
        self.assertIn("resource=https%3A%2F%2Fstorage.azure.com%2F", request.full_url)
        self.assertIn("client_id=cid-1", request.full_url)
        self.assertIn("api-version=2019-08-01", request.full_url)
        self.assertEqual(request.get_header("X-identity-header"), "secret-header")

    def test_missing_environment_and_empty_answers_are_errors(self):
        with self.assertRaises(ModelFetchError):
            store.managed_identity_token({})
        with self.assertRaises(ModelFetchError):
            store.managed_identity_token(self.ENV, opener=fake_opener(b"{}"))
        with self.assertRaises(ModelFetchError):
            store.managed_identity_token(self.ENV, opener=fake_opener(b"not json"))

    def test_endpoint_without_scheme_gets_http(self):
        seen = []
        env = dict(self.ENV, IDENTITY_ENDPOINT="localhost:42356/msi/token")
        store.managed_identity_token(env, opener=fake_opener(b'{"access_token":"t"}', seen))
        self.assertTrue(seen[0].full_url.startswith("http://localhost:42356/msi/token?"))


class DownloadTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = self._tmp.name
        self.dest = os.path.join(self.dir, "m.npz")

    def test_good_download_is_moved_into_place_and_sends_the_bearer_token(self):
        seen = []
        digest = store.download_verified(URL, self.dest, PIN, "tok", opener=fake_opener(seen=seen))
        self.assertEqual(digest, PIN)
        self.assertEqual(read_bytes(self.dest), BLOB)
        self.assertEqual(seen[0].get_header("Authorization"), "Bearer tok")
        self.assertEqual(os.listdir(self.dir), ["m.npz"])

    def test_wrong_bytes_are_never_put_in_place_and_leave_no_temporary_file(self):
        with self.assertRaisesRegex(ModelFetchError, "SHA-256"):
            store.download_verified(URL, self.dest, "0" * 64, "tok", opener=fake_opener())
        self.assertEqual(os.listdir(self.dir), [])

    def test_a_wrong_download_does_not_replace_a_good_file(self):
        write_bytes(self.dest, b"old")
        with self.assertRaises(ModelFetchError):
            store.download_verified(URL, self.dest, "0" * 64, "tok", opener=fake_opener())
        self.assertEqual(read_bytes(self.dest), b"old")

    def test_size_limit(self):
        with self.assertRaisesRegex(ModelFetchError, "larger"):
            store.download_verified(URL, self.dest, PIN, "tok", opener=fake_opener(), max_bytes=100)
        self.assertEqual(os.listdir(self.dir), [])

    def test_http_error_is_reported_with_its_status_only(self):
        def opener(request, timeout=None):
            raise urllib.error.HTTPError(URL, 403, "Forbidden", {}, None)
        with self.assertRaisesRegex(ModelFetchError, "HTTP 403"):
            store.download_verified(URL, self.dest, PIN, "tok", opener=opener)

    def test_real_http_server_streaming(self):
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(BLOB)))
                self.end_headers()
                self.wfile.write(BLOB)

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            self.assertEqual(store.download_verified(f"http://127.0.0.1:{server.server_port}/m", self.dest, PIN, "t"), PIN)
        finally:
            server.shutdown()
            server.server_close()


class ResolveTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = self._tmp.name
        self.env = {"MODEL_URL": URL, "MODEL_SHA256": PIN, "MODEL_PATH": os.path.join(self.dir, "m.npz")}
        self.token = lambda env: "tok"

    def test_without_model_url_the_baked_in_model_is_used(self):
        self.assertIsNone(store.resolve_model_path({}))
        self.assertEqual(store.resolve_model_path({"MODEL_PATH": "/app/x.npz"}), "/app/x.npz")

    def test_model_url_without_a_pin_is_refused_before_any_network_use(self):
        for pin in ("", "ABC", "0" * 63):
            env = dict(self.env, MODEL_SHA256=pin)
            called = []
            with self.assertRaisesRegex(ModelFetchError, "MODEL_SHA256"):
                store.resolve_model_path(env, token_provider=lambda e: called.append(1) or "t", opener=fake_opener())
            self.assertEqual(called, [])

    def test_downloads_and_returns_the_path(self):
        logs = []
        path = store.resolve_model_path(self.env, token_provider=self.token, opener=fake_opener(), log=lambda l, m: logs.append(m))
        self.assertEqual(path, self.env["MODEL_PATH"])
        self.assertTrue(any("verified" in m for m in logs))

    def test_transient_failures_are_retried_and_a_wrong_pin_is_not(self):
        opener = fake_opener(fail_times=2)
        sleeps = []
        self.assertEqual(store.resolve_model_path(self.env, self.token, opener, sleep=sleeps.append), self.env["MODEL_PATH"])
        self.assertEqual(opener.state["calls"], 3)
        self.assertEqual(sleeps, [2.0, 4.0])
        wrong = fake_opener()
        with self.assertRaisesRegex(ModelFetchError, "SHA-256"):
            store.resolve_model_path(dict(self.env, MODEL_SHA256="1" * 64), self.token, wrong, sleep=sleeps.append)
        self.assertEqual(wrong.state["calls"], 1)

    def test_gives_up_after_the_attempts(self):
        with self.assertRaises(ModelFetchError):
            store.resolve_model_path(self.env, self.token, fake_opener(fail_times=99), sleep=lambda s: None)

    def test_default_destination_is_in_the_temp_directory(self):
        env = {"MODEL_URL": URL, "MODEL_SHA256": PIN}
        path = store.resolve_model_path(env, self.token, fake_opener())
        self.addCleanup(lambda: os.path.exists(path) and os.unlink(path))
        self.assertTrue(path.startswith(tempfile.gettempdir()) and path.endswith("surrogate-abc-v1.npz"))


if __name__ == "__main__":
    unittest.main()
