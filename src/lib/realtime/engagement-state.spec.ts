import { describe, expect, it } from "vitest";
import type { EpisodeEngagementSnapshotDto, PollResponseDto } from "@/lib/api/model";
import {
  emptyEngagementState,
  mergeEngagementSnapshot,
  mergePoll,
  receiptMatchesEpisode,
} from "./engagement-state";

const poll = (id: string, question: string): PollResponseDto =>
  ({ id, question } as PollResponseDto);

const snapshot = (): EpisodeEngagementSnapshotDto => ({
  episodeId: "episode-a",
  capturedAt: "2026-08-29T08:00:00.000Z",
  hype: {episodeId: "episode-a",capturedAt: "2026-08-29T08:00:00.000Z", windowSeconds:60, count:0,trend:"flat",buckets:[]},
  recentChat: [
    {
      id: "chat-snapshot",
      content: "Already here",
      asBooth: false,
      createdAt: "2026-08-29T07:59:00.000Z",
      author: { handle: "listener", name: "Listener" },
    },
  ],
  polls: [poll("poll-1", "Snapshot question")],
  pinnedTopic: {
    episodeId: "episode-a",
    text: "Snapshot pin",
    expiresAt: "2099-08-29T09:00:00.000Z",
    expiresAtEpisodeEnd: true,
  },
  reactions: [
    { emoji: "🔥", count: 4 },
    { emoji: "💙", count: 2 },
  ],
  upNext: [
    {
      id: "queue-snapshot",
      type: "REQUEST",
      text: "Snapshot request",
      recipient: null,
      by: "listener",
      createdAt: "2026-08-29T07:58:00.000Z",
    },
  ],
});

describe("emptyEngagementState", () => {
  it("creates a fully empty episode-scoped state", () => {
    expect(emptyEngagementState("episode-b")).toEqual({
      episodeId: "episode-b",
      messages: [],
      livePolls: [],
      selectedOptions: {},
      receipts: [],
      upNext: [],
      pinnedTopic: null,
      hype: { count: 0, trend: "flat", stale: true, buckets: [] },
    });
  });

  it("returns fresh collections for each episode", () => {
    const first = emptyEngagementState("episode-a");
    const second = emptyEngagementState("episode-b");
    expect(first.messages).not.toBe(second.messages);
    expect(first.selectedOptions).not.toBe(second.selectedOptions);
  });
});

describe("receiptMatchesEpisode", () => {
  const receipt = { episodeId: "episode-a", itemId: "item-1", status: "QUEUED" };

  it("accepts only the active episode", () => {
    expect(receiptMatchesEpisode(receipt, "episode-a")).toBe(true);
    expect(receiptMatchesEpisode(receipt, "episode-b")).toBe(false);
    expect(receiptMatchesEpisode(receipt, null)).toBe(false);
  });
});

describe("mergeEngagementSnapshot", () => {
  it("hydrates a matching episode while retaining only live entries by id", () => {
    const current = {
      ...emptyEngagementState("episode-a"),
      messages: [
        { id: "chat-live", name: "Live", body: "Just arrived" },
        { id: "chat-stale", name: "Stale", body: "No longer public" },
      ],
      livePolls: [poll("poll-1", "Live replacement"), poll("poll-live", "Live only")],
      upNext: [
        { id: "queue-live", type: "MESSAGE", text: "Live request" },
        { id: "queue-stale", type: "MESSAGE", text: "No longer queued" },
      ],
    };

    const result = mergeEngagementSnapshot(current, snapshot(), {
      preserveLiveIds: new Set(["chat-live", "poll-1", "poll-live", "queue-live"]),
    });

    expect(result.messages.map((message) => message.id)).toEqual([
      "chat-snapshot",
      "chat-live",
    ]);
    expect(result.livePolls).toEqual([
      poll("poll-1", "Live replacement"),
      poll("poll-live", "Live only"),
    ]);
    expect(result.upNext.map((item) => item.id)).toEqual([
      "queue-snapshot",
    ]);
    expect(result.hype).toEqual({...snapshot().hype,stale:false});
    expect(result.pinnedTopic).toEqual({
      text: "Snapshot pin",
      expiresAt: "2099-08-29T09:00:00.000Z",
    });
  });

  it("drops chat, poll, queue, pin, and hype state absent from an authoritative snapshot", () => {
    const current = {
      ...emptyEngagementState("episode-a"),
      messages: [{ id: "chat-stale", name: "Stale", body: "Hidden while away" }],
      livePolls: [poll("poll-stale", "Closed while away")],
      upNext: [{ id: "queue-stale", type: "MESSAGE", text: "Acted on while away" }],
      pinnedTopic: { text: "Expired while away" },
      hype: { count: 99, trend: "up" },
    };

    const result = mergeEngagementSnapshot(current, snapshot());

    expect(result.messages.map((message) => message.id)).toEqual(["chat-snapshot"]);
    expect(result.livePolls).toEqual([poll("poll-1", "Snapshot question")]);
    expect(result.upNext.map((item) => item.id)).toEqual(["queue-snapshot"]);
    expect(result.pinnedTopic).toEqual({
      text: "Snapshot pin",
      expiresAt: "2099-08-29T09:00:00.000Z",
    });
    expect(result.hype).toEqual({...snapshot().hype,stale:false});
  });

  it("does not let a late snapshot replace pin or hype updated by a socket event", () => {
    const current = {
      ...emptyEngagementState("episode-a"),
      pinnedTopic: { text: "Live pin" },
      hype: { count: 9, trend: "up" },
    };

    const result = mergeEngagementSnapshot(current, snapshot(), {
      preserveLiveScalars: true,
    });

    expect(result.pinnedTopic).toEqual({ text: "Live pin" });
    expect(result.hype).toEqual({ count: 9, trend: "up" });
  });

  it("ignores a snapshot for another episode", () => {
    const current = {
      ...emptyEngagementState("episode-a"),
      messages: [{ id: "chat-live", name: "Live", body: "Keep me" }],
    };

    const result = mergeEngagementSnapshot(current, {
      ...snapshot(),
      episodeId: "episode-b",
    });

    expect(result).toBe(current);
  });
});

