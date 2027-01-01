# Container image CVE scan (Trivy)

- **Date (UTC):** 2027-01-01T22:21:09Z
- **Commit:** `bfe9343da742`
- **Image version:** `0.1.0`
- **Scanner:** `ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36`
- **Policy:** `severity=HIGH,CRITICAL, exit-code=1, ignorefile=.trivyignore.yaml, ignore-unfixed=true`
- **Result:** Passed: 11, Failed: 0

## Summary

| Image | Result | Note |
|---|---|---|
| `exo/node-base:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/identity:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/catalog:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/retrieval:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/registry:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/analytics:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/inference:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/assistant:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/gateway:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/web:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |
| `exo/migrate:0.1.0` | PASS | 0 fixable HIGH,CRITICAL findings |

## Full scanner output

### `exo/node-base:0.1.0` (exit 0)

```text
2027-01-01T22:21:11Z	INFO	[vulndb] Need to update DB
2027-01-01T22:21:11Z	INFO	[vulndb] Downloading vulnerability DB...
2027-01-01T22:21:11Z	INFO	[vulndb] Downloading artifact...	repo="mirror.gcr.io/aquasec/trivy-db:2"
2027-01-01T22:21:53Z	INFO	[vulndb] Artifact successfully downloaded	repo="mirror.gcr.io/aquasec/trivy-db:2"
2027-01-01T22:21:53Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:21:53Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:21:53Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:21:53Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:21:56Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:21:56Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:21:56Z	INFO	Number of language-specific files	num=1
2027-01-01T22:21:56Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:21:56Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/identity:0.1.0` (exit 0)

```text
2027-01-01T22:21:57Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:21:57Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:21:57Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:21:57Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:21:59Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:21:59Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:21:59Z	INFO	Number of language-specific files	num=1
2027-01-01T22:21:59Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:21:59Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/catalog:0.1.0` (exit 0)

```text
2027-01-01T22:22:00Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:00Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:00Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:00Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:02Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:02Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:22:02Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:02Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:22:02Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/retrieval:0.1.0` (exit 0)

```text
2027-01-01T22:22:03Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:03Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:03Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:03Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:06Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:06Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:22:06Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:06Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:22:06Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/registry:0.1.0` (exit 0)

```text
2027-01-01T22:22:07Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:07Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:07Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:07Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:09Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:09Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:22:09Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:09Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:22:09Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/analytics:0.1.0` (exit 0)

```text
2027-01-01T22:22:10Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:10Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:10Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:10Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:13Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:13Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:22:13Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:13Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:22:13Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/inference:0.1.0` (exit 0)

```text
2027-01-01T22:22:14Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:14Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:14Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:14Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:17Z	INFO	[python] Licenses acquired from one or more METADATA files may be subject to additional terms. Use `--debug` flag to see all affected packages.
2027-01-01T22:22:17Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:17Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2027-01-01T22:22:17Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:17Z	INFO	[python-pkg] Detecting vulnerabilities...
2027-01-01T22:22:17Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/assistant:0.1.0` (exit 0)

```text
2027-01-01T22:22:18Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:18Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:18Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:18Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:23Z	INFO	[python] Licenses acquired from one or more METADATA files may be subject to additional terms. Use `--debug` flag to see all affected packages.
2027-01-01T22:22:23Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:23Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2027-01-01T22:22:23Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:23Z	INFO	[python-pkg] Detecting vulnerabilities...
2027-01-01T22:22:23Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/gateway:0.1.0` (exit 0)

```text
2027-01-01T22:22:24Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:24Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:24Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:24Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:26Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T22:22:26Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T22:22:26Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:26Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T22:22:26Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/web:0.1.0` (exit 0)

```text
2027-01-01T22:22:27Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:27Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:27Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:27Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:28Z	INFO	Detected OS	family="alpine" version="3.24.4"
2027-01-01T22:22:28Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.24" repository="3.24" pkg_num=21
2027-01-01T22:22:28Z	INFO	Number of language-specific files	num=0
```

### `exo/migrate:0.1.0` (exit 0)

```text
2027-01-01T22:22:29Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T22:22:29Z	INFO	[secret] Secret scanning is enabled
2027-01-01T22:22:29Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T22:22:29Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T22:22:30Z	INFO	Detected OS	family="alpine" version="3.25.1"
2027-01-01T22:22:30Z	WARN	This OS version is not on the EOL list	family="alpine" version="3.25"
2027-01-01T22:22:30Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.25" repository="" pkg_num=19
2027-01-01T22:22:30Z	INFO	Number of language-specific files	num=1
2027-01-01T22:22:30Z	INFO	[node-pkg] Detecting vulnerabilities...
```

