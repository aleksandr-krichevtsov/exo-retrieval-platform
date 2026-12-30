# Container image CVE scan (Trivy)

- **Date (UTC):** 2026-12-30T07:35:16Z
- **Commit:** `83df6bf07060 (dirty)`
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
2026-12-30T07:35:17Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:17Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:17Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:17Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:17Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:17Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:17Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:17Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:17Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/identity:0.1.0` (exit 0)

```text
2026-12-30T07:35:18Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:18Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:18Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:18Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:18Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:18Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:18Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:18Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:18Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/catalog:0.1.0` (exit 0)

```text
2026-12-30T07:35:19Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:19Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:19Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:19Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:20Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:20Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:20Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:20Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:20Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/retrieval:0.1.0` (exit 0)

```text
2026-12-30T07:35:21Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:21Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:21Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:21Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:21Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:21Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:21Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:21Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:21Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/registry:0.1.0` (exit 0)

```text
2026-12-30T07:35:22Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:22Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:22Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:22Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:22Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:22Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:22Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:22Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:22Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/analytics:0.1.0` (exit 0)

```text
2026-12-30T07:35:23Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:23Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:23Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:23Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:23Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:23Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:23Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:23Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:23Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/inference:0.1.0` (exit 0)

```text
2026-12-30T07:35:24Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:24Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:24Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:24Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:24Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:24Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2026-12-30T07:35:24Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:24Z	INFO	[python-pkg] Detecting vulnerabilities...
2026-12-30T07:35:24Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/assistant:0.1.0` (exit 0)

```text
2026-12-30T07:35:25Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:25Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:25Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:25Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:29Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:29Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=87
2026-12-30T07:35:29Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:29Z	INFO	[python-pkg] Detecting vulnerabilities...
2026-12-30T07:35:29Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/gateway:0.1.0` (exit 0)

```text
2026-12-30T07:35:30Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:30Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:30Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:30Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:30Z	INFO	Detected OS	family="debian" version="13.8"
2026-12-30T07:35:30Z	INFO	[debian] Detecting vulnerabilities...	os_version="13" pkg_num=79
2026-12-30T07:35:30Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:30Z	INFO	[node-pkg] Detecting vulnerabilities...
2026-12-30T07:35:30Z	WARN	Using severities from other vendors for some vulnerabilities. Read https://trivy.dev/docs/v0.77/guide/scanner/vulnerability#severity-selection for details.
```

### `exo/web:0.1.0` (exit 0)

```text
2026-12-30T07:35:31Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:31Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:31Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:31Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:31Z	INFO	Detected OS	family="alpine" version="3.24.4"
2026-12-30T07:35:31Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.24" repository="3.24" pkg_num=21
2026-12-30T07:35:31Z	INFO	Number of language-specific files	num=0
```

### `exo/migrate:0.1.0` (exit 0)

```text
2026-12-30T07:35:32Z	INFO	[vuln] Vulnerability scanning is enabled
2026-12-30T07:35:32Z	INFO	[secret] Secret scanning is enabled
2026-12-30T07:35:32Z	INFO	[secret] If your scanning is slow, please try '--scanners vuln' to disable secret scanning
2026-12-30T07:35:32Z	INFO	[secret] Please see https://trivy.dev/docs/v0.77/guide/scanner/secret#recommendation for faster secret detection
2026-12-30T07:35:32Z	INFO	Detected OS	family="alpine" version="3.25.1"
2026-12-30T07:35:32Z	WARN	This OS version is not on the EOL list	family="alpine" version="3.25"
2026-12-30T07:35:32Z	INFO	[alpine] Detecting vulnerabilities...	os_version="3.25" repository="" pkg_num=19
2026-12-30T07:35:32Z	INFO	Number of language-specific files	num=1
2026-12-30T07:35:32Z	INFO	[node-pkg] Detecting vulnerabilities...
```