it("takes the authoritative oldest five, with deterministic ID ties, without resurrecting handled live entries", () => {
  const snap = snapshot();
  snap.upNext = Array.from({ length: 7 }, (_, i) => ({ ...snap.upNext[0], id: `q${7-i}`, createdAt: "2026-08-29T07:58:00.000Z" }));
  const current = { ...emptyEngagementState("episode-a"), upNext: [{ id: "handled", type: "REQUEST", text: "Handled while loading" }] };
  const result = mergeEngagementSnapshot(current, snap, { preserveLiveIds: new Set(["handled"]) });
  expect(result.upNext.map(item => item.id)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
});

it('hydrates authoritative measured bins instead of lifetime reaction totals', () => {
 const bins=Array.from({length:12},(_,i)=>({startedAt:new Date(i*5000).toISOString(),count:0}));
 const hype={episodeId:'episode-a',capturedAt:new Date().toISOString(),windowSeconds:60 as const,count:0,trend:'flat' as const,buckets:bins};
 const result=mergeEngagementSnapshot(emptyEngagementState('episode-a'),{...snapshot(),hype});
 expect(result.hype).toEqual({...hype,stale:false});
});
it('does not preserve hype when only a pin event arrived during recovery', () => {
 const result=mergeEngagementSnapshot({...emptyEngagementState('episode-a'),pinnedTopic:{text:'new'},hype:{count:99,trend:'up'}},snapshot(),{preservePin:true});
 expect(result.pinnedTopic?.text).toBe('new');expect(result.hype.count).toBe(0);
});

it('does not resurrect an already expired pin from a delayed snapshot',()=>{
 const snap=snapshot();snap.pinnedTopic!.expiresAt='2000-01-01T00:00:00Z';
 expect(mergeEngagementSnapshot(emptyEngagementState('episode-a'),snap).pinnedTopic).toBeNull();
});

describe('poll response ordering', () => {
  const launched = {...poll('poll-1', 'Favourite track?'), isActive: true, totalVotes: 0};
  const voted = {...launched, totalVotes: 2};
  const closed = {...voted, isActive: false};

  it('accepts votes and closure but never lets older results roll them back', () => {
    expect(mergePoll([launched], voted)).toEqual([voted]);
    expect(mergePoll([voted], launched)).toEqual([voted]);
    expect(mergePoll([voted], closed)).toEqual([closed]);
    expect(mergePoll([closed], voted)).toEqual([closed]);
    expect(mergePoll([closed], {...launched, id: 'new'})).toEqual([{...launched, id: 'new'}, closed]);
  });

  it('keeps a closed poll across an older snapshot and accepts newer snapshot totals during a live update', () => {
    const current = {...emptyEngagementState('episode-a'), livePolls: [closed]};
    expect(mergeEngagementSnapshot(current, {...snapshot(), polls: [voted]}).livePolls).toEqual([closed]);
    expect(mergeEngagementSnapshot({...current, livePolls: [launched]}, {...snapshot(), polls: [voted]},
      {preserveLiveIds: new Set([launched.id])}).livePolls).toEqual([voted]);
  });
});
