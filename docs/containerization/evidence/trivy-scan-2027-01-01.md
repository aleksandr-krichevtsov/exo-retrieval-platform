# Container image CVE scan (Trivy)

- **Date (UTC):** 2027-01-01T18:50:44Z
- **Commit:** `0132053af95e`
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
2027-01-01T18:50:46Z	INFO	[vulndb] Need to update DB
2027-01-01T18:50:46Z	INFO	[vulndb] Downloading vulnerability DB...
2027-01-01T18:50:46Z	INFO	[vulndb] Downloading artifact...	repo="mirror.gcr.io/aquasec/trivy-db:2"
2027-01-01T18:51:17Z	INFO	[vulndb] Artifact successfully downloaded	repo="mirror.gcr.io/aquasec/trivy-db:2"
2027-01-01T18:51:17Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:17Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:17Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:17Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:20Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:20Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:20Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:20Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:20Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/identity:0.1.0` (exit 0)

```text
2027-01-01T18:51:21Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:21Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:21Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:21Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:24Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:24Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:24Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:24Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:24Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/catalog:0.1.0` (exit 0)

```text
2027-01-01T18:51:25Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:25Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:25Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:25Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:27Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:27Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:27Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:27Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:27Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/retrieval:0.1.0` (exit 0)

```text
2027-01-01T18:51:28Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:28Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:28Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:28Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:30Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:30Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:30Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:30Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:30Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/registry:0.1.0` (exit 0)

```text
2027-01-01T18:51:31Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:31Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:31Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:31Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:34Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:34Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:34Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:34Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:34Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/analytics:0.1.0` (exit 0)

```text
2027-01-01T18:51:35Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:35Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:35Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:35Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:37Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:37Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:37Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:37Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:37Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/inference:0.1.0` (exit 0)

```text
2027-01-01T18:51:38Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:38Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:38Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:38Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:41Z	INFO	[python] Licenses acquired from one or more METADATA files may be subject to additional terms. Use `--debug` flag to see all affected packages.
2027-01-01T18:51:41Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:41Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2027-01-01T18:51:41Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:41Z	INFO	[python-pkg] Detecting vulnerabilities...
2027-01-01T18:51:41Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/assistant:0.1.0` (exit 0)

```text
2027-01-01T18:51:42Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:42Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:42Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:42Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:47Z	INFO	[python] Licenses acquired from one or more METADATA files may be subject to additional terms. Use `--debug` flag to see all affected packages.
2027-01-01T18:51:47Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:47Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2027-01-01T18:51:47Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:47Z	INFO	[python-pkg] Detecting vulnerabilities...
2027-01-01T18:51:47Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/gateway:0.1.0` (exit 0)

```text
2027-01-01T18:51:48Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:48Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:48Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:48Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:50Z	INFO	Detected OS	family="debian" version="13.8"
2027-01-01T18:51:50Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2027-01-01T18:51:50Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:50Z	INFO	[node-pkg] Detecting vulnerabilities...
2027-01-01T18:51:50Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/web:0.1.0` (exit 0)

```text
2027-01-01T18:51:51Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:51Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:51Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:51Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:52Z	INFO	Detected OS	family="alpine" version="3.24.4"
2027-01-01T18:51:52Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.24" repository="3.24" pkg_num=21
2027-01-01T18:51:52Z	INFO	Number of language-specific files	num=0
```

### `exo/migrate:0.1.0` (exit 0)

```text
2027-01-01T18:51:53Z	INFO	[vuln] Vulnerability scanning is enabled
2027-01-01T18:51:53Z	INFO	[secret] Secret scanning is enabled
2027-01-01T18:51:53Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2027-01-01T18:51:53Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2027-01-01T18:51:54Z	INFO	Detected OS	family="alpine" version="3.25.1"
2027-01-01T18:51:54Z	WARN	This OS version is not on the EOL list	family="alpine" version="3.25"
2027-01-01T18:51:54Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.25" repository="" pkg_num=19
2027-01-01T18:51:54Z	INFO	Number of language-specific files	num=1
2027-01-01T18:51:54Z	INFO	[node-pkg] Detecting vulnerabilities...
```

