import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncAll, syncCampaign } from "../lib/comments";
import { resolveEnvironment, verifyCredentialProject } from "../lib/environment";
import { TaskRequestError } from "../lib/taskClient";

const h = vi.hoisted(() => ({ database: vi.fn(), capture: vi.fn(), flush: vi.fn(), list: vi.fn(), store: vi.fn() }));
vi.mock("../lib/taskClient", async (original) => ({
    ...(await original<typeof import("../lib/taskClient")>()),
    listAmplifyPosts: h.list,
    storeInstagramComments: h.store,
}));
vi.mock("../lib/firebase", () => ({ default: { database: h.database } }));
vi.mock("../lib/sentry", () => ({ default: { captureException: h.capture, flush: h.flush } }));

import { processInstagramComments } from "../function-handler";

const invoke = (method: string, query: Record<string, unknown> = {}): Promise<{ status: number; body: unknown }> =>
    new Promise((resolve) => {
        let status = 200;
        const res = {
            setHeader: vi.fn(),
            getHeader: vi.fn(),
            status: (code: number) => {
                status = code;
                return res;
            },
            json: (body: unknown) => {
                resolve({ status, body });
                return res;
            },
        };
        processInstagramComments({ method, query, headers: {} } as never, res as never);
    });
beforeEach(() => {
    h.list.mockReset();
    h.store.mockReset();
});
afterEach(() => vi.clearAllMocks());
describe("environment isolation", () => {
    it.each([undefined, "production", ""])("rejects environment %s", (env) =>
        expect(() => resolveEnvironment(env)).toThrow());
    it.each(["dev", "staging", "prod"])("pins credential project for %s", (env) => {
        const config = resolveEnvironment(env);
        expect(() => verifyCredentialProject(config, { project_id: config.projectId })).not.toThrow();
        expect(() => verifyCredentialProject(config, { project_id: "wrong" })).toThrow();
    });
});
describe("HTTP boundary", () => {
    it("returns exact405 without DB access", async () => {
        expect((await invoke("GET")).status).toBe(405);
        expect(h.database).not.toHaveBeenCalled();
    });
    it.each(["", "a/b", ["a", "b"], { bad: "query" }])("rejects invalid campaign ID", async (id) => {
        expect((await invoke("POST", { campaign_id: id })).status).toBe(400);
        expect(h.database).not.toHaveBeenCalled();
    });
    it("returns upstream404 without reading Firebase campaigns", async () => {
        h.list.mockRejectedValue(new TaskRequestError("status", 404));
        expect((await invoke("POST", { campaign_id: "campaign" })).status).toBe(404);
        expect(h.list).toHaveBeenCalledWith({ campaignId: "campaign" });
        expect(h.database).not.toHaveBeenCalled();
    });
    it("accepts a known campaign with no submitted posts", async () => {
        h.list.mockResolvedValue([]);
        expect(await invoke("POST", { campaign_id: "campaign" })).toEqual({
            status: 200,
            body: { campaigns: 1, postsProcessed: 0, commentsCollected: 0, skipped: 0, failed: 0 },
        });
        expect(h.database).not.toHaveBeenCalled();
        expect(h.store).not.toHaveBeenCalled();
    });
    it("captures only a sanitized storage error", async () => {
        h.list.mockImplementation(() => {
            throw new Error("synthetic-secret");
        });
        expect((await invoke("POST", { campaign_id: "campaign" })).status).toBe(500);
        expect(String(h.capture.mock.calls[0][0])).not.toContain("synthetic-secret");
    });
});
it("continues to a healthy post after a failed fetch", async () => {
    const set = vi.fn();
    const ref = () => ({
        once: async () => ({ val: () => ({ access_token: "secret", instagram_business_account_id: "account" }) }),
        set,
    });
    const request = vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new Error("synthetic-secret"))
        .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "comment", text: "Hello" }] })));
    const result = await syncCampaign(
        { database: () => ({ ref }) } as never,
        "campaign",
        {
            tasks: {
                task: {
                    posts: {
                        first: { platform: "instagram", media_id: "a", creator_id: "creator" },
                        second: { media_id: "b", creator_id: "creator", link: "https://www.instagram.com/reel/abc/" },
                    },
                },
            },
        },
        request,
    );
    expect(result.failed).toBe(1);
    expect(result.postsProcessed).toBe(1);
    expect(h.store).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
});

it("processes a legacy Instagram post whose absent platform is null in the server row", async () => {
    h.list.mockResolvedValue([
        {
            campaign_id: "campaign",
            brand_id: "brand",
            campaign_status: "active",
            task_id: "task",
            post_id: "post",
            creator_id: "creator",
            platform: null,
            media_id: "media",
            link: "https://www.instagram.com/reel/media/",
            short_link: null,
            last_performance: null,
        },
    ]);
    const ref = vi.fn(() => ({
        once: async () => ({ val: () => ({ access_token: "synthetic", instagram_business_account_id: "account" }) }),
    }));
    vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "comment" }] }))),
    );
    try {
        const counts = await syncAll({ database: () => ({ ref }) } as never, { campaignId: "campaign" });
        expect(counts.postsProcessed).toBe(1);
        expect(counts.skipped).toBe(0);
        expect(h.store).toHaveBeenCalledExactlyOnceWith({ campaign_id: "campaign", post_id: "post" }, [
            { id: "comment" },
        ]);
        expect(ref).toHaveBeenCalledExactlyOnceWith("users/creator/creator_socials/instagram");
    } finally {
        vi.unstubAllGlobals();
    }
});
