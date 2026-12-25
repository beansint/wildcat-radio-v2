import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTrustedPass, laneKeys } from './ci-gate.mjs';

const tree = (files) => Object.entries(files).map(([path, sha]) => `100644 blob ${sha}\t${path}\0`).join('');
const base = {
  '.github/workflows/ci.yml': 'a', 'README.md': 'a', 'docs/x.ts': 'a', 'package.json': 'a', 'pnpm-lock.yaml': 'a',
  'src/app/page.tsx': 'a', 'src/lib/time.spec.ts': 'a', 'e2e/player.spec.ts': 'a',
};
const changedLanes = (edit) => {
  const before = laneKeys(tree(base));
  const after = laneKeys(tree({ ...base, ...edit }));
  return Object.keys(before).filter((lane) => before[lane] !== after[lane]);
};

test('each change reruns exactly the lanes that depend on it', () => {
  assert.deepEqual(changedLanes({}), []);
  assert.deepEqual(changedLanes({ 'README.md': 'b', 'docs/x.ts': 'b' }), []);
  assert.deepEqual(changedLanes({ 'src/app/page.tsx': 'b' }), ['checks', 'browser']);
  assert.deepEqual(changedLanes({ 'e2e/player.spec.ts': 'b' }), ['checks', 'browser']);
  assert.deepEqual(changedLanes({ 'src/lib/time.spec.ts': 'b' }), ['checks']);
  assert.deepEqual(changedLanes({ 'some-new-file.json': 'a' }), ['checks', 'browser']);
  for (const shared of ['pnpm-lock.yaml', 'package.json', '.github/workflows/ci.yml']) {
    assert.deepEqual(changedLanes({ [shared]: 'b' }), ['checks', 'browser', 'audit'], shared);
  }
});

test('only live artifacts from this repository count as a pass', () => {
  const own = { expired: false, workflow_run: { repository_id: 1, head_repository_id: 1 } };
  assert.equal(isTrustedPass(own), true);
  assert.equal(isTrustedPass({ ...own, expired: true }), false);
  assert.equal(isTrustedPass({ ...own, workflow_run: { repository_id: 1, head_repository_id: 2 } }), false);
  assert.equal(isTrustedPass({ expired: false }), false);
});
