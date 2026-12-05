#!/usr/bin/env node
// Cleanup of old images and build cache. Dry run by default: it only lists what would be removed.
//   node scripts/clean-images.mjs                 list
//   node scripts/clean-images.mjs --yes           remove
//   node scripts/clean-images.mjs --keep 3        keep the 3 newest versions of every exo/* image (default 2)
//   node scripts/clean-images.mjs --cache-age 168 remove build cache not used for 168 hours (default 7 days)
// Rules: images that a container uses are never removed; the version in VERSION is never removed.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : dflt; };
const yes = process.argv.includes('--yes');
const keep = Number(arg('--keep', 2));
const cacheAge = Number(arg('--cache-age', 168));
const current = readFileSync(join(root, 'VERSION'), 'utf8').trim();
const docker = (...a) => spawnSync('docker', a, { encoding: 'utf8' });

const used = new Set(docker('ps', '-a', '--format', '{{.Image}}').stdout.split('\n').filter(Boolean));
const images = docker('images', '--filter', 'reference=exo/*', '--format', '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.CreatedAt}}\t{{.Size}}').stdout
  .split('\n').filter(Boolean).map((l) => { const [ref, id, created, size] = l.split('\t'); return { ref, id, created, size, name: ref.split(':')[0], tag: ref.split(':')[1] }; });
const byName = Map.groupBy(images, (i) => i.name);
const remove = [];
for (const [, list] of byName) {
  list.sort((a, b) => (a.created < b.created ? 1 : -1)); // newest first
  list.slice(keep).forEach((i) => { if (i.tag !== current && !used.has(i.ref)) remove.push(i); });
}
console.log(`exo/* images: ${images.length}, to remove (older than the ${keep} newest of each name): ${remove.length}`);
for (const i of remove) console.log(`  ${yes ? 'rm' : 'would remove'}  ${i.ref}  ${i.size}  ${i.created}`);
if (yes) for (const i of remove) docker('rmi', i.ref);

console.log(`dangling images and build cache unused for ${cacheAge} h:`);
if (yes) {
  process.stdout.write(docker('image', 'prune', '-f').stdout);
  process.stdout.write(docker('builder', 'prune', '-f', '--filter', `until=${cacheAge}h`).stdout);
} else {
  process.stdout.write(docker('system', 'df').stdout);
  console.log('Dry run. Add --yes to remove.');
}
