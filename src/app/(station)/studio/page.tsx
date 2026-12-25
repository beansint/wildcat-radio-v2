"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Flame,
  LogOut,
  MessageCircle,
  Pin,
  Radio,
  RefreshCw,
  Send,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import { Controller, useForm, type FieldValues, type UseFormReturn } from "react-hook-form";
import { z } from "zod";
import {
  clearStationSession,
  closePoll,
  createPoll,
  getStationSession,
  postBoothChat,
  setPinnedTopic,
  getGetStudioTodayQueryKey,
  useGetStudioToday,
  getEpisodeEngagementSnapshot,
} from "@/lib/api/client";
import { getApiErrorMessage } from "@/lib/api/error-message";
import type {
  ChatMessageResponseDto,
  PollResponseDto,
  StudioTodayDto,
} from "@/lib/api/model";
import { acquireSocket, type SocketLease } from "@/lib/realtime/socket";
import { useStream } from "@/lib/stream/stream-context";
import { joinPresenceWithSnapshot } from "@/lib/realtime/presence-recovery";
import { activePin, measuredBarHeights, SnapshotRecovery } from "@/lib/realtime/snapshot-recovery";
import { mergePoll, mergeSnapshotPolls, type HypeState, type PinnedTopic } from "@/lib/realtime/engagement-state";
import { isAuthFailure, mergeSnapshotChat } from "@/lib/studio/console-snapshot";
import { type KioskBroadcastStatus } from "@/components/studio/broadcast-badge";
import type { Socket } from "socket.io-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AttendancePanel } from "@/components/studio/attendance-panel";
import { KioskHeader } from "@/components/studio/kiosk-header";
import { SubTimeInDialog } from "@/components/studio/sub-timein-dialog";
import { pushToast } from "@/components/listen/toast";
import { TransitionAnnouncer, type TransitionAnnouncement } from "@/components/studio/transition-announcer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SubmissionInbox } from "@/components/studio/submission-inbox";
import { StudioEngagementControls } from "@/components/studio/engagement-controls";
import { ChatFrame, NewMessagesJump } from "@/components/listen/chat-frame";
import { actOnSubmission, getConsoleQueue, type QueueAction } from "@/lib/engagement/api";
import { queueActionMessage } from "@/lib/engagement/queue-policy";
import { episodeTransition, openShowName } from "@/lib/studio/show-transition";

/** How long the hand-over announcement stays up (FE#132 F4). */
const TRANSITION_MS = 6_000;

const pollSchema = z.object({
  question: z.string().trim().min(1, "Add a poll question.").max(200),
  options: z
    .string()
    .refine(
      (value) => {
        const options = value.split("\n").map((line) => line.trim()).filter(Boolean);
        return options.length >= 2 && options.length <= 6;
      },
      "Add two to six options.",
    ),
  visibility: z.enum(["PUBLIC", "ANONYMOUS"]),
});

const pinSchema = z.object({
  text: z.string().trim().min(1, "Add a pinned topic.").max(280),
  expiresAtEpisodeEnd: z.boolean(),
});

const chatSchema = z.object({
  content: z.string().trim().min(1, "Add a booth chat message.").max(500),
});

type PollForm = z.input<typeof pollSchema>;
type PinForm = z.infer<typeof pinSchema>;
type ChatForm = z.infer<typeof chatSchema>;
type ForEpisode<T> = T & { expectedEpisodeId: string };

type ActionScope = {episodeId: string | null; unlocked: boolean; recovery: SnapshotRecovery; hiddenChatIds: Set<string>};
type Handover = {scope: ActionScope; outcome: "pending" | "accepted" | "rejected" | "unconfirmed" | "unsent"};

function failureOutcome(error: Error) {
  return /^4\d\d\s/.test(error.message) ? "rejected" : "unconfirmed";
}

