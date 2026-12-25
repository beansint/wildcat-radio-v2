"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth/client";
import { useStream } from "@/lib/stream/stream-context";
import { useLiveGrace } from "@/lib/stream/use-live-grace";
import { useEngagementRoom } from "@/lib/realtime/use-engagement-room";
import { Stage } from "@/components/listen/stage";
import { ChatColumn } from "@/components/listen/chat-column";
import { MobileChatInput } from "@/components/listen/mobile-chat-input";
import { pushToast } from "@/components/listen/toast";
import type { SheetTab } from "@/components/listen/engagement-tiles";
import { MySubmissions } from "@/components/listen/my-submissions";
import { useSubmissions } from "@/lib/engagement/use-submissions";
import { useEpisodeControls } from "@/lib/engagement/use-episode-controls";
import { listenerRestrictions } from "@/lib/engagement/queue-policy";
import { getApiErrorMessage } from "@/lib/api/error-message";
import {
  clearStationHandoff,
  consumeStationHandoff,
  readStationHandoff,
} from "@/lib/station-handoff";
import { lazyWhenIdle } from "@/lib/lazy-when-idle";

const EngagementSheet = lazyWhenIdle(() => import("@/components/listen/engagement-sheet").then((m) => m.EngagementSheet));

export function ListenClient() {
  const router = useRouter();
  const [handoffState, setHandoffState] = useState<"idle" | "consuming" | "error">("idle");
  const { listeners, episodeId, status, manifestAvailability, manifestObservation } = useStream();
  const { data: session } = useSession();
  // #127 — a LIVE→ROTATION blip (BUTT↔harbor reconnect) or a status-service
  // outage must not close chat: the live episode keeps chat & engagement open
  // through a grace window (see lib/stream/live-grace.ts). Unknown status is
  // passed as null — a blip, not the end of the show.
  const grace = useLiveGrace(manifestAvailability === "ready" ? status : null, episodeId, manifestObservation);
  const isLive = grace.open;
  const engagementEpisodeId = grace.episodeId;
  const authKey = session ? JSON.stringify([
    session.session.id, session.user.id, session.user.emailVerified,
    session.user.class, session.user.role,
  ]) : null;
  const engagement = useEngagementRoom(
    engagementEpisodeId,
    pushToast,
    authKey,
  );
  const controls = useEpisodeControls(engagementEpisodeId);
  const restrictions = listenerRestrictions(controls.data, session?.user);
  const submissions = useSubmissions(engagementEpisodeId, session?.user.id, authKey);

  useEffect(() => {
    const handoff = readStationHandoff(window.location.hash);
    if (!handoff) return;

    clearStationHandoff(window.location, (state, title, url) => {
      window.history.replaceState(state, title, url);
    });
    let cancelled = false;
    void (async () => {
      // Defer the state transition one microtask so the effect remains an
      // external handoff subscription rather than a synchronous render loop.
      await Promise.resolve();
      if (cancelled) return;
      setHandoffState("consuming");
      try {
        await consumeStationHandoff(handoff);
        if (!cancelled) router.replace("/studio");
      } catch {
        if (!cancelled) setHandoffState("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router]);

  const [sheetState, setSheetState] = useState<{
    scope: string;
    open: boolean;
    tab: SheetTab;
  }>({ scope: "", open: false, tab: "req" });

  // Keyed by episode only: a status flip must never remount the composer
  // (draft lost) or close the engagement sheet.
  const episodeScope = engagementEpisodeId ?? "none";

  // FE#47 — leaf components below are `memo()`d; these handlers must keep a
  // stable identity or every chat/hype tick re-renders all four leaves anyway.
  const openSheet = useCallback(
    (tab: SheetTab) => setSheetState({ scope: episodeScope, open: true, tab }),
    [episodeScope],
  );
  const closeSheet = useCallback(
    () => setSheetState((current) => ({ ...current, open: false })),
    [],
  );
  const { react } = engagement;
  const reactFire = useCallback(() => react("🔥"), [react]);
  const sheetOpen = sheetState.scope === episodeScope && sheetState.open;
  const sheetTab = sheetState.scope === episodeScope ? sheetState.tab : "req";

  if (handoffState === "consuming") {
    return (
      <main className="flex flex-1 items-center justify-center bg-background px-4 text-sm wc-muted">
        Connecting to the Studio dashboard…
      </main>
    );
  }

  return (
    /* muted background matches prototype `body{background:var(--muted)}` for listen page */
    <div className="flex-1 flex flex-col" style={{ background: "var(--muted)" }}>
      <main className="wc-container w-full py-4 grid gap-4 lg:grid-cols-[1.04fr_.96fr] lg:items-start">
        {/* Stage - left column (sticky on desktop) */}
        <div className="grid min-w-0 gap-4 lg:sticky lg:top-[72px]">
          <Stage
          onOpenSheet={openSheet}
          pinnedTopic={engagement.pinnedTopic}
          hype={engagement.hype}
          upNext={engagement.upNext}
          onReact={engagement.react}
          reacting={engagement.reacting}
          reactionError={engagement.reactionError}
          isLive={isLive}
          signalInterrupted={grace.interrupted}
        />
          {isLive && (restrictions.chat || restrictions.submissions || restrictions.voting) && <div className="wc-card wc-card-pad text-sm" role="status" data-testid="engagement-restrictions">
            {[...new Set([restrictions.chat, restrictions.submissions, restrictions.voting].filter(Boolean))].map(message => <p key={message} className="mb-1">{message}</p>)}
            <p className="wc-help">Playback and fixed reactions remain available.</p>
          </div>}
          {session && submissions.historyEpisodeId && <MySubmissions
            data={submissions.data}
            loading={submissions.isPending}
            error={submissions.error ? getApiErrorMessage(submissions.error) : null}
            onRetry={() => { void submissions.refetch(); }}
            currentEpisode={!!engagementEpisodeId}
          />}
        </div>

        {/* Chat column - right column */}
        <ChatColumn
          key={`chat:${episodeScope}`}
          messages={engagement.messages}
          reporterId={session?.user.id}
          reporterHandle={session?.user.handle}
          onSend={engagement.sendChat}
          listenerCount={listeners}
          polls={engagement.polls}
          selectedOptions={engagement.selectedOptions}
          onVote={engagement.vote}
          votePending={engagement.votePending}
          voteError={engagement.voteError}
          pollsLoading={engagement.pollsLoading}
          isLive={isLive}
          chatRestriction={restrictions.chat}
          voteRestriction={restrictions.voting}
        />
      </main>

      {/* Mobile sticky chat input */}
      <MobileChatInput
        key={`mobile-chat:${episodeScope}`}
        onOpenSheet={openSheet}
        onSend={engagement.sendChat}
        onReact={reactFire}
        reacting={engagement.reacting}
        isLive={isLive}
        chatRestriction={restrictions.chat}
      />

      {/* Engagement bottom sheet + overlay */}
      <EngagementSheet
        key={`sheet:${episodeScope}`}
        open={sheetOpen}
        tab={sheetTab}
        onTabChange={openSheet}
        onClose={closeSheet}
        pushToast={pushToast}
        onSubmitQueue={engagement.submitQueue}
        submitting={engagement.submitQueuePending}
        submitError={engagement.submitQueueError}
        disabled={!isLive}
        restriction={restrictions.submissions}
        budget={submissions.data?.budget}
      />

      {handoffState === "error" && (
        <div className="mx-auto w-full max-w-3xl px-4 pb-4">
          <div role="alert" className="wc-card wc-card-pad text-sm">
            The Studio dashboard handoff expired or was already used. Open the dashboard from
            WildCat Studio again.
          </div>
        </div>
      )}

      {/* Toast portal */}
    </div>
  );
}
