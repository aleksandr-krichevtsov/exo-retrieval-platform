#!/usr/bin/env node
/**
 * Verifies every relative Markdown/HTML link and #heading anchor across docs/testing/ and key inbound pages.
 *
 * Usage:
 *   node scripts/check-testing-links.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TESTING_DIR = join(ROOT, 'docs', 'testing');

function slugifyGitHub(heading) {
  return heading
    .trim()
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

const anchorCache = new Map();
function getAnchors(mdPath) {
  if (anchorCache.has(mdPath)) return anchorCache.get(mdPath);
  const text = readFileSync(mdPath, 'utf8');
  const set = new Set();
  const counts = new Map();
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!m) continue;
    const base = slugifyGitHub(m[1]);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    set.add(n === 0 ? base : `${base}-${n}`);
  }
  anchorCache.set(mdPath, set);
  return set;
}

const errors = [];
let checkedLinks = 0;

function checkMarkdownFile(filePath) {
  const relFile = filePath.slice(ROOT.length + 1).replaceAll('\\', '/');
  const text = readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Strip inline code spans so code examples like `[a](b)` do not trigger false positives.
    const clean = line.replace(/`[^`]*`/g, '');
    const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m;
    while ((m = re.exec(clean)) !== null) {
      const target = m[1];
      if (/^(https?:|mailto:|tel:|data:)/i.test(target)) continue;
      checkedLinks += 1;
      const [rawPath, hash] = target.split('#');
      const resolved = rawPath ? resolve(dirname(filePath), decodeURIComponent(rawPath)) : filePath;
      if (!existsSync(resolved)) {
        errors.push(`${relFile}:${i + 1}: broken target "${target}" -> ${resolved}`);
        continue;
      }
      if (hash) {
        const st = statSync(resolved);
        if (st.isFile() && resolved.endsWith('.md')) {
          const anchors = getAnchors(resolved);
          if (!anchors.has(hash.toLowerCase())) {
            errors.push(`${relFile}:${i + 1}: broken anchor "#${hash}" in ${rawPath || relFile}`);
          }
        }
      }
    }
  }
}

function checkDocsIndexHtml(htmlPath) {
  const relFile = htmlPath.slice(ROOT.length + 1).replaceAll('\\', '/');
  const text = readFileSync(htmlPath, 'utf8');
  const ghPrefix = 'https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/';
  const re = /href="([^"]+)"/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const href = m[1];
    if (!href.includes('docs/testing')) continue;
    checkedLinks += 1;
    if (href.startsWith(ghPrefix)) {
      const rest = href.slice(ghPrefix.length).replace(/^(blob|tree)\/main\//, '');
      const [rawPath] = rest.split('#');
      const target = resolve(ROOT, decodeURIComponent(rawPath));
      if (!existsSync(target)) {
        errors.push(`${relFile}: broken GitHub testing link "${href}" -> ${target}`);
      }
    }
  }
}

const mdFiles = [
  ...readdirSync(TESTING_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => join(TESTING_DIR, f)),
  join(ROOT, 'README.md'),
  join(ROOT, 'docs', 'cicd', 'README.md'),
  join(ROOT, 'docs', 'backend', 'README.md'),
];

for (const f of mdFiles) {
  if (existsSync(f)) checkMarkdownFile(f);
}
checkDocsIndexHtml(join(ROOT, 'docs', 'index.html'));

if (errors.length > 0) {
  console.error(`Link check FAILED (${errors.length} errors across ${checkedLinks} checked links):`);
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(`Link check PASSED: ${checkedLinks} relative links & anchors verified across ${mdFiles.length} Markdown files + docs/index.html (0 broken).`);
