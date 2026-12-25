#!/usr/bin/env node
// Decides which CI lanes still have to run. A lane that passed leaves an
// artifact named after the content it tested; the same content is never tested
// twice, whatever branch or event it arrives on. A merged PR therefore costs
// `dev`, the release PR and `main` a few seconds each.
//
//   node scripts/ci-gate.mjs         writes <lane>=run|skip and <lane>_key=…
//   node scripts/ci-gate.mjs --keys  prints the keys for the current commit
//
// Any doubt (API error, expired or foreign artifact, FORCE=true) means `run`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isDoc = (path) => path.startsWith('docs/') || path.endsWith('.md');

// Lanes name what they do NOT depend on, so a new file counts by default.
export const lanes = {
  checks: (path) => !isDoc(path),
  // Unit specs live in src/ and never reach the browser build.
  browser: (path) => !isDoc(path) && !/^src\/.*\.spec\.ts$/.test(path),
  audit: (path) => path === 'pnpm-lock.yaml' || path === 'package.json' || path.startsWith('.github/workflows/'),
};

/** `tree` is `git ls-tree -r -z` output: "<mode> <type> <sha>\t<path>\0"… */
export function laneKeys(tree) {
  const entries = tree.split('\0').filter(Boolean);
  return Object.fromEntries(Object.entries(lanes).map(([lane, includes]) => {
    const inputs = entries.filter((entry) => includes(entry.slice(entry.indexOf('\t') + 1)));
    return [lane, `ci-pass-${lane}-${createHash('sha256').update(inputs.join('\0')).digest('hex').slice(0, 40)}`];
  }));
}

/** Fork pull requests can upload artifacts here, so theirs never count. */
export function isTrustedPass(artifact) {
  const run = artifact.workflow_run;
  return !artifact.expired && Boolean(run?.repository_id) && run.head_repository_id === run.repository_id;
}

async function hasPassed(key) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  try {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/artifacts?name=${key}`, {
      headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).artifacts.some(isTrustedPass);
  } catch (error) {
    console.log(`::warning::CI gate lookup failed (${error.message}); running the lane`);
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const keys = laneKeys(execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD'], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  if (process.argv.includes('--keys')) {
    console.log(keys);
  } else {
    const force = process.env.FORCE === 'true';
    const results = await Promise.all(Object.entries(keys).map(async ([lane, key]) =>
      [lane, key, !force && await hasPassed(key) ? 'skip' : 'run']));
    for (const [lane, key, decision] of results) {
      console.log(`${lane}: ${decision} (${key})`);
      appendFileSync(process.env.GITHUB_OUTPUT, `${lane}=${decision}\n${lane}_key=${key}\n`);
    }
  }
}
