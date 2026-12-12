#!/usr/bin/env node
// Build, serve and run the route-mocked Playwright specs in one command.
// No backend or database is contacted: the database variables below only
// satisfy the config's safety guard. Extra arguments go to `playwright test`.
//   pnpm test:e2e:mocked                       # all mocked specs on :3011
//   E2E_PORT=3160 pnpm test:e2e:mocked -g play # another port, filtered
// E2E_API_PORT picks the API origin; nothing may listen there, so a spec that
// leaks a request to a real backend fails here exactly as it does in CI.
import { spawnSync } from 'node:child_process';
import net from 'node:net';

const port = process.env.E2E_PORT ?? '3011';
const apiPort = process.env.E2E_API_PORT ?? '3010';
const site = `http://localhost:${port}`;
const api = `http://localhost:${apiPort}`;

const probe = (host) => new Promise((resolve) => {
  const socket = net.connect(Number(apiPort), host);
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});
if ((await Promise.all([probe('127.0.0.1'), probe('::1')])).some(Boolean)) {
  console.error(`Something is listening on :${apiPort}. Mocked specs must run with no backend; set E2E_API_PORT to a free port.`);
  process.exit(1);
}
const database = 'wildcat_browser_test';

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('PG')),
);
Object.assign(env, {
  NEXT_PUBLIC_API_URL: api,
  NEXT_PUBLIC_SITE_URL: site,
  NEXT_PUBLIC_STATION_UTC_OFFSET_MINUTES: process.env.NEXT_PUBLIC_STATION_UTC_OFFSET_MINUTES ?? '480',
  PLAYWRIGHT_API_URL: api,
  PLAYWRIGHT_BASE_URL: site,
  DATABASE_URL: `postgresql://localhost:5432/${database}`,
  PLAYWRIGHT_DATABASE_NAME: database,
});

function run(args) {
  const result = spawnSync('pnpm', ['exec', ...args], { stdio: 'inherit', env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// NEXT_PUBLIC_* values are inlined at build time, so the build must see them.
if (process.env.E2E_SKIP_BUILD !== '1') run(['next', 'build']);
run(['playwright', 'test', '--config', 'playwright.mocked.config.ts', ...process.argv.slice(2)]);
