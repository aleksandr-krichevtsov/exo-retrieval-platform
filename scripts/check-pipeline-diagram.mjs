#!/usr/bin/env node
/**
 * Compares the CI/CD diagram (docs/cicd/diagrams/pipeline.dot and .svg) with the files it describes, so that it cannot
 * become outdated unnoticed: the jobs of ci.yml, which job waits for which (needs), the coverage gates, the number of
 * images, the jobs of cd.yml behind the boxes "plan" and "manual approval", and that the boxes and arrows of the SVG are
 * those of this source. Not compared: the steps inside cd (infra/scripts/deploy.sh), the other words in the boxes, the PNG.
 *
 *   node scripts/check-pipeline-diagram.mjs        exit code 1 and one line per difference when something differs
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FILES = {
  dot: 'docs/cicd/diagrams/pipeline.dot',
  svg: 'docs/cicd/diagrams/pipeline.svg',
  ci: '.github/workflows/ci.yml',
  cd: '.github/workflows/cd.yml',
  integrity: '.github/workflows/integrity.yml',
  images: 'scripts/build-images.sh',
  web: 'web/package.json',
  inference: 'services/inference/.coveragerc',
  assistant: 'services/assistant/.coveragerc',
  ml: 'ml/.coveragerc',
};

/** Jobs of a workflow file: name → { needs, text }. Enough YAML for these files: two-space indent, needs on one line. */
export function jobsOf(workflow) {
  const jobs = new Map();
  const body = workflow.split(/^jobs:\s*$/m)[1] ?? '';
  for (const part of body.split(/^(?= {2}[A-Za-z_][\w-]*:)/m)) {
    const name = /^ {2}([A-Za-z_][\w-]*):/.exec(part)?.[1];
    if (!name) continue;
    const needs = /^    needs:\s*\[?([^\]#\n]*)\]?/m.exec(part)?.[1] ?? '';
    jobs.set(name, { needs: needs.split(',').map((n) => n.trim()).filter(Boolean), text: part });
  }
  return jobs;
}

/** Boxes (name → lines of the label), arrows and the members of cluster_ci of the DOT source. */
export function diagramOf(dot) {
  const source = dot.replace(/^\s*\/\/.*$/gm, '');
  const id = '"?([A-Za-z][\\w-]*)"?';
  const boxes = new Map();
  for (const m of source.matchAll(new RegExp(`^\\s*${id} \\[label="([^"]*)"`, 'gm'))) boxes.set(m[1], m[2].split('\\n'));
  const arrows = new Set();
  for (const m of source.matchAll(/^[^\n]*->[^\n]*$/gm))
    for (const statement of m[0].split(';')) {
      if (statement.includes('style=invis')) continue;
      const names = statement.replace(/\[.*/, '').split('->').map((n) => n.trim().replaceAll('"', ''));
      for (let i = 1; i < names.length; i++) arrows.add(`${names[i - 1]} -> ${names[i]}`);
    }
  const cluster = /subgraph cluster_ci \{([\s\S]*?)\n {2}\}/.exec(source)?.[1] ?? '';
  const ciJobs = [...cluster.matchAll(new RegExp(`^\\s*${id} \\[label=`, 'gm'))].map((m) => m[1]);
  return { boxes, arrows, ciJobs };
}

/** All differences between the diagram and the files; `read` returns the text of one of FILES. */
export function differences(read) {
  const found = [];
  const { boxes, arrows, ciJobs } = diagramOf(read('dot'));
  const ci = jobsOf(read('ci'));
  const cd = jobsOf(read('cd'));
  const checks = [...ci.keys()].filter((j) => j !== 'images');

  for (const job of checks) if (!ciJobs.includes(job)) found.push(`job ${job} of ci.yml is not in the diagram`);
  for (const job of ciJobs) if (!checks.includes(job)) found.push(`the diagram shows ${job}, which is not a job of ci.yml`);
  for (const job of checks) {
    for (const need of ci.get(job).needs)
      if (!arrows.has(`${need} -> ${job}`)) found.push(`${job} waits for ${need}, the diagram has no such arrow`);
    for (const from of checks)
      if (arrows.has(`${from} -> ${job}`) && !ci.get(job).needs.includes(from))
        found.push(`the diagram shows ${from} -> ${job}, but ${job} does not wait for it`);
  }
  // One arrow leads from the frame of ci.yml to images, so images must really wait for every other job.
  const imagesNeed = ci.get('images')?.needs ?? [];
  for (const job of checks) if (!imagesNeed.includes(job)) found.push(`images does not wait for ${job}`);

  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const count = /all (\w+) jobs passed/.exec(read('dot'))?.[1];
  if (count !== words[checks.length]) found.push(`"all ${count} jobs passed" in the diagram, ${checks.length} jobs in ci.yml`);

  const number = (text, pattern) => Number(pattern.exec(text ?? '')?.[1] ?? NaN);
  const gates = {
    node: number(ci.get('node')?.text, /coverage\.mjs --min-lines (\d+)/),
    integration: number(ci.get('integration')?.text, /coverage\.mjs --integration --min-lines (\d+)/),
    web: number(read('web'), /coverage\.mjs --min-lines (\d+)/),
    python: number(read('inference'), /fail_under = (\d+)/),
    assistant: number(read('assistant'), /fail_under = (\d+)/),
    ml: number(read('ml'), /fail_under = (\d+)/),
    integrity: number(read('integrity'), /--fail-under=(\d+)/),
  };
  for (const [job, gate] of Object.entries(gates)) {
    const drawn = number(boxes.get(job)?.join(' '), /coverage >= (\d+) %/);
    if (!(gate === drawn)) found.push(`coverage gate of ${job}: ${gate} % in the files, ${drawn} % in the diagram`);
  }
  const images = /for name in ([^;]+); do/.exec(read('images'))?.[1].trim().split(/\s+/).length ?? NaN;
  const drawnImages = number(boxes.get('images')?.join(' '), /build (\d+) images/);
  if (!(images === drawnImages)) found.push(`images: ${images} in build-images.sh, ${drawnImages} in the diagram`);

  if (!cd.has('plan') || !cd.get('deploy')?.needs.includes('plan')) found.push('cd.yml: deploy no longer follows plan');
  if (!/environment:\s*\n\s*name: production/.test(cd.get('deploy')?.text ?? ''))
    found.push('cd.yml: deploy has no environment "production" (the manual approval)');

  const decode = (t) => t.replace(/&#45;/g, '-').replace(/&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const drawn = new Set([...read('svg').matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => decode(m[1]).trim()));
  for (const [name, lines] of boxes)
    for (const line of lines)
      if (!drawn.has(line.trim())) found.push(`pipeline.svg is older than pipeline.dot: "${line}" (${name}) is missing; draw it again`);
  const titles = [...read('svg').matchAll(/<title>([^<]*)<\/title>/g)].map((m) => decode(m[1]));
  const drawnArrows = new Set(titles.filter((t) => t.includes('->')).map((t) => t.replace('->', ' -> ')));
  for (const a of arrows) if (!drawnArrows.has(a)) found.push(`pipeline.svg is older than pipeline.dot: the arrow ${a} is missing; draw it again`);
  for (const a of drawnArrows) if (!arrows.has(a)) found.push(`pipeline.svg is older than pipeline.dot: it still shows the arrow ${a}; draw it again`);
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const found = differences((name) => readFileSync(join(ROOT, FILES[name]), 'utf8').replaceAll('\r\n', '\n'));
  for (const f of found) console.error(`DIFFERENT: ${f}`);
  console.log(found.length ? `Pipeline diagram: ${found.length} difference(s)` : 'Pipeline diagram matches the workflow files');
  process.exit(found.length ? 1 : 0);
}