// Keep only the outcome at handover. The next DJ must never see the draft,
// its server error body, or a way to resubmit it to the new episode.
function useDraftMutation<T extends FieldValues, Result>(
  scope: ActionScope,
  form: UseFormReturn<T>,
  mutationFn: (values: ForEpisode<T>) => Promise<Result>,
  onSuccess: (result: Result, submitted: ActionScope) => void,
) {
  const [notice, setNotice] = useState<Handover | null>(null);
  const { isDirty } = form.formState;
  const mutation = useMutation({
    mutationFn,
    // Detached pending requests reschedule collection until they settle.
    gcTime: 30_000,
    onMutate: () => scope,
    onSuccess: (result, _values, submitted) => onSuccess(result, submitted),
    // Mutation-level callbacks still run after reset or another submission.
    onSettled: (_result, error, _values, submitted) => {
      setNotice(prev => prev && prev.scope === submitted
        ? {scope: submitted, outcome: error ? failureOutcome(error) : "accepted"}
        : prev);
    },
  });

  const [previous, setPrevious] = useState(scope);
  if (previous !== scope) {
    setPrevious(scope);
    if (!scope.unlocked) setNotice(null);
    else if (mutation.context && (mutation.isPending || mutation.error)) {
      setNotice({
        scope: mutation.context,
        outcome: mutation.error ? failureOutcome(mutation.error) : "pending",
      });
    } else if (isDirty) setNotice({scope: previous, outcome: "unsent"});
  }

  const { reset } = form;
  const { reset: resetMutation } = mutation;
  useLayoutEffect(() => {
    reset();
    resetMutation();
  }, [scope, reset, resetMutation]);

  useEffect(() => {
    if (!notice || notice.outcome === "pending") return;
    const timer = window.setTimeout(() => setNotice(null), 20_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return {...mutation, notice};
}

const handoverLabels = {chat: "Booth message", pin: "Pin change", poll: "Poll"};
const handoverCopy = {
  pending: "pending for the previous show. This form was cleared.",
  accepted: "accepted for the previous show.",
  rejected: "rejected for the previous show. The draft was cleared.",
  unconfirmed: "could not be confirmed for the previous show. Check before resending.",
  unsent: "draft cleared when the show changed. Nothing was sent.",
};

function HandoverStatus({action, notice}: {action: keyof typeof handoverLabels; notice: Handover | null}) {
  return (
    <div role="status" aria-atomic="true" data-testid={`studio-${action}-handover`} className="text-sm font-semibold empty:sr-only">
      {notice && `${handoverLabels[action]} ${handoverCopy[notice.outcome]}`}
    </div>
  );
}

/** First truthy message wins — keeps each form to a single role="alert" region. */
function firstError(...messages: Array<string | null | undefined>) {
  return messages.find((message): message is string => Boolean(message)) ?? null;
}

function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="rounded-xl border px-3 py-2 text-sm font-semibold"
      style={{
        borderColor: "var(--destructive)",
        background: "color-mix(in srgb, var(--destructive) 12%, transparent)",
        color: "var(--destructive)",
      }}
    >
      {message}
    </div>
  );
}

export default function StudioPage() {
  const queryClient = useQueryClient();
  const [polls, setPolls] = useState<PollResponseDto[]>([]);
  const [hype, setHype] = useState<HypeState>({ count: 0, trend: "flat", stale: true, buckets: [] });
  const [pin, setPin] = useState<PinnedTopic | null>(null);
  const pinnedTopic = pin?.text ?? "";
  const [messages, setMessages] = useState<ChatMessageResponseDto[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  // Attendance is the default surface (booth kiosk convention). Console mode
  // is available after the cookie-backed station handoff.
  const [mode, setMode] = useState<"attendance" | "console">("attendance");
  // FE#46 — the substitution dialog is owned by the page rather than by
  // `AttendancePanel`, so the kiosk header's "add a DJ" button opens the same
  // dialog the attendance table does. (Toasts go through the app-wide host in
  // `StreamProvider`; see `components/listen/toast.tsx`.)
  const [subDialogOpen, setSubDialogOpen] = useState(false);

  // Cookie-backed session check. `GET /studio/session` always resolves 200 with
  // `{ active }` — `active: true` means the httpOnly `wc_station` cookie is
  // present and valid; `active: false` means locked.
  //
  // #127 — a 503 / network blip used to land on the "Open the dashboard from
  // WildCat Studio" lock screen, which tells the booth to redo the handoff
  // when nothing is wrong with it. Retry transient failures; only a real
  // 401/403 (or `active: false`) is a lock. Otherwise: "Can't reach server".
  const sessionQuery = useQuery({
    queryKey: ["station-session"],
    queryFn: () => getStationSession(),
    retry: (failureCount, error) => !isAuthFailure(error) && failureCount < 2,
    refetchOnWindowFocus: false,
  });
  const unlocked = sessionQuery.data?.active === true;
  const sessionUnreachable =
    sessionQuery.isError && !isAuthFailure(sessionQuery.error) && sessionQuery.data === undefined;

  // Same query key `AttendancePanel` uses, so React Query dedupes the two
  // callers onto a single request rather than polling `/studio/today` twice.
  const todayQuery = useGetStudioToday<StudioTodayDto>({
    // Started next to the session check rather than after it; shown only once unlocked.
    query: { enabled: unlocked || sessionQuery.isPending, refetchInterval: 15_000 },
  });
  const today = unlocked ? todayQuery.data : undefined;
  const pollForm = useForm<PollForm>({
    resolver: zodResolver(pollSchema),
    defaultValues: { question: "", options: "OPM throwbacks\nLo-fi chill", visibility: "PUBLIC" },
  });
  const pinForm = useForm<PinForm>({
    resolver: zodResolver(pinSchema),
    defaultValues: { text: "", expiresAtEpisodeEnd: true },
  });
  const chatForm = useForm<ChatForm>({
    resolver: zodResolver(chatSchema),
    defaultValues: { content: "" },
  });

  useEffect(() => {
    // TEMPORARY: the global player is a sibling chrome element outside this
    // page's tree, so it can't be hidden by scoping styles to this subtree.
    // `body.wc-studio-page .wc-player { display: none; }` (globals.css) does
    // the actual hiding — this effect only toggles the marker class. Replace
    // with a layout-level "hide chrome" flag once the app shell supports one.
    document.body.classList.add("wc-studio-page");
    // One-time cleanup: older builds persisted the raw device token here. The
    // cookie session replaces it — purge any leftover so it can't linger.
    try {
      window.localStorage.removeItem("wildcat.stationToken");
    } catch {
      // ignore storage access errors (private mode, etc.)
    }
    return () => {
      document.body.classList.remove("wc-studio-page");
    };
  }, []);

  const clearSessionMutation = useMutation({
    mutationFn: () => clearStationSession(),
    onSuccess: async () => {
      setStatus(null);
      await queryClient.invalidateQueries({ queryKey: ["station-session"] });
    },
  });

  // The queue belongs to the open episode; with nothing on air the API
  // answers 400, and polling it every 5s filled the booth console with
  // errors (found by #106 WEB-E-05). Poll only while an episode is open.
  // FE#132: the socket says an episode ended before /studio/today catches up;
  // stop polling its queue at once (the API answers 400 for a closed episode).
  const [endedEpisodeId, setEndedEpisodeId] = useState<string | null>(null);
  const queueQuery = useQuery({
    queryKey: ["studio-queue", today?.episode?.id ?? null],
    enabled: unlocked && !!today?.episode && today.episode.id !== endedEpisodeId,
    refetchInterval: 5_000,
    queryFn: () => getConsoleQueue(),
  });

  const episodeId = unlocked && today?.episode?.id !== endedEpisodeId ? (today?.episode?.id ?? null) : null;
  const actionScope = useMemo(() => ({episodeId, unlocked, recovery: new SnapshotRecovery(), hiddenChatIds: new Set<string>()}), [episodeId, unlocked]);
  const activeScope = useRef<typeof actionScope | null>(actionScope);
  useLayoutEffect(() => {
    activeScope.current = actionScope;
    return () => { activeScope.current = null; };
  }, [actionScope]);

  // Bind the displayed ID before React Query starts the asynchronous mutation.
  function submitForEpisode<T>(values: T, submit: (input: ForEpisode<T>) => void) {
    if (!episodeId || activeScope.current !== actionScope) return;
    setStatus(null);
    submit({ ...values, expectedEpisodeId: episodeId });
  }

  // FE#132 F3 — the API announces every show start/end; refresh at once
  // instead of waiting up to 15 s for the next poll.
  useEffect(() => {
    if (!unlocked) return;
    let cancelled = false;
    let lease: SocketLease<Socket> | null = null;
    const refresh = () => void queryClient.invalidateQueries({ queryKey: getGetStudioTodayQueryKey() });
    // A resumed episode (re-tap inside its slot) keeps its id: poll it again.
    const started = (event?: { episodeId?: string }) => {
      if (event?.episodeId) setEndedEpisodeId((prev) => (prev === event.episodeId ? null : prev));
      refresh();
    };
    const ended = (event?: { episodeId?: string }) => {
      if (event?.episodeId) setEndedEpisodeId(event.episodeId);
      refresh();
    };
    acquireSocket()
      .then((next) => {
        if (cancelled) return next.release();
        lease = next;
        next.socket.on("episode:started", started);
        next.socket.on("episode:ended", ended);
      })
      .catch(() => {
        // Polling still refreshes the kiosk.
      });
    return () => {
      cancelled = true;
      lease?.socket.off("episode:started", started);
      lease?.socket.off("episode:ended", ended);
      lease?.release();
    };
  }, [unlocked, queryClient]);


  // #127 — the kiosk shows what listeners hear: the manifest's status/reason
  // (polled by StreamProvider) overlaid with the newer `stream:status` socket
  // event when one arrives. A fresh manifest change supersedes an older event.
  const stream = useStream();
  const manifestBroadcast: KioskBroadcastStatus = {
    status: stream.manifestAvailability === "ready" ? stream.status : null,
    reason: stream.reason,
    autoEndsAt: stream.autoEndsAt,
  };
  const broadcast: KioskBroadcastStatus = manifestBroadcast;
  const queue = episodeId && queueQuery.data?.episodeId === episodeId ? queueQuery.data : undefined;
  const showName = queue?.showName ?? null;
  // Today's board names the show; the queue does too once it loads (and is
  // the only source for an episode the board doesn't list).
  const boardName = openShowName(today);
  const onAirName = boardName === "Current show" ? (showName ?? boardName) : boardName;

  // FE#132 F4 — announce a hand-over when the open episode changes (adjusting
  // state during render, not in an effect). `undefined` = not loaded yet, so
  // the first load never announces.
  const openEpisode = today ? (today.episode ? { id: today.episode.id, showName: onAirName } : null) : undefined;
  const [seenEpisode, setSeenEpisode] = useState<{ id: string; showName: string | null } | null | undefined>(undefined);
  const [announcement, setAnnouncement] = useState<TransitionAnnouncement | null>(null);
  const [lastEnded, setLastEnded] = useState<string | null>(null);
  if (openEpisode !== undefined && (openEpisode?.id !== seenEpisode?.id || openEpisode?.showName !== seenEpisode?.showName)) {
    const change = seenEpisode === undefined ? null : episodeTransition(seenEpisode, openEpisode);
    setSeenEpisode(openEpisode);
    if (change) {
      setAnnouncement({ ...change, welcome: today?.attendees.map((a) => a.displayName) ?? [] });
      setLastEnded(change.live ? null : change.ended);
    } else if (openEpisode) {
      setLastEnded(null);
    }
  }
  useEffect(() => {
    if (!announcement) return;
    const id = window.setTimeout(() => setAnnouncement(null), TRANSITION_MS);
    return () => window.clearTimeout(id);
  }, [announcement]);
  const [lockOpen, setLockOpen] = useState(false);

  const addChatMessage = useCallback((message: ChatMessageResponseDto) => {
    // A moderation event can beat the HTTP acknowledgement or a socket replay.
    if (actionScope.hiddenChatIds.has(message.id)) return;
    setMessages((prev) => {
      if (prev.some((item) => item.id === message.id)) return prev;
      return [...prev, message].slice(-100);
    });
  }, [actionScope]);

  useEffect(() => {
    let cancelled = false;
    // Episode-local console state must never survive a handover or closure.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setStatus(null);
      setPolls([]);
      setHype({ count: 0, trend: "flat", stale: true, buckets: [] });
      setPin(null);
      setMessages([]);
    });
    if (!episodeId) return () => { cancelled = true; };
    let socket: Socket | null = null;
    let lease: SocketLease<Socket> | null = null;
    let joinEpisode: (() => void) | null = null;
    let cancelJoin: (() => void) | undefined;
    const { recovery, hiddenChatIds } = actionScope;
    function matchesEpisode(event: {episodeId?: string} | null) {
      if (cancelled) return false;
      // Recover unscoped events from older servers using the active episode.
      if (!event?.episodeId) void loadSnapshot();
      return event?.episodeId === episodeId;
    }
    function onPollUpdated(poll: PollResponseDto & {episodeId?: string}) {
      if (!matchesEpisode(poll)) return;
      recovery.mark({id: poll.id});
      setPolls(prev => mergePoll(prev, poll));
    }
    function onHypeTick(event: HypeState) {
      if (cancelled || (event.episodeId && event.episodeId !== episodeId)) return;
      recovery.mark({scalar: "hype"});
      setHype({...event, stale: false});
    }
    function onTopicPinned(event: (PinnedTopic & {episodeId?: string}) | null) {
      if (!matchesEpisode(event)) return;
      recovery.mark({scalar: "pin"});
      setPin(activePin(event));
    }
    function onChatNew(event: ChatMessageResponseDto) {
      if (cancelled || event.episodeId !== episodeId) return;
      recovery.mark({id: event.id});
      addChatMessage(event);
    }
    // #127 — the console used to start empty after a reload or a socket
    // reconnect: only events emitted while connected ever reached it. Load the
    // episode's engagement snapshot on join and again on every reconnect.
    const currentEpisodeId = episodeId;
    async function loadSnapshot() {
      const token = recovery.begin();
      try {
        const snapshot = await getEpisodeEngagementSnapshot(currentEpisodeId);
        const events = recovery.finish(token);
        if (cancelled || !events || snapshot.episodeId !== currentEpisodeId) return;
        setMessages(prev => mergeSnapshotChat(prev, snapshot, events.preserveLiveIds, hiddenChatIds));
        setPolls(prev => mergeSnapshotPolls(prev, snapshot.polls, events.preserveLiveIds));
        if (!events.preservePin) setPin(activePin(snapshot.pinnedTopic));
        const measured = (snapshot as typeof snapshot & {hype?: HypeState}).hype;
        if (!events.preserveHype) setHype(measured ? {...measured, stale: !socket?.connected} : {count: 0, trend: "flat", stale: true, buckets: []});
      } catch { recovery.finish(token); }
    }
    function onChatHidden(event: {id: string; episodeId?: string}) {
      // Legacy hides carry only the globally unique message ID. Apply them even offline.
      if (cancelled || (event.episodeId !== undefined && event.episodeId !== episodeId)) return;
      hiddenChatIds.add(event.id);
      recovery.mark({id: event.id, removed: true});
      setMessages(prev => prev.filter(message => message.id !== event.id));
    }
    function onDisconnect() { cancelJoin?.(); recovery.cancel(); setHype(prev => ({...prev, stale: true})); }
    const expire = () => {
      setPin(prev => activePin(prev));
      setHype(prev => prev.capturedAt && Date.now() - Date.parse(prev.capturedAt) > 15_000 ? {...prev, stale: true} : prev);
    };
    const resume = () => { expire(); if (!document.hidden) void loadSnapshot(); };
    const timer = window.setInterval(expire, 1_000);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    acquireSocket()
      .then((nextLease) => {
        if (cancelled) {
          nextLease.release();
          return;
        }
        lease = nextLease;
        socket = nextLease.socket;
        const s = nextLease.socket;
        joinEpisode = () => {
          cancelJoin?.();
          cancelJoin = joinPresenceWithSnapshot(s, {episodeId},
            () => !cancelled && s.connected, () => { void loadSnapshot(); }, "episode:join");
        };
        s.on("connect", joinEpisode);
        s.on("disconnect", onDisconnect);
        s.on("chat:hidden", onChatHidden);
        s.on("poll:updated", onPollUpdated);
        s.on("hype:tick", onHypeTick);
        s.on("topic:pinned", onTopicPinned);
        s.on("chat:new", onChatNew);
        if (s.connected) joinEpisode();
      })
      .catch((error) => {
        if (!cancelled) setStatus(getApiErrorMessage(error));
      });
    return () => {
      cancelled = true;
      recovery.cancel();
      cancelJoin?.();
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      if (socket) {
        socket.off("disconnect", onDisconnect);
        socket.off("chat:hidden", onChatHidden);
        socket.emit("episode:leave", { episodeId });
        if (joinEpisode) socket.off("connect", joinEpisode);
        socket.off("poll:updated", onPollUpdated);
        socket.off("hype:tick", onHypeTick);
        socket.off("topic:pinned", onTopicPinned);
        socket.off("chat:new", onChatNew);
      }
      lease?.release();
    };
  }, [actionScope, episodeId, addChatMessage]);

  const actMutation = useMutation({
    onMutate: () => actionScope,
    mutationFn: ({ id, action }: { id: string; action: QueueAction }) =>
      actOnSubmission(id, action),
    onSuccess: async (result, _variables, scope) => {
      if (scope !== activeScope.current) return;
      setStatus(queueActionMessage(result));
      await queryClient.invalidateQueries({ queryKey: ["studio-queue"] });
    },
    onError: (error, _variables, scope) => { if (scope === activeScope.current) setStatus(getApiErrorMessage(error)); },
  });

  const pollMutation = useDraftMutation(actionScope, pollForm,
    (values: ForEpisode<PollForm>) => {
      const parsed = pollSchema.parse(values);
      return createPoll({
        expectedEpisodeId: values.expectedEpisodeId,
        question: parsed.question,
        options: parsed.options.split("\n").map((line) => line.trim()).filter(Boolean),
        visibility: parsed.visibility,
      });
    },
    (poll, scope) => {
      if (scope !== activeScope.current) return;
      scope.recovery.mark({id: poll.id});
      setPolls(prev => mergePoll(prev, poll));
      pollForm.reset({ question: "", options: "OPM throwbacks\nLo-fi chill", visibility: "PUBLIC" });
      setStatus("Poll launched.");
    },
  );

  const closePollMutation = useMutation({
    onMutate: () => actionScope,
    mutationFn: (id: string) => closePoll(id),
    onSuccess: (poll, _variables, scope) => {
      if (scope !== activeScope.current) return;
      scope.recovery.mark({id: poll.id});
      setPolls(prev => mergePoll(prev, poll));
      setStatus("Poll closed.");
    },
    onError: (error, _variables, scope) => { if (scope === activeScope.current) setStatus(getApiErrorMessage(error)); },
  });

  const pinMutation = useDraftMutation(actionScope, pinForm,
    (values: ForEpisode<PinForm>) => setPinnedTopic(values),
    (topic, scope) => {
      if (scope !== activeScope.current) return;
      setPin(activePin(topic));
      pinForm.reset({ text: "", expiresAtEpisodeEnd: topic.expiresAtEpisodeEnd });
      setStatus("Pinned topic updated.");
    },
  );

  const boothChatMutation = useDraftMutation(actionScope, chatForm,
    (values: ForEpisode<ChatForm>) => postBoothChat(values),
    (message, scope) => {
      if (scope !== activeScope.current) return;
      addChatMessage(message);
      chatForm.reset({ content: "" });
      setStatus(scope.hiddenChatIds.has(message.id) ? "Booth message hidden by moderation." : "Booth chat posted.");
    },
  );

  function clearSession() {
    clearSessionMutation.mutate(undefined, { onSettled: () => setLockOpen(false) });
  }

  const pollDisabled = !episodeId || (pollMutation.context === actionScope && pollMutation.isPending);
  const pinDisabled = !episodeId || (pinMutation.context === actionScope && pinMutation.isPending);
  const pollAlert = firstError(
    pollForm.formState.errors.question?.message,
    pollForm.formState.errors.options?.message,
    pollForm.formState.errors.visibility?.message,
    pollMutation.context === actionScope && pollMutation.error ? getApiErrorMessage(pollMutation.error) : null,
  );
  const pinAlert = firstError(
    pinForm.formState.errors.text?.message,
    pinMutation.context === actionScope && pinMutation.error ? getApiErrorMessage(pinMutation.error) : null,
  );
  const chatAlert = firstError(
    chatForm.formState.errors.content?.message,
    boothChatMutation.context === actionScope && boothChatMutation.error ? getApiErrorMessage(boothChatMutation.error) : null,
  );

  if (sessionQuery.isPending) {
    return (
      <main className="min-h-screen bg-background pb-28 text-foreground">
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-4 text-sm wc-muted">
          Checking station session…
        </div>
      </main>
    );
  }

  if (sessionUnreachable) {
    return (
      <main className="min-h-screen bg-background pb-28 text-foreground">
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4">
          <div className="wc-card wc-card-pad" data-testid="studio-unreachable">
            <h1 className="mb-4 flex items-center gap-2 text-xl font-extrabold">
              <WifiOff className="h-5 w-5 text-gold" aria-hidden="true" />
              Can&apos;t reach server
            </h1>
            <p role="alert" className="text-sm wc-muted">
              The Wildcat Radio server didn&apos;t answer. The booth session is fine — this is a
              connection problem. Retrying won&apos;t sign anyone out.
            </p>
            <Button
              type="button"
              className="mt-4 wc-btn-block"
              data-testid="studio-session-retry"
              disabled={sessionQuery.isFetching}
              onClick={() => void sessionQuery.refetch()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {sessionQuery.isFetching ? "Retrying…" : "Retry"}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (!unlocked) {
    return (
      <main className="min-h-screen bg-background pb-28 text-foreground">
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4">
          <div className="wc-card wc-card-pad">
            <h1 className="mb-4 flex items-center gap-2 text-xl font-extrabold">
              <Radio className="h-5 w-5 text-gold" aria-hidden="true" />
              Studio console
            </h1>
            <p className="text-sm wc-muted" data-testid="studio-handoff-required">
              Open the dashboard from WildCat Studio on the enrolled booth computer.
            </p>
            <p className="mt-3 text-sm wc-muted">
              This page never accepts or stores a station bearer token. If the handoff expired,
              open the dashboard from the Studio app again.
            </p>
          </div>
        </div>
      </main>
    );
  }

  const barHeights = measuredBarHeights(hype.stale ? Array.from({length: 12}, () => ({count: 0})) : hype.buckets ?? []);

  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* FE#46 — the mode switch moved into the persistent kiosk bar, which
          also carries the station date, the session pill, the theme toggle and
          the attendance strip (prototype studio-console.html:22-41). */}
      <KioskHeader
        mode={mode}
        onModeChange={setMode}
        today={today}
        broadcast={broadcast}
        onAddDj={() => setSubDialogOpen(true)}
      />
      <TransitionAnnouncer announcement={announcement} />

      {mode === "attendance" ? (
        <div className="mx-auto w-full max-w-7xl px-4 py-4">
          <AttendancePanel
            onOpenConsole={() => setMode("console")}
            pushToast={pushToast}
            onOpenSubDialog={() => setSubDialogOpen(true)}
            broadcast={broadcast}
          />
        </div>
      ) : (
      <div
        className="mx-auto grid w-full max-w-7xl gap-4 px-4 py-4 lg:grid-cols-[1fr_360px]"
        onSubmitCapture={() => setStatus(null)}
      >
        <div className="grid min-w-0 gap-4">
        <section className="wc-card">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <div className="text-xs font-bold uppercase wc-muted">Station session</div>
              <h1 className="text-xl font-extrabold">Studio console</h1>
              <div className="text-sm wc-muted" data-testid="studio-console-show">
                {episodeId ? onAirName : lastEnded ? `${lastEnded} ended` : "No show on air"}
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => queueQuery.refetch()}
                disabled={queueQuery.isFetching}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Refresh
              </Button>
              <Button type="button" variant="ghost" size="sm" data-testid="studio-lock-kiosk" onClick={() => setLockOpen(true)}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Lock this browser
              </Button>
            </div>
          </header>

          {!episodeId && (
            <div className="wc-card-pad border-b border-border flex flex-wrap items-center gap-3" data-testid="studio-console-idle">
              <div className="flex-1 min-w-0 text-sm">
                <div className="font-bold">{lastEnded ? `${lastEnded} ended` : "No show on air"}</div>
                <div className="wc-muted">The console opens again when the next show goes live.</div>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setMode("attendance")}>
                Back to attendance
              </Button>
            </div>
          )}

          {episodeId && <StudioEngagementControls key={episodeId} episodeId={episodeId} />}
          <div className="wc-card-pad">
            {queueQuery.error && <FormAlert message={getApiErrorMessage(queueQuery.error)} />}
            {status && (
              <div role="status" className="mb-3 mt-3 rounded-md bg-muted p-3 text-sm font-semibold first:mt-0">
                {status}
              </div>
            )}

            <SubmissionInbox
              key={episodeId ?? "idle"}
              queue={queue}
              loading={queueQuery.isLoading}
              pending={actMutation.context === actionScope && actMutation.isPending}
              onAct={(id, action) => actMutation.mutate({ id, action })}
            />
          </div>
        </section>

          <section className="wc-card wc-card-pad">
            <h2 className="mb-3 flex items-center gap-2 font-extrabold">
              <BarChart3 className="h-4 w-4 text-gold" aria-hidden="true" />
              Poll launcher
            </h2>
            <form
              className="grid gap-3"
              noValidate
              onSubmit={event => pollDisabled ? event.preventDefault() : pollForm.handleSubmit(values => submitForEpisode(values, pollMutation.mutate))(event)}
            >
              <div>
                <Label htmlFor="studio-poll-question">Question</Label>
                <Input
                  id="studio-poll-question" disabled={!episodeId} readOnly={pollDisabled} data-testid="studio-poll-question"
                  className="mt-1"
                  aria-invalid={Boolean(pollAlert)}
                  {...pollForm.register("question")}
                />
              </div>
              <div>
                <Label htmlFor="studio-poll-options">Options, one per line</Label>
                <Textarea id="studio-poll-options" disabled={!episodeId} readOnly={pollDisabled} className="mt-1" rows={4} {...pollForm.register("options")} />
              </div>
              <fieldset disabled={pollDisabled}>
                <legend className="wc-label">Visibility</legend>
                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="radio" value="PUBLIC" {...pollForm.register("visibility")} />
                    Public — aggregate results
                  </label>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="radio" value="ANONYMOUS" {...pollForm.register("visibility")} />
                    Anonymous — tallies only
                  </label>
                </div>
              </fieldset>
              <HandoverStatus action="poll" notice={pollMutation.notice} />
              <FormAlert message={pollAlert} />
              <Button type="submit" data-testid="studio-poll-submit" disabled={pollDisabled}>
                Launch poll
              </Button>
            </form>
            {polls.length > 0 && (
              <div className="mt-4 wc-stack">
                {polls.map((poll) => (
                  <div key={poll.id} data-testid={`studio-poll-${poll.id}`} className="wc-card wc-card-pad" style={{ borderColor: "var(--maroon)" }}>
                    <div className="mb-2 flex items-center gap-2">
                      <span className="wc-badge-live text-[.6rem] py-0.5">
                        <span className="dot" />
                        {poll.isActive ? "Live poll" : "Closed"}
                      </span>
                      <span className="text-sm font-semibold">{poll.question}</span>
                    </div>
                    <div className="grid gap-2">
                      {poll.options.map((option) => {
                        const pct = poll.totalVotes > 0 ? Math.round((option.voteCount / poll.totalVotes) * 100) : 0;
                        return (
                          <div
                            key={option.id}
                            className="relative overflow-hidden rounded-xl border"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <div
                              className="absolute inset-y-0 left-0"
                              style={{ width: `${pct}%`, background: "var(--accent)" }}
                              aria-hidden="true"
                            />
                            <div className="relative flex justify-between px-3 py-2 text-sm font-medium">
                              <span>{option.text}</span>
                              <span className="tnum">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-2 text-xs wc-muted">
                      <span className="tnum">{poll.totalVotes}</span> votes ·{" "}
                      {poll.visibility === "ANONYMOUS" ? "anonymous" : "public"}
                    </div>
                    {poll.isActive && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-3" data-testid="studio-poll-close"
                        onClick={() => closePollMutation.mutate(poll.id)}
                        disabled={closePollMutation.context === actionScope && closePollMutation.isPending}
                      >
                        Close poll
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="wc-card wc-card-pad">
            <h2 className="mb-3 flex items-center gap-2 font-extrabold">
              <Pin className="h-4 w-4 text-gold" aria-hidden="true" />
              Pinned topic
            </h2>
            {pinnedTopic && (
              <div
                data-testid="studio-pinned-topic" className="mb-3 rounded-xl px-3 py-2 text-sm font-medium"
                style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
              >
                {pinnedTopic}
              </div>
            )}
            <form
              className="grid gap-3"
              noValidate
              onSubmit={event => pinDisabled ? event.preventDefault() : pinForm.handleSubmit(values => submitForEpisode(values, pinMutation.mutate))(event)}
            >
              <Label htmlFor="studio-pin-text" className="sr-only">
                Pinned topic text
              </Label>
              <Textarea
                id="studio-pin-text" disabled={!episodeId} readOnly={pinDisabled} data-testid="studio-pin-text"
                rows={3}
                placeholder="What should listeners talk about?"
                aria-invalid={Boolean(pinAlert)}
                {...pinForm.register("text")}
              />
              <div className="flex min-h-11 items-center gap-3">
                <Controller
                  control={pinForm.control}
                  name="expiresAtEpisodeEnd"
                  render={({ field }) => (
                    <Switch
                      id="studio-pin-auto-expire"
                      disabled={pinDisabled}
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      className="focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2"
                    />
                  )}
                />
                <Label htmlFor="studio-pin-auto-expire" className="text-sm font-medium">
                  Auto-expire when the episode ends
                </Label>
              </div>
              <HandoverStatus action="pin" notice={pinMutation.notice} />
              <FormAlert message={pinAlert} />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" data-testid="studio-pin-submit" disabled={pinDisabled}>
                  Set pinned topic
                </Button>
                {pinnedTopic && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      submitForEpisode({
                        text: "",
                        expiresAtEpisodeEnd: pinForm.getValues("expiresAtEpisodeEnd"),
                      }, pinMutation.mutate)
                    }
                    disabled={pinDisabled}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </form>
          </section>

          <section className="wc-card wc-card-pad">
            <h2 className="mb-3 flex items-center gap-2 font-extrabold">
              <Flame className="h-4 w-4 text-gold" aria-hidden="true" />
              Hype
            </h2>
            <div className="flex h-12 items-end gap-1" aria-hidden="true" data-testid="studio-hype-bars">
              {barHeights.map((height, index) => (
                <span
                  key={index}
                  className="flex-1 rounded-sm"
                  style={{
                    height: `${height}%`,
                    background: "linear-gradient(180deg, var(--gold), var(--maroon))",
                  }}
                />
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span data-testid="studio-hype-count" className="font-extrabold tnum" style={{ color: "var(--gold)" }}>
                {hype.stale ? "Unavailable" : hype.count}
              </span>
              <span className="wc-pill wc-pill-neutral">Trend: {hype.stale ? "unavailable" : hype.trend}</span>
            </div>
            <p className="wc-help mt-1">Reactions in the last 60 seconds. Each bar is a measured five-second interval.</p>
          </section>
        </div>

        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <ChatCard
            messages={messages}
            chatForm={chatForm}
            chatAlert={chatAlert}
            notice={boothChatMutation.notice}
            onSubmit={(values) => submitForEpisode(values, boothChatMutation.mutate)}
            idle={!episodeId}
            isPending={boothChatMutation.context === actionScope && boothChatMutation.isPending}
            showName={showName}
          />
        </aside>
      </div>
      )}

      {/* Owned by the page so both the attendance table and the kiosk bar's
          "add a DJ" button open the same dialog, and so a toast survives a
          switch between the Attendance and Console tabs. */}
      <AlertDialog open={lockOpen} onOpenChange={setLockOpen}>
        <AlertDialogContent data-testid="studio-lock-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Lock this browser?</AlertDialogTitle>
            <AlertDialogDescription>
              Playback and the show continue. This clears access only in this browser. Open the dashboard from the WildCat Studio app to regain access.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="studio-lock-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="studio-lock-confirm"
              disabled={clearSessionMutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                clearSession();
              }}
            >
              {clearSessionMutation.isPending ? "Locking…" : "Lock this browser"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SubTimeInDialog
        open={subDialogOpen}
        onOpenChange={setSubDialogOpen}
        onTimedIn={(displayName, pending) => {
          setSubDialogOpen(false);
          pushToast(
            pending
              ? `✓ ${displayName} checked in — waiting for the current show to hand over`
              : `✓ ${displayName} timed in`,
          );
          void queryClient.invalidateQueries({ queryKey: getGetStudioTodayQueryKey() });
        }}
      />
    </main>
  );
}

function ChatCard({
  messages,
  chatForm,
  chatAlert,
  notice,
  onSubmit,
  idle,
  isPending,
  showName,
}: {
  messages: ChatMessageResponseDto[];
  chatForm: ReturnType<typeof useForm<ChatForm>>;
  chatAlert: string | null;
  notice: Handover | null;
  onSubmit: (values: ChatForm) => void;
  idle: boolean;
  isPending: boolean;
  showName: string | null;
}) {
  const boothLabel = showName ?? "Booth";
  const messageIds = useMemo(() => messages.map(message => message.id), [messages]);
  return (
    <ChatFrame title="Booth chat" messageIds={messageIds} heading={<h2 className="flex items-center gap-2 font-extrabold">
        <MessageCircle className="h-4 w-4 text-gold" aria-hidden="true" />
        Chat
      </h2>}>
      {({ feedRef, onScroll, unread, jumpToLatest, focused }) => <>
      <div ref={feedRef} onScroll={onScroll} tabIndex={-1} aria-live={unread ? "off" : "polite"} data-testid="studio-chat-feed" className="wc-chatfeed hide-scrollbar min-h-0 flex-1 overflow-y-auto p-3" style={focused ? undefined : { minHeight: 240, maxHeight: "60dvh" }}>
        {messages.length === 0 ? (
          <p className="text-sm wc-muted">No messages yet — listener chat will appear here live.</p>
        ) : (
          messages.map((message) =>
            message.asBooth ? (
              <div key={message.id} className="wc-msg booth" data-chat-message-id={message.id}>
                <div className="who">🎙 {boothLabel}</div>
                <div className="body">{message.content}</div>
              </div>
            ) : (
              <div key={message.id} className="wc-msg" data-chat-message-id={message.id}>
                <div className="who">
                  <span className="name">@{message.author?.handle ?? "listener"}</span>
                </div>
                <div className="body">{message.content}</div>
              </div>
            ),
          )
        )}
      </div>

      <NewMessagesJump unread={unread} onJump={jumpToLatest} />
      <form
        className="shrink-0 border-t border-border p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]"
        noValidate
        onSubmit={idle || isPending ? event => event.preventDefault() : chatForm.handleSubmit(onSubmit)}
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs wc-muted">
          Posting as
          <span className="wc-chip text-[.65rem] py-0.5">🎙 {boothLabel}</span>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="studio-chat-content" className="sr-only">
            Booth message
          </Label>
          <Input
            id="studio-chat-content" disabled={idle} readOnly={isPending} data-testid="studio-chat-input"
            className="flex-1"
            placeholder="Say something to the booth…"
            aria-invalid={Boolean(chatAlert)}
            {...chatForm.register("content")}
          />
          <Button type="submit" variant="maroon" size="icon" disabled={idle || isPending} aria-label="Post as booth" data-testid="studio-chat-submit">
            <Send className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
        <div className="mt-2">
          <HandoverStatus action="chat" notice={notice} />
          <FormAlert message={chatAlert} />
        </div>
      </form>
      </>}
    </ChatFrame>
  );
}
