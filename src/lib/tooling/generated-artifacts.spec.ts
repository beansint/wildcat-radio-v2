import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';

// #156 — browser runs write binary MPEG-TS segments named `segment-NNN.ts`
// under Playwright's output directories. Anything that discovers `**/*.ts`
// must skip them, or `tsc`, `next build` and `eslint` fail after a browser run.
const root = path.resolve(__dirname, '../../..');
const outputDirs = ['test-results', 'playwright-report'];
const probeDir = `generated-artifacts-probe-${process.pid}`;

afterAll(() => {
  for (const dir of outputDirs) rmSync(path.join(root, dir, probeDir), { recursive: true, force: true });
});

describe('Playwright output stays outside source discovery (#156)', () => {
  it.each(outputDirs)('tsconfig does not compile a segment under %s/', (dir) => {
    const segment = path.join(root, dir, probeDir, 'local-hls', 'segment-000.ts');
    mkdirSync(path.dirname(segment), { recursive: true });
    writeFileSync(segment, Buffer.from([0x47, 0x40, 0x11, 0x10, 0x00, 0x42, 0xf0, 0x25]));

    const { config } = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
    const { fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, root);
    expect(fileNames.map((file) => path.resolve(file))).not.toContain(segment);
  });

  it.each(outputDirs)('eslint ignores a segment under %s/', async (dir) => {
    const eslint = new ESLint({ cwd: root });
    expect(await eslint.isPathIgnored(path.join(root, dir, 'run', 'local-hls', 'segment-000.ts'))).toBe(true);
  });
});
