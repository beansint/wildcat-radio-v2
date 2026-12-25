import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Route-mocked browser specs: API and Socket.IO are fulfilled inside the
// browser by `e2e/_live-path-mocks.ts` (or a local `page.route`), so these run
// against a production build with no backend and no database. CI runs exactly
// this list on every PR (`pnpm test:e2e:mocked`); a spec belongs here only if
// it passes with nothing listening on the API port.
const MOCKED_SPECS = [
  'realtime-recovery.spec.ts',
  'private-history-recovery.spec.ts',
  'live-path-listener.spec.ts',
  'live-path-kiosk.spec.ts',
  'player-live-states.spec.ts',
];

const port = new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3011').port;

export default defineConfig({
  ...base,
  testMatch: MOCKED_SPECS,
  // Mocked specs share no state: each test fulfils its own API and socket.
  // 255 runs (5x) passed with 3 workers on the CI runner (2026-12-25). CI
  // runs on 4 cores (public repository); one is left for the Next server.
  fullyParallel: true,
  workers: 3,
  // This list is a merge gate: a spec that only passes on retry is flaky and
  // must be fixed or moved out, not retried green.
  retries: 0,
  webServer: {
    command: `next start -p ${port}`,
    url: process.env.PLAYWRIGHT_BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
