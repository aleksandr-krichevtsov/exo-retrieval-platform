#!/usr/bin/env node
// Pins every base image to its content digest: "node:22.24.0-trixie-slim" becomes "node:22.24.0-trixie-slim@sha256:<digest>".
// The tag stays for humans, the digest makes the build reproducible (a re-pushed tag cannot change the image).
// Needs Docker and access to the registries, so it runs on a developer machine or in CI, not in the cloud sandbox.
//   node scripts/pin-digests.mjs            resolve and rewrite the files
//   node scripts/pin-digests.mjs --check    exit 1 when an image is not pinned; also prints upstream staleness when reachable (--strict fails on stale/offline)
//   node scripts/pin-digests.mjs --update   re-resolve digests that are already pinned (picks up rebuilt base images)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const strict = process.argv.includes('--strict');
const update = process.argv.includes('--update');
const DOCKERFILES = ['services/base', 'services/inference', 'services/assistant', 'web', 'db'].map((d) => `${d}/Dockerfile`);
// Third-party images are pinned in the base Compose file; the images built by this repository (exo/...) are not.
const COMPOSE = 'docker-compose.yml';
const ARG_RE = /^(ARG \w+_IMAGE=)(\S+?)(@sha256:[0-9a-f]{64})?(\s*)$/gm;
const IMAGE_RE = /^(\s+image:\s+)((?!exo\/)[^\s@$]+)(@sha256:[0-9a-f]{64})?(\s*(#.*)?)$/gm;
const SHELL_IMAGE_RE = /^(TRIVY_IMAGE=')([^'@\s]+)(@sha256:[0-9a-f]{64})?('\s*)$/gm;

function digestOf(ref) {
  let r = spawnSync('docker', ['buildx', 'imagetools', 'inspect', '--format', '{{.Manifest.Digest}}', ref], { encoding: 'utf8' });
  const out = (r.stdout || '').trim();
  if (r.status === 0) {
    if (/^sha256:[0-9a-f]{64}$/.test(out)) return out; // single-line digest (older buildx / CI)
    // Newer Docker Desktop buildx prints the full manifest summary; the top-level Digest: line is at column 0.
    const topDigest = /^Digest:\s+(sha256:[0-9a-f]{64})\s*$/m.exec(out);
    if (topDigest) return topDigest[1];
  }
  if (check) return null; // never pull gigabytes during a fast static/manifest check
  spawnSync('docker', ['pull', ref], { encoding: 'utf8' });
  r = spawnSync('docker', ['image', 'inspect', ref, '--format', '{{index .RepoDigests 0}}'], { encoding: 'utf8' });
  const m = /@(sha256:[0-9a-f]{64})/.exec(r.stdout || '');
  return m ? m[1] : null;
}

const cache = new Map();
const resolve = (ref) => { if (!cache.has(ref)) cache.set(ref, digestOf(ref)); return cache.get(ref); };
let problems = 0;
let warnings = 0;

function process_(file, re) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const next = text.replace(re, (all, pre, ref, pinned, post) => {
    if (check) {
      if (!pinned) { problems += 1; console.log(`NOT PINNED  ${file}: ${ref}`); return all; }
      const d = resolve(ref);
      if (!d) { if (strict) problems += 1; else warnings += 1; console.log(`PINNED      ${file}: ${ref}${pinned} (upstream check skipped: registry unreachable)`); }
      else if (pinned.slice(1) !== d) { if (strict) problems += 1; else warnings += 1; console.log(`STALE       ${file}: ${ref} pinned to ${pinned.slice(1, 20)}..., tag is now ${d.slice(0, 19)}...`); }
      else console.log(`ok          ${file}: ${ref}`);
      return all;
    }
    if (pinned && !update) { console.log(`kept        ${file}: ${ref}${pinned}`); return all; }
    const d = resolve(ref);
    if (!d) { problems += 1; console.log(`UNRESOLVED  ${file}: ${ref} (is Docker running and the registry reachable?)`); return all; }
    console.log(`pinned      ${file}: ${ref}@${d}`);
    return `${pre}${ref}@${d}${post}`;
  });
  if (!check && next !== text) writeFileSync(path, next);
}

for (const f of DOCKERFILES) process_(f, ARG_RE);
process_(COMPOSE, IMAGE_RE);
process_('docker-compose.override.yml', IMAGE_RE);   // dbtools uses the PostgreSQL image
process_('scripts/scan-images.sh', SHELL_IMAGE_RE);  // Trivy scanner image in CI job `images`
// The six Node service Dockerfiles and the web/db build stages take their image from the same ARG default; the
// services/* Dockerfiles only name a build stage image, which must equal services/base, so they are pinned too.
for (const s of ['identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway']) process_(`services/${s}/Dockerfile`, ARG_RE);
console.log(problems ? `\n${problems} problem(s)` : `\nAll base images are pinned by digest.${warnings ? ` (${warnings} upstream notice(s) above)` : ''}`);
process.exit(problems ? 1 : 0);
