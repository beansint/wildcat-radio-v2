import { QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/client";
import { createIdentityQueryClient, retireIdentityQueryClient } from "@/lib/auth/identity-query-client";
import { prefetchPrivateRoute, privateRouteQueries } from "@/lib/private-prefetch";
import { seedQueries } from "@/lib/query-seed";

const user = (role: string): SessionUser => ({ id: role, email: "", name: "", emailVerified: true, role });

afterEach(() => vi.unstubAllGlobals());

describe("server seed", () => {
  it("still revalidates on mount after the session resolves, and never replaces fetched data", async () => {
    const anonymous = createIdentityQueryClient();
    seedQueries(anonymous, [[["/api/announcements", { pageSize: 20 }], "from the server"], [["/api/shows"], "from the server"]]);
    anonymous.setQueryData(["/api/shows"], "fetched");
    seedQueries(anonymous, [[["/api/shows"], "from the server"]]);

    const signedIn = createIdentityQueryClient(anonymous);
    expect(signedIn.getQueryData(["/api/shows"])).toBe("fetched");

    const queryFn = vi.fn(async () => "fresh");
    const observer = new QueryObserver(signedIn, { queryKey: ["/api/announcements", { pageSize: 20 }], queryFn });
    expect(observer.getCurrentResult().data).toBe("from the server");
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe("fresh"));
    expect(queryFn).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

describe("private prefetch", () => {
  it("offers a role nothing it cannot open", () => {
    expect(privateRouteQueries("/mod/queue", user("LISTENER"))).toEqual([]);
    expect(privateRouteQueries("/admin/staff", user("MODERATOR"))).toEqual([]);
    expect(privateRouteQueries("/mod/queue", user("MODERATOR"))).toHaveLength(1);
    expect(privateRouteQueries("/admin/staff", user("CUSTODIAN"))).toHaveLength(2);
  });

  it("leaves nothing behind when the identity changes while it is in flight", async () => {
    let respond!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { respond = resolve; }));
    const alice = createIdentityQueryClient();
    const pending = prefetchPrivateRoute(alice, "/mod/queue", user("MODERATOR"));
    const bob = createIdentityQueryClient(alice);
    retireIdentityQueryClient(alice);
    respond(Response.json({ private: "alice" }));
    await pending;
    expect(alice.getQueryCache().getAll()).toEqual([]);
    expect(bob.getQueryCache().getAll()).toEqual([]);
  });

  it("covers the page's first read only briefly", async () => {
    vi.stubGlobal("fetch", async () => Response.json([]));
    const client = createIdentityQueryClient();
    await prefetchPrivateRoute(client, "/mod/queue", user("MODERATOR"));
    const [query] = client.getQueryCache().getAll();
    expect(query.isStaleByTime(30_000)).toBe(false);
    expect(Date.now() + 6_000 - query.state.dataUpdatedAt).toBeGreaterThan(30_000);
  });
});
