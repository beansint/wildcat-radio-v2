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
  // Mocked specs share no state, but serial keeps timing-sensitive realtime
  // cases away from CPU contention on a 2-core runner.
  workers: 1,
  // This list is a merge gate: a spec that only passes on retry is flaky and
  // must be fixed or moved out, not retried green.
  retries: 0,
  webServer: {
    command: `pnpm exec next start -p ${port}`,
    url: process.env.PLAYWRIGHT_BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
