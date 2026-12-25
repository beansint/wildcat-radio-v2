import type { FetchQueryOptions, QueryClient } from "@tanstack/react-query";
import {
  useAdminControllerGetEscalations,
  useAdminControllerListDeactivated,
  useAdminControllerListModerators,
  useAnnouncementsControllerList,
  useAttendanceControllerList,
  useListMyConsents,
  useListMyNotifications,
  useListSettingsAdmin,
  useListShowOccurrences,
  useListShowsAdmin,
  useModerationControllerGetBroadcastLogs,
  useModerationControllerGetQueue,
  useRosterControllerList,
  useUsersControllerGetMe,
  useUsersControllerGetMeStanding,
  useUsersControllerSearchUsers,
} from "@/lib/api/client";
import type { SessionUser } from "@/lib/auth/client";
import { isCustodianRole, isStaffRole } from "@/lib/auth/staff-routing";
import { stationDate } from "@/lib/time/station";

type AnyQuery = Pick<FetchQueryOptions, "queryKey" | "queryFn">;

/**
 * A prefetch may stand in for the page's own first read for this long after it
 * lands. Older than that, the page shows it and revalidates.
 */
const PREFETCH_FRESH_MS = 5_000;

/** The first reads of each page. Keys must match the ones the page itself uses. */
const ACCOUNT_ROUTES: Record<string, (userId: string) => AnyQuery[]> = {
  "/profile": () =>
    [useUsersControllerGetMe.options(), useListMyConsents.options(), useUsersControllerGetMeStanding.options()],
  "/profile/standing": () => [useUsersControllerGetMeStanding.options()],
  "/my-data": () => [useListMyConsents.options()],
  "/notifications": (userId) =>
    [
      { ...useListMyNotifications.options({ page: 1, pageSize: 20 }), queryKey: ["/api/notifications", userId, { page: 1, pageSize: 20 }] },
    ],
};

/** /mod/analytics is absent on purpose: its keys hold the instant the page opened. */
const STAFF_ROUTES: Record<string, () => AnyQuery[]> = {
  "/mod/roster": () => [useRosterControllerList.options({ includeArchived: true })],
  "/mod/schedule": () =>
    [
      useListShowsAdmin.options(),
      useRosterControllerList.options({ includeArchived: false }),
      useListShowOccurrences.options({ date: stationDate(new Date()) }),
    ],
  "/mod/attendance": () =>
    [
      useListShowsAdmin.options(),
      useAttendanceControllerList.options({ date: stationDate(new Date()) }),
    ],
  "/mod/queue": () => [useModerationControllerGetQueue.options()],
  "/mod/users": () => [useUsersControllerSearchUsers.options({ page: 1, pageSize: 20 })],
  "/mod/announcements": () =>
    [useAnnouncementsControllerList.options({ page: 1, pageSize: 100 }), useListSettingsAdmin.options()],
  "/mod/settings": () => [useListSettingsAdmin.options()],
  "/mod/logs": () => [useModerationControllerGetBroadcastLogs.options({ page: 1, pageSize: 20 })],
};

const CUSTODIAN_ROUTES: Record<string, () => AnyQuery[]> = {
  "/admin/staff": () =>
    [
      useAdminControllerListModerators.options({ page: 1, pageSize: 20 }),
      useAdminControllerListDeactivated.options({ page: 1, pageSize: 100 }),
    ],
  "/admin/escalations": () => [useAdminControllerGetEscalations.options()],
};

/** What `viewer` may prefetch for `path`. Nothing for a role that cannot open the page. */
export function privateRouteQueries(path: string, viewer: SessionUser): AnyQuery[] {
  return (
    ACCOUNT_ROUTES[path]?.(viewer.id) ??
    (isStaffRole(viewer.role) ? STAFF_ROUTES[path]?.() : undefined) ??
    (isCustodianRole(viewer.role) ? CUSTODIAN_ROUTES[path]?.() : undefined) ??
    []
  );
}

/** `client` must be the viewer's own identity-scoped client, never the app-wide one. */
export async function prefetchPrivateRoute(client: QueryClient, path: string, viewer: SessionUser): Promise<void> {
  await Promise.all(privateRouteQueries(path, viewer).map((query) => prefetchBriefly(client, query)));
}

async function prefetchBriefly(client: QueryClient, options: AnyQuery): Promise<void> {
  const { queryKey } = options;
  const before = client.getQueryState(queryKey)?.dataUpdatedAt;
  await client.prefetchQuery(options);
  const query = client.getQueryCache().find({ queryKey, exact: true });
  // Gone: the client was retired while the request was in flight. Observed: the page has it already.
  if (!query || query.state.data === undefined || query.state.dataUpdatedAt === before) return;
  if (query.getObserversCount() > 0) return;
  const staleTime = Number(client.getDefaultOptions().queries?.staleTime ?? 0);
  client.setQueryData(queryKey, query.state.data, {
    updatedAt: query.state.dataUpdatedAt - Math.max(0, staleTime - PREFETCH_FRESH_MS),
  });
}
