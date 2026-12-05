import { loadSecretEnv } from "./secrets";

// Imported first by every service's main.ts: fills NAME from NAME_FILE before any module reads its configuration.
loadSecretEnv();
