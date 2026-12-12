import { expect, test } from '@playwright/test';
import { json, manifestBody, mockEngagement, mockManifest, mockSocket, mockVerifiedListener } from './_live-path-mocks';

test('RT-2: push wakes off-air and turns episodes without HTTP polling or listener membership', async ({ page }) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const manifest = await mockManifest(page, manifestBody({status: 'OFF_AIR', episodeId: null}));
  await page.goto('/listen');
  await expect(page.getByTestId('player-status')).toHaveText('OFF_AIR');
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  socket.emit('stream:manifest', manifestBody({showName: 'Recovered Hour', url: 'http://localhost:3230/test.m3u8'}));
  await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  await expect(page.getByTestId('player-play')).toBeEnabled();
  const baseline = manifest.requests();
  for (let i = 0; i < 4; i++) {
    await page.clock.fastForward(15_000);
    socket.emit('stream:manifest', manifestBody({episodeId: 'next-episode', showName: 'Next Hour'}));
    await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  }
  await expect.poll(() => socket.received().filter(e => e.event === 'episode:join').some(e => (e.payload as {episodeId: string}).episodeId === 'next-episode')).toBe(true);
  expect(manifest.requests()).toBe(baseline);
  expect(socket.received().filter(e => e.event === 'listening:join')).toEqual([]);
  await page.screenshot({path: 'test-results/realtime-golden.png', fullPage: true});
});

test('RT-3: a silent socket falls back and an older HTTP read cannot undo a newer push', async ({ page }) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const manifest = await mockManifest(page, manifestBody());
  await page.goto('/listen');
  await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const baseline = manifest.requests();
  let release: (() => void) | undefined;
  await page.route('**/api/stream/manifest', async route => {
    await new Promise<void>(resolve => { release = resolve; });
    await json(route, manifestBody({status: 'OFF_AIR', episodeId: null})).catch(() => {});
  });
  await page.clock.fastForward(40_000);
  await expect.poll(() => !!release).toBe(true);
  socket.emit('stream:manifest', manifestBody({episodeId: 'newer', showName: 'Newer Show'}));
  await expect.poll(() => socket.received().some(e => e.event === 'episode:join' && (e.payload as {episodeId: string}).episodeId === 'newer')).toBe(true);
  release?.();
  await page.waitForTimeout(100);
  await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  expect(baseline).toBeGreaterThan(0);
  await page.screenshot({path: 'test-results/realtime-edge.png', fullPage: true});
});

test('RT-2 controls: connected delivery stops routine reads and invalidation recovers persisted controls', async ({ page }) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  await mockManifest(page, manifestBody());
  let reads = 0;
  let paused = false;
  await page.route('**/api/episodes/*/controls', route => {
    reads++;
    return json(route, {episodeId: 'live-path-episode', chatPaused: paused, submissionsPaused: false, staffChatFrozen: false, staffGuestsDisabled: false});
  });
  await page.goto('/listen');
  const input = page.locator('form[aria-label="Desktop chat input"]').getByTestId('listen-chat-input');
  await expect(input).toBeEnabled();
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const baseline = reads;
  for (let i = 0; i < 3; i++) {
    await page.clock.fastForward(15_000);
    socket.emit('stream:manifest', manifestBody());
    await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  }
  expect(reads).toBe(baseline);
  paused = true;
  socket.emit('engagement:controls', {episodeId: 'live-path-episode'});
  await expect(input).toHaveCount(0);
  await expect(page.getByText("Listener chat is paused by the booth for this episode.").first()).toBeVisible();
});

test('RT-2 lifecycle: authoritative push reopens a resumed episode without terminal-marker polling', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const manifest = await mockManifest(page, manifestBody());
  await page.goto('/listen');
  const input = page.locator('form[aria-label="Desktop chat input"]').getByTestId('listen-chat-input');
  await expect(input).toBeEnabled();
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  socket.emit('stream:manifest', manifestBody());
  await page.waitForTimeout(50);
  manifest.set(manifestBody({status: 'STATION_ROTATION'}));
  socket.emit('episode:ended', {episodeId: 'live-path-episode'});
  await expect(input).toHaveCount(0);
  socket.emit('stream:manifest', manifestBody());
  await page.waitForTimeout(50);
  await page.clock.runFor(1);
  await expect(input).toBeEnabled();
});

