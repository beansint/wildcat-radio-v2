import { expect, test, type Page } from '@playwright/test';
import { appAlerts, attachConsoleGuard } from './_console';
import { json, manifestBody, mockManifest, mockSocket, snapshotBody, type ManifestBody } from './_live-path-mocks';

/**
 * live-path-hardening (#127) — booth kiosk resilience, W-E5..W-E10 + W-E12.
 * Catalog: .agent/test-suites/live-path-hardening/web/e2e.md (W-E11 archive is Phase 4).
 *
 * The kiosk must show what listeners actually hear, survive API blips without
 * hiding the roster or locking the booth out, and recover console state.
 */

// Fixed instant; station wall-clock expectations follow the explicit test offset.
const T0 = Date.parse('2026-10-06T02:30:00.000Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const MIN = 60_000;
const EPISODE = 'kiosk-episode';

type Today = Record<string, unknown>;

function show(overrides: Record<string, unknown> = {}) {
  return {
    id: null,
    showId: 'kiosk-show',
    scheduledFor: iso(-30 * MIN),
    effectiveStart: iso(-30 * MIN),
    effectiveEnd: iso(30 * MIN),
    status: 'SCHEDULED',
    showName: 'Morning Signal',
    djs: ['DJ Ana', 'DJ Ben'],
    ...overrides,
  };
}

const ROSTER = [
  { rosterId: 'r-ana', displayName: 'DJ Ana', timedIn: false, timeIn: null, timeOut: null },
  { rosterId: 'r-ben', displayName: 'DJ Ben', timedIn: false, timeIn: null, timeOut: null },
];

function openEpisodeToday(): Today {
  return {
    episode: { id: EPISODE, status: 'OPEN', startedAt: iso(-20 * MIN), endedAt: null, showId: 'kiosk-show', unscheduled: false },
    attendees: [{ rosterId: 'r-ana', displayName: 'DJ Ana', timeIn: iso(-20 * MIN) }],
    slotRoster: [{ ...ROSTER[0], timedIn: true, timeIn: iso(-20 * MIN) }, ROSTER[1]],
    todayShows: [show({ id: EPISODE, status: 'ON_AIR' })],
    pendingHandover: null,
  };
}

function idleToday(todayShows: unknown[]): Today {
  return { episode: null, attendees: [], slotRoster: ROSTER, todayShows, pendingHandover: null };
}

interface KioskOptions {
  today?: Today | number;
  session?: unknown;
  manifest?: ManifestBody;
  recentChat?: unknown[];
}

async function kiosk(page: Page, options: KioskOptions = {}) {
  await page.clock.install({ time: T0 });
  const socket = await mockSocket(page);
  // The shared socket identity provider also reads the listener session.
  await page.route('**/api/auth/get-session', route => json(route, null));
  let today: Today | number = options.today ?? openEpisodeToday();
  let session: unknown = options.session ?? { active: true, label: 'Booth PC' };
  let recentChat = options.recentChat ?? [];
  let todayRequests = 0;
  let sessionRequests = 0;
  let snapshotRequests = 0;
  await page.route('**/api/studio/session', (route) => {
    sessionRequests += 1;
    return typeof session === 'number' ? json(route, { message: 'nope' }, session) : json(route, session);
  });
  await page.route('**/api/studio/today', (route) => {
    todayRequests += 1;
    return typeof today === 'number' ? json(route, { message: 'Service Unavailable' }, today) : json(route, today);
  });
  await page.route('**/api/studio/roster', (route) => json(route, []));
  await page.route('**/api/studio/queue', (route) => json(route, { episodeId: EPISODE, showName: 'Morning Signal', items: [] }));
  await page.route('**/api/episodes/*/engagement-snapshot', (route) => {
    snapshotRequests += 1;
    const episodeId = new URL(route.request().url()).pathname.split('/')[3];
    return json(route, snapshotBody(episodeId, recentChat));
  });
  const manifest = await mockManifest(page, options.manifest ?? manifestBody({ episodeId: EPISODE, showName: 'Morning Signal' }));
  return {
    socket,
    manifest,
    setToday: (next: Today | number) => { today = next; },
    setSession: (next: unknown) => { session = next; },
    setRecentChat: (next: unknown[]) => { recentChat = next; },
    todayRequests: () => todayRequests,
    sessionRequests: () => sessionRequests,
    snapshotRequests: () => snapshotRequests,
  };
}

test.describe('live-path kiosk', () => {
  test('RT-3: an older partial status cannot override the authoritative console manifest', async ({page}) => {
    const k = await kiosk(page);
    await page.goto('/studio');
    await expect(page.getByTestId('studio-kiosk-onair')).toHaveText('On air · Morning Signal');
    await expect.poll(() => k.socket.connections()).toBeGreaterThan(0);
    k.socket.emit('stream:status', {status: 'OFF_AIR', episodeId: null, reason: 'PUBLICATION_STALE', listeners: 0});
    await page.waitForTimeout(100);
    await expect(page.getByTestId('studio-kiosk-onair')).toHaveText('On air · Morning Signal');
  });

  for (const fails of [false, true]) {
  test(`RT-3: a late poll action ${fails ? 'error' : 'result'} cannot populate the new console`, async ({page}) => {
    const k = await kiosk(page);
    let release: (() => void) | undefined;
    await page.route('**/api/studio/polls', async route => {
      await new Promise<void>(resolve => { release = resolve; });
      if (fails) { await json(route, {message: 'OLD_EPISODE_ACTION_FAILED'}, 503); return; }
      await json(route, {id: 'late-old', episodeId: EPISODE, question: 'Old episode poll', options: [], totalVotes: 0, visibility: 'PUBLIC', isActive: true});
    });
    await page.goto('/studio');
    await page.getByTestId('studio-seg-console').click();
    await page.getByLabel('Question', {exact:true}).fill('Old episode poll');
    await page.getByRole('button', {name: 'Launch poll'}).click();
    await expect.poll(() => !!release).toBe(true);
    const next = openEpisodeToday();
    next.episode = {...next.episode as object, id: 'next-episode'};
    k.setToday(next);
    k.socket.emit('episode:started', {episodeId: 'next-episode'});
    await expect.poll(() => k.socket.received().some(event => event.event === 'episode:join' && (event.payload as {episodeId: string}).episodeId === 'next-episode')).toBe(true);
    release?.();
    await expect(page.getByTestId('studio-poll-handover')).toContainText(fails ? /could not be confirmed/i : /accepted/i);
    await expect(page.getByRole('button', {name: 'Launch poll'})).toBeEnabled();
    await expect(page.getByTestId('studio-poll-late-old')).toHaveCount(0);
    await expect(page.getByText(/OLD_EPISODE_ACTION_FAILED/)).toHaveCount(0);
  });
  }

  test('W-E5: a stale encoder reads "Encoder offline" with a ticking auto-end countdown, never "On air"', async ({ page }) => {
    const guard = attachConsoleGuard(page);
    const k = await kiosk(page, {
      manifest: manifestBody({
        status: 'STATION_ROTATION',
        reason: 'SOURCE_STALE',
        episodeId: EPISODE,
        showName: 'Morning Signal',
        autoEndsAt: iso(4 * MIN + 5_000),
      }),
    });
    await page.goto('/studio');

    const header = page.getByTestId('studio-kiosk-onair');
    await expect(header).toHaveAttribute('data-kind', 'encoder-offline');
    await expect(header).toHaveText(/Encoder offline — listeners hear rotation; show auto-ends in 4:0\d/);
    const card = page.getByTestId('studio-attendance-broadcast');
    await expect(card).toHaveText(/Encoder offline — listeners hear rotation; show auto-ends in 4:0\d/);
    await expect(page.getByText(/^On air/)).toHaveCount(0);
    await expect(page.getByTestId('studio-schedule-row')).toContainText('Open · encoder offline');

    // The countdown runs off a clock, not the poll.
    await page.clock.fastForward(MIN);
    await expect(header).toHaveText(/auto-ends in 3:0\d/);

    // A full authoritative manifest (encoder back) flips it straight to LIVE.
    await expect.poll(() => k.socket.connections()).toBeGreaterThan(0);
    k.socket.emit('stream:manifest', manifestBody({episodeId: EPISODE, showName: 'Morning Signal'}));
    await expect(header).toHaveAttribute('data-kind', 'live');
    await expect(header).toHaveText('On air · Morning Signal');
    await expect(card).toHaveText('On air now');
    guard.assertClean();
  });

  test('W-E5b: an open episode with a healthy LIVE manifest still says On air', async ({ page }) => {
    await kiosk(page);
    await page.goto('/studio');
    await expect(page.getByTestId('studio-kiosk-onair')).toHaveText('On air · Morning Signal');
    await expect(page.getByTestId('studio-attendance-broadcast')).toHaveText('On air now');
  });

  test('W-E6: /studio/today 503 keeps the cached roster with "Connection lost — updated hh:mm"', async ({ page }) => {
    const k = await kiosk(page);
    await page.goto('/studio');
    const rows = page.getByTestId('studio-slot-row');
    await expect(rows).toHaveCount(2);

    k.setToday(503);
    await page.clock.fastForward(15_100);
    const alert = page.getByTestId('studio-attendance-alert');
    await expect.poll(async () => { await page.clock.fastForward(1_000); return alert.isVisible(); }, { timeout: 30_000 }).toBe(true);
    const stationOffsetMinutes = Number.parseInt(process.env.NEXT_PUBLIC_STATION_UTC_OFFSET_MINUTES ?? '', 10);
    expect(Number.isFinite(stationOffsetMinutes), 'set the station offset used to build the test frontend').toBe(true);
    const expectedUpdated = new Date(T0 + stationOffsetMinutes * MIN).toISOString().slice(11, 16);
    await expect(alert).toHaveText(`Connection lost — updated ${expectedUpdated}`);
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId('studio-schedule-row')).toHaveCount(1);
    await expect(page.getByTestId('studio-kiosk-onair')).toBeVisible();

    k.setToday(openEpisodeToday());
    await page.clock.fastForward(15_100);
    await expect(alert).toHaveCount(0);
    await expect(rows).toHaveCount(2);
  });

  test('W-E6b: a failed time-in still refetches today (onSettled)', async ({ page }) => {
    const k = await kiosk(page);
    await page.route('**/api/studio/time-in', (route) => json(route, { message: 'TIMEIN_CONFLICT: Already timed in elsewhere' }, 409));
    await page.goto('/studio');
    await expect(page.getByTestId('studio-slot-row')).toHaveCount(2);
    const before = k.todayRequests();
    await page.getByRole('button', { name: 'Time in DJ Ben' }).click();
    await expect(page.getByTestId('studio-attendance-alert')).toHaveText('Already timed in elsewhere');
    await expect.poll(() => k.todayRequests()).toBeGreaterThan(before);
  });

  test('W-E7: a session 503 shows "Can\'t reach server" + retry, not the lock screen', async ({ page }) => {
    const k = await kiosk(page, { session: 503 });
    await page.goto('/studio');
    const card = page.getByTestId('studio-unreachable');
    // Drive the two retry backoffs (1 s, 2 s) on the fake clock.
    await expect.poll(async () => { await page.clock.fastForward(1_000); return card.isVisible(); }, { timeout: 30_000 }).toBe(true);
    await expect(card.getByRole('heading', { name: "Can't reach server" })).toBeVisible();
    await expect(page.getByTestId('studio-handoff-required')).toHaveCount(0);
    expect(k.sessionRequests()).toBe(3); // first try + 2 retries

    k.setSession({ active: true, label: 'Booth PC' });
    await page.getByTestId('studio-session-retry').click();
    await expect(page.getByTestId('studio-kiosk-header')).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test('W-E7b: a real 401 is the lock screen, without retrying', async ({ page }) => {
    const k = await kiosk(page, { session: 401 });
    await page.goto('/studio');
    await expect(page.getByTestId('studio-handoff-required')).toBeVisible();
    await expect(page.getByTestId('studio-unreachable')).toHaveCount(0);
    expect(k.sessionRequests()).toBe(1);
  });

  test('W-E8: reload and socket reconnect mid-show keep the console chat', async ({ page }) => {
    const earlier = { id: 'c1', content: 'Earlier hello from a listener', asBooth: false, createdAt: iso(-5 * MIN), author: { handle: 'early', name: 'Early' } };
    const k = await kiosk(page, { recentChat: [earlier] });
    await page.goto('/studio');
    await page.getByTestId('studio-seg-console').click();
    await expect(page.getByText('Earlier hello from a listener')).toBeVisible();

    await page.reload();
    await page.getByTestId('studio-seg-console').click();
    await expect(page.getByText('Earlier hello from a listener')).toBeVisible();

    // Messages sent while the socket was down arrive via the snapshot on reconnect.
    await expect.poll(() => k.socket.connections()).toBeGreaterThan(0);
    const connectionsBefore = k.socket.connections();
    const snapshotsBefore = k.snapshotRequests();
    k.setRecentChat([earlier, { id: 'c2', content: 'Sent while the booth was offline', asBooth: false, createdAt: iso(-MIN), author: { handle: 'late', name: 'Late' } }]);
    k.socket.drop();
    await expect.poll(() => k.socket.connections(), { timeout: 20_000 }).toBeGreaterThan(connectionsBefore);
    await expect.poll(() => k.snapshotRequests()).toBeGreaterThan(snapshotsBefore);
    await expect(page.getByText('Sent while the booth was offline')).toBeVisible();
    await expect(page.getByText('Earlier hello from a listener')).toHaveCount(1);
  });

  test('W-E10: a show created mid-slot is "Up now" with its roster, on a ticking clock', async ({ page }) => {
    // Window opens 1 minute from now; the first poll already carries it.
    const k = await kiosk(page, { today: idleToday([show({ effectiveStart: iso(MIN), scheduledFor: iso(MIN) })]), manifest: manifestBody({ status: 'STATION_ROTATION', reason: 'NO_ATTENDANCE', episodeId: null, dj: [] }) });
    await page.goto('/studio');
    await expect(page.getByText('No open episode')).toBeVisible();
    await expect(page.getByTestId('studio-up-now')).toHaveCount(0);

    // Even with /studio/today failing (fetch time frozen), the clock moves the slot to "Up now".
    k.setToday(503);
    await page.clock.fastForward(2 * MIN);
    await expect(page.getByTestId('studio-up-now')).toHaveText('Up now · nobody timed in', { timeout: 10_000 });
    await expect(page.getByText('Morning Signal').first()).toBeVisible();
    const rows = page.getByTestId('studio-slot-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.getByTestId('studio-timein')).toHaveCount(2);
  });

  test('W-E12: ENDED_EARLY in its window says "Ended early — time in to restart"; DONE is never Up now', async ({ page }) => {
    const k = await kiosk(page, {
      today: idleToday([show({ id: 'ep-early', status: 'ENDED_EARLY' })]),
      manifest: manifestBody({ status: 'STATION_ROTATION', reason: 'NO_ATTENDANCE', episodeId: null, dj: [] }),
    });
    await page.goto('/studio');
    await expect(page.getByTestId('studio-ended-early')).toHaveText('Ended early — time in to restart');
    await expect(page.getByTestId('studio-schedule-row')).toHaveAttribute('data-status', 'ENDED_EARLY');
    await expect(page.getByTestId('studio-schedule-row')).toContainText('Ended early — time in to restart');
    await expect(page.getByTestId('studio-slot-row').getByTestId('studio-timein')).toHaveCount(2);

    k.setToday(idleToday([show({ id: 'ep-done', status: 'DONE' })]));
    await page.clock.fastForward(15_100);
    await expect(page.getByTestId('studio-ended-early')).toHaveCount(0);
    await expect(page.getByTestId('studio-up-now')).toHaveCount(0);
    await expect(page.getByText('No open episode')).toBeVisible();
  });
});

test.describe('live-path schedule delete guard', () => {
  test('W-E9: deleting a show in overtime surfaces the 409 as an alert; the dialog stays busy while pending', async ({ page }) => {
    const now = new Date().toISOString();
    await page.route('**/api/auth/get-session', (route) =>
      json(route, {
        session: { id: 'mod-session', userId: 'mod-user', token: 't', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), createdAt: now, updatedAt: now },
        user: { id: 'mod-user', email: 'mod@example.test', name: 'Mod', handle: 'mod', role: 'MODERATOR', emailVerified: true, createdAt: now, updatedAt: now },
      }),
    );
    const show = {
      id: 'overtime-show',
      name: 'Overtime Hour',
      slug: 'overtime-hour',
      description: null,
      cadence: { kind: 'WEEKLY', days: ['MON'], start: '09:00', end: '10:00' },
      createdAt: now,
      updatedAt: now,
      roster: [{ id: 'r-ana', displayName: 'DJ Ana' }],
      hiatusFrom: null,
      hiatusUntil: null,
      hiatusReason: null,
    };
    await page.route('**/api/shows/admin', (route) => json(route, [show]));
    await page.route('**/api/shows/admin/occurrences**', (route) => json(route, []));
    await page.route(/\/api\/roster(\?.*)?$/, (route) =>
      json(route, [{ id: 'r-ana', displayName: 'DJ Ana', bio: null, photoUrl: null, isActive: true, createdAt: now }]),
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let deletes = 0;
    await page.route('**/api/shows/overtime-show', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      deletes += 1;
      await held;
      return json(route, { statusCode: 409, message: 'SHOW_AIRING: Overtime Hour is still on air (overtime) — end the episode before deleting the show.' }, 409);
    });

    await page.goto('/mod/schedule');
    await page.getByTestId('mod-schedule-cell').filter({ hasText: 'Overtime Hour' }).click();
    await page.getByTestId('show-delete').click();
    await page.getByTestId('show-delete-confirm-confirm').click();
    await expect.poll(() => deletes).toBe(1);
    // While the delete is in flight the edit dialog is busy: no saving over it.
    await expect(page.getByTestId('show-save')).toBeDisabled();
    await expect(page.getByTestId('show-delete')).toBeDisabled();

    release();
    await expect(appAlerts(page)).toHaveText('Overtime Hour is still on air (overtime) — end the episode before deleting the show.');
    await expect(page.getByTestId('show-save')).toBeEnabled();
    await expect(page.getByTestId('show-delete')).toBeEnabled();
  });
});

test('Handover: studio binds writes to the displayed show and ignores stale replies and events', async ({page}) => {
  const k = await kiosk(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const poll = {id: 'launch', question: 'Choose a track', isActive: true, options: [], totalVotes: 0, visibility: 'PUBLIC'};
  const chat = {id: 'message', content: 'From the booth', asBooth: true, episodeId: EPISODE, createdAt: iso(0)};
  await page.route('**/api/studio/polls', async route => {
    await held;
    await json(route, poll);
  });
  await page.route('**/api/studio/chat', route => json(route, chat));
  await page.route('**/api/studio/pin', route => json(route, {text: 'On the air', episodeId: EPISODE, expiresAtEpisodeEnd: true}));
  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  await expect.poll(() => k.snapshotRequests()).toBeGreaterThan(0);
  const posted = page.waitForRequest('**/api/studio/chat');
  await page.getByTestId('studio-chat-input').fill(chat.content);
  await page.getByTestId('studio-chat-submit').click();
  expect.soft((await posted).postDataJSON().expectedEpisodeId).toBe(EPISODE);
  await expect(page.getByTestId('studio-chat-feed')).toContainText(chat.content);
  const pinned = page.waitForRequest('**/api/studio/pin');
  await page.getByTestId('studio-pin-text').fill('On the air');
  await page.getByTestId('studio-pin-submit').click();
  expect.soft((await pinned).postDataJSON().expectedEpisodeId).toBe(EPISODE);
  await expect(page.getByTestId('studio-pinned-topic')).toHaveText('On the air');
  const launched = page.waitForRequest('**/api/studio/polls');
  await page.getByTestId('studio-poll-question').fill(poll.question);
  const launch = page.getByTestId('studio-poll-submit');
  await launch.click();
  expect.soft((await launched).postDataJSON().expectedEpisodeId).toBe(EPISODE);
  k.socket.emit('chat:hidden', {episodeId: 'other', id: chat.id});
  k.socket.emit('chat:new', {...chat, episodeId: 'other', id: 'old', content: 'Old show message'});
  k.socket.emit('topic:pinned', {episodeId: 'other', text: 'Wrong topic'});
  k.socket.emit('poll:updated', {...poll, id: 'old', episodeId: 'other'});
  k.socket.emit('poll:updated', {...poll, episodeId: EPISODE, isActive: false, totalVotes: 2});
  const card = page.getByTestId('studio-poll-launch');
  await expect(card).toContainText('Closed');
  release();
  await expect(launch).toBeEnabled();
  await expect(card).toContainText('Closed');
  await expect(card).toContainText('2 votes');
  await expect(page.getByTestId('studio-poll-old')).toHaveCount(0);
  await expect(page.getByTestId('studio-chat-feed')).not.toContainText('Old show message');
  await expect(page.getByTestId('studio-chat-feed')).toContainText(chat.content);
  await expect(page.getByTestId('studio-pinned-topic')).toHaveText('On the air');
});

test('Handover: rejected booth post remains a draft only until the displayed show ends', async ({page}) => {
  const k = await kiosk(page);
  await page.route('**/api/studio/chat', route => json(route, {message: 'The show changed. Refresh the console.'}, 409));
  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  const input = page.getByTestId('studio-chat-input');
  await input.fill('For the previous show');
  await input.press('Enter');
  await expect(appAlerts(page)).toContainText('The show changed');
  await expect(input).toHaveValue('For the previous show');
  await page.getByTestId('studio-poll-question').fill('Old poll');
  await page.getByTestId('studio-pin-text').fill('Old topic');
  k.setToday(idleToday([]));
  k.socket.emit('episode:ended', {episodeId: EPISODE});
  await expect(page.getByTestId('studio-console-idle')).toBeVisible();
  await expect(page.getByTestId('studio-chat-handover')).toContainText(/rejected/i);
  for (const action of ['poll', 'pin']) {
    await expect(page.getByTestId(`studio-${action}-handover`)).toContainText(/nothing was sent/i);
  }
  for (const field of ['studio-chat-input', 'studio-poll-question', 'studio-pin-text']) {
    await expect(page.getByTestId(field)).toHaveValue('');
  }
  for (const button of ['studio-chat-submit', 'studio-poll-submit', 'studio-pin-submit']) {
    await expect(page.getByTestId(button)).toBeDisabled();
  }
});

test('AC-W1: handover distinguishes pending, rejected and accepted writes without carrying drafts over', async ({page}) => {
  const k = await kiosk(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/studio/chat', async route => {
    if (route.request().postDataJSON().expectedEpisodeId === 'next-episode') {
      return json(route, {id: 'new', content: 'New chat', episodeId: 'next-episode', asBooth: true, createdAt: iso(0)});
    }
    await held;
    return json(route, {message: 'The show changed. Refresh Studio before submitting.'}, 409);
  });
  await page.route('**/api/studio/polls', async route => {
    await held;
    return json(route, {message: 'The show changed. Refresh Studio before submitting.'}, 409);
  });
  await page.route('**/api/studio/pin', async route => {
    await held;
    return json(route, {text: 'Old pin', episodeId: EPISODE, expiresAtEpisodeEnd: false});
  });

  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  await expect.poll(() => k.snapshotRequests()).toBeGreaterThan(0);
  const chat = page.getByTestId('studio-chat-input');
  const pin = page.getByTestId('studio-pin-text');
  const poll = page.getByTestId('studio-poll-question');
  await chat.fill('Old chat');
  await chat.press('Enter');
  await pin.fill('Old pin');
  await page.getByTestId('studio-pin-submit').click();
  await poll.fill('Old question');
  await page.getByTestId('studio-poll-submit').click();
  for (const action of ['chat', 'poll', 'pin']) {
    await expect(page.getByTestId(`studio-${action}-submit`)).toBeDisabled();
  }

  const next = openEpisodeToday();
  next.episode = {...next.episode as object, id: 'next-episode'};
  next.todayShows = [show({id: 'next-episode', status: 'ON_AIR', showName: 'Next show'})];
  k.setToday(next);
  k.socket.emit('episode:started', {episodeId: 'next-episode'});
  await expect(page.getByTestId('studio-console-show')).toHaveText('Next show');
  for (const field of [chat, poll, pin]) await expect(field).toHaveValue('');
  const outcome = (action: string) => page.getByTestId(`studio-${action}-handover`);
  for (const action of ['chat', 'poll', 'pin']) {
    await expect(outcome(action)).toHaveRole('status');
    await expect(outcome(action)).toContainText(/pending/i);
  }

  await chat.fill('New chat');
  await chat.press('Enter');
  await expect(page.getByTestId('studio-chat-feed')).toContainText('New chat');
  await poll.fill('New question');
  await pin.fill('New topic');
  const focus = page.getByRole('button', {name: 'Focus booth chat'});
  await focus.click();
  await chat.fill('Next draft');
  release();
  await expect(page.getByTestId('chat-focus-dialog').getByTestId('studio-chat-handover')).toContainText(/rejected/i);
  await expect(chat).toBeFocused();
  await chat.press('Escape');
  await expect(focus).toBeFocused();
  await expect(outcome('poll')).toContainText(/rejected/i);
  await expect(outcome('pin')).toContainText(/accepted/i);
  await expect(chat).toHaveValue('Next draft');
  await expect(poll).toHaveValue('New question');
  await expect(pin).toHaveValue('New topic');
  await expect(page.getByText(/Old chat|Old question|Old pin/)).toHaveCount(0);
  await expect(appAlerts(page)).toHaveCount(0);
});

test('Review: idle controls cannot overwrite a queued outcome and a later failure clears success', async ({page}) => {
  const k = await kiosk(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/studio/chat', async route => {
    const {content, expectedEpisodeId} = route.request().postDataJSON();
    if (content === 'First') await gate;
    if (content === 'Rejected') return json(route, {message: 'The show changed.'}, 409);
    return json(route, {episodeId: expectedEpisodeId, id: content, content, asBooth: true, createdAt: iso(0)});
  });
  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  const chat = page.getByTestId('studio-chat-input');
  await chat.fill('First');
  const sent = page.waitForRequest('**/api/studio/chat');
  await chat.press('Enter');
  await sent;
  await expect(chat).not.toBeEditable();
  await expect(chat).toBeFocused();
  k.setToday(idleToday([]));
  k.socket.emit('episode:ended', {episodeId: EPISODE});
  await expect(page.getByTestId('studio-console-idle')).toBeVisible();
  for (const control of [chat, page.getByTestId('studio-poll-question'), page.locator('#studio-poll-options'), page.getByTestId('studio-pin-text'), page.locator('#studio-pin-auto-expire')]) {
    await expect(control).toBeDisabled();
  }
  const next = openEpisodeToday();
  next.episode = {...next.episode as object, id: 'next-episode'};
  k.setToday(next);
  k.socket.emit('episode:started', {episodeId: 'next-episode'});
  await expect(chat).toBeEditable();
  release();
  await expect(page.getByTestId('studio-chat-handover')).toContainText('accepted');
  await chat.fill('Second');
  await chat.press('Enter');
  await expect(page.getByText('Booth chat posted.')).toBeVisible();
  await chat.fill('Rejected');
  await chat.press('Enter');
  await expect(appAlerts(page)).toContainText('The show changed.');
  await expect(page.getByText('Booth chat posted.')).toHaveCount(0);
  await expect(chat).toHaveValue('Rejected');
  await expect(chat).toBeFocused();
});

test('Review: legacy hide removes booth chat even if the snapshot is unavailable', async ({page}) => {
  const k = await kiosk(page, {recentChat: [{id:'legacy', episodeId:EPISODE, content:'Remove this', asBooth:true, createdAt:iso(0)}]});
  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  const feed = page.getByTestId('studio-chat-feed');
  await expect(feed).toContainText('Remove this');
  await page.route('**/api/episodes/*/engagement-snapshot', route => json(route, {}, 503));
  k.socket.emit('chat:hidden', {id:'legacy'});
  await expect(feed).not.toContainText('Remove this');
});

for (const legacy of [true, false]) {
  test(`Moderation: a delayed POST cannot restore a ${legacy ? 'legacy' : 'scoped'} hidden message`, async ({page}) => {
    const k = await kiosk(page);
    const message = {episodeId: EPISODE, id: 'moderated', asBooth: true, content: 'Hidden before reply', createdAt: iso(0)};
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/studio/chat', async route => {
      await gate;
      await json(route, message, 201);
    });
    await page.goto('/studio');
    await page.getByTestId('studio-seg-console').click();
    await expect.poll(() => k.snapshotRequests()).toBeGreaterThan(0);
    const input = page.getByTestId('studio-chat-input');
    const feed = page.getByTestId('studio-chat-feed');
    await input.fill(message.content);
    const sent = page.waitForRequest('**/api/studio/chat');
    await input.press('Enter');
    await sent;
    k.socket.emit('chat:new', message);
    await expect(feed).toContainText(message.content);
    k.socket.emit('chat:hidden', legacy ? {id: message.id} : {id: message.id, episodeId: EPISODE});
    await expect(feed).not.toContainText(message.content);
    release();
    await expect(input).toHaveValue('');
    await expect(feed).not.toContainText(message.content);
    k.socket.emit('chat:new', message);
    k.socket.emit('chat:new', {...message, id:'other', content:'Still connected'});
    await expect(feed).toContainText('Still connected');
    await expect(feed).not.toContainText(message.content);
  });
}

test('Draft feedback: a rejected keyboard poll keeps focus and validation clears success', async ({page}) => {
  await kiosk(page);
  await page.route('**/api/studio/polls', route => json(route, {message:'The poll was rejected.'}, 409));
  await page.route('**/api/studio/chat', route => json(route, {episodeId:EPISODE, id:'first', content:'First', asBooth:true, createdAt:iso(0)}, 201));
  await page.goto('/studio');
  await page.getByTestId('studio-seg-console').click();
  const question = page.getByTestId('studio-poll-question');
  await question.fill('Still editable?');
  await question.press('Enter');
  await expect(appAlerts(page)).toContainText('The poll was rejected.');
  await expect.soft(question).toBeFocused();
  await expect(question).toHaveValue('Still editable?');
  const chat = page.getByTestId('studio-chat-input');
  await chat.fill('First');
  await chat.press('Enter');
  await expect(page.getByText('Booth chat posted.')).toBeVisible();
  await chat.fill('x'.repeat(501));
  await chat.press('Enter');
  await expect(appAlerts(page)).toHaveCount(2);
  await expect(page.getByText('Booth chat posted.')).toHaveCount(0);
});