test('RT-2 lifecycle: a manifest read that began before the end cannot reopen engagement', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  await mockManifest(page, manifestBody());
  await page.goto('/listen');
  const input = page.locator('form[aria-label="Desktop chat input"]').getByTestId('listen-chat-input');
  await expect(input).toBeEnabled();
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  let release: (() => void) | undefined;
  await page.route('**/api/stream/manifest', async route => {
    if (release) return route.fallback();
    await new Promise<void>(resolve => { release = resolve; });
    await json(route, manifestBody()).catch(() => {});
  });
  await page.clock.fastForward(40_000);
  await expect.poll(() => !!release).toBe(true);
  socket.emit('episode:ended', {episodeId: 'live-path-episode'});
  await expect(input).toHaveCount(0);
  await page.evaluate(() => {
    const flag = window as unknown as {composerReturned?: boolean};
    new MutationObserver(() => {
      if (document.querySelector('form[aria-label="Desktop chat input"] [data-testid="listen-chat-input"]')) flag.composerReturned = true;
    }).observe(document.body, {childList: true, subtree: true});
  });
  release?.();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as {composerReturned?: boolean}).composerReturned ?? false)).toBe(false);
  await expect(input).toHaveCount(0);
});

test('RT-2 lifecycle: a manifest read that began after the end still reopens a resumed episode', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const manifest = await mockManifest(page, manifestBody());
  await page.goto('/listen');
  const input = page.locator('form[aria-label="Desktop chat input"]').getByTestId('listen-chat-input');
  await expect(input).toBeEnabled();
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  socket.emit('episode:ended', {episodeId: 'live-path-episode'});
  await expect(input).toHaveCount(0);
  const baseline = manifest.requests();
  await page.clock.fastForward(40_000);
  await expect.poll(() => manifest.requests()).toBeGreaterThan(baseline);
  await expect(input).toBeEnabled();
});

test('RT-3: a rejected room admission retries on the same socket before snapshot recovery', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  const messages: unknown[] = [];
  await mockEngagement(page, messages);
  const socket = await mockSocket(page, {rejectEpisodeJoins: 1});
  await mockManifest(page, manifestBody());
  await page.goto('/listen');
  await expect.poll(() => socket.received().filter(e => e.event === 'episode:join').length).toBe(1);
  const connections = socket.connections();
  messages.push({id: 'missed', content: 'Recovered after admission', createdAt: new Date().toISOString(), author: {handle: 'listener'}});
  await page.clock.fastForward(1_500);
  await expect(page.getByText('Recovered after admission').first()).toBeVisible();
  expect(socket.connections()).toBe(connections);
  expect(socket.received().filter(e => e.event === 'episode:join')).toHaveLength(2);
});

test('RT-3 controls: a failed read recovers while the transport stays connected', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  await mockManifest(page, manifestBody());
  let failing = true;
  let failures = 0;
  await page.route('**/api/episodes/*/controls', route => {
    if (failing) { failures++; return json(route, {message:'temporary outage'}, 503); }
    return json(route, {episodeId:'live-path-episode', chatPaused:true, submissionsPaused:false, staffChatFrozen:false, staffGuestsDisabled:false});
  });
  await page.goto('/listen');
  await expect.poll(() => failures).toBeGreaterThan(0);
  await expect.poll(() => socket.connections()).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const connections = socket.connections();
  failing = false;
  for (let i = 0; i < 4; i++) {
    await page.clock.fastForward(15_000);
    socket.emit('stream:manifest', manifestBody());
    await page.waitForTimeout(20);
  }
  await expect(page.getByText('Listener chat is paused by the booth for this episode.').first()).toBeVisible();
  expect(socket.connections()).toBe(connections);
});

test('RT-3 controls: successful room admission recovers controls changed while admission was rejected', async ({page}) => {
  await page.clock.install();
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page, {rejectEpisodeJoins: 1});
  await mockManifest(page, manifestBody());
  let paused = false;
  await page.route('**/api/episodes/*/controls', route =>
    json(route, {episodeId: 'live-path-episode', chatPaused: paused, submissionsPaused: false, staffChatFrozen: false, staffGuestsDisabled: false}));
  await page.goto('/listen');
  const input = page.locator('form[aria-label="Desktop chat input"]').getByTestId('listen-chat-input');
  await expect(input).toBeEnabled();
  await expect.poll(() => socket.received().filter(e => e.event === 'episode:join').length).toBe(1);
  // The booth pauses chat while this listener is outside the episode room,
  // so the engagement:controls event for that change never reaches it.
  paused = true;
  await page.clock.fastForward(1_500);
  await expect.poll(() => socket.received().filter(e => e.event === 'episode:join').length).toBe(2);
  for (let i = 0; i < 4; i++) {
    await page.clock.fastForward(15_000);
    socket.emit('stream:manifest', manifestBody());
    await expect(page.getByTestId('player-status')).toHaveText('LIVE');
  }
  await expect(input).toHaveCount(0);
  await expect(page.getByText('Listener chat is paused by the booth for this episode.').first()).toBeVisible();
});

const livePoll = {
  id: 'new-poll', question: 'Choose a track', visibility: 'PUBLIC', isActive: true, totalVotes: 0,
  options: [{id: 'a', text: 'Alpha', voteCount: 0}, {id: 'b', text: 'Beta', voteCount: 0}],
};

test('Handover: only the new episode can change listener chat, poll and pin', async ({page}) => {
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const manifest = await mockManifest(page, manifestBody());
  await page.goto('/listen');
  const joined = (id: string) => socket.received().some(e =>
    e.event === 'episode:join' && (e.payload as {episodeId: string}).episodeId === id);
  const old = 'live-path-episode';
  const episodeId = 'next-episode';
  await expect.poll(() => joined(old)).toBe(true);
  const next = manifestBody({ episodeId, showName: 'Next show' });
  manifest.set(next);
  socket.emit('stream:manifest', next);
  await expect.poll(() => joined(episodeId)).toBe(true);
  const chat = {episodeId, id: 'current', asBooth: true, content: 'New show message'};
  socket.emit('chat:new', chat);
  socket.emit('topic:pinned', {episodeId, text: 'Current topic'});
  socket.emit('poll:updated', {...livePoll, episodeId});
  socket.emit('chat:hidden', {episodeId: old, id: chat.id});
  socket.emit('chat:new', {...chat, episodeId: old, id: 'old', content: 'Old show message'});
  socket.emit('topic:pinned', {episodeId: old, text: 'Wrong topic'});
  socket.emit('poll:updated', {...livePoll, id: 'old', episodeId: old, question: 'Wrong question'});
  socket.emit('chat:new', {...chat, id: 'last', content: 'Events delivered'});
  const feed = page.getByTestId('engagement-chat-feed');
  await expect(feed).toContainText('Events delivered');
  await expect(feed).not.toContainText('Old show message');
  await expect(feed).toContainText(chat.content);
  await expect(page.getByTestId('engagement-pinned-topic')).toContainText('Current topic');
  await expect(page.getByTestId('engagement-poll')).toContainText(livePoll.question);
  socket.emit('chat:hidden', {episodeId, id: chat.id});
  await expect(feed).not.toContainText(chat.content);
});

test('Handover: delayed vote success keeps the latest closed poll and my selection', async ({page}) => {
  await mockVerifiedListener(page);
  await mockEngagement(page);
  const socket = await mockSocket(page);
  const episodeId = 'live-path-episode';
  await mockManifest(page, manifestBody());
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const voted = {...livePoll, totalVotes: 1, options: [{...livePoll.options[0], voteCount: 1}, livePoll.options[1]]};
  await page.route('**/api/polls/*/vote', async route => {
    await held;
    await json(route, voted);
  });
  await page.goto('/listen');
  await expect.poll(() => socket.received().some(e => e.event === 'episode:join')).toBe(true);
  socket.emit('poll:updated', {...livePoll, episodeId});
  const first = page.getByTestId('engagement-poll-option').first();
  const sent = page.waitForRequest('**/api/polls/*/vote');
  await first.press('Enter');
  await sent;
  const closed = {...voted, episodeId, isActive: false, totalVotes: 2,
    options: [voted.options[0], {...voted.options[1], voteCount: 1}]};
  socket.emit('poll:updated', closed);
  const poll = page.getByTestId('engagement-poll');
  await expect(poll).toContainText('Poll closed · 2 votes');
  release();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toBeDisabled();
  await expect(poll).toContainText('Poll closed · 2 votes');
});

test('Review: legacy hide removes listener chat during a snapshot outage', async ({page}) => {
  await mockVerifiedListener(page);
  await mockEngagement(page, [{id:'legacy', content:'Remove this', asBooth:true, createdAt:new Date().toISOString()}]);
  const socket = await mockSocket(page);
  await mockManifest(page, manifestBody());
  await page.goto('/listen');
  const feed = page.getByTestId('engagement-chat-feed');
  await expect(feed).toContainText('Remove this');
  await expect.poll(() => socket.received().some(e => e.event === 'episode:join')).toBe(true);
  await page.route('**/api/episodes/*/engagement-snapshot', route => json(route, {}, 503));
  socket.emit('chat:hidden', {id:'legacy'});
  await expect(feed).not.toContainText('Remove this');
});
