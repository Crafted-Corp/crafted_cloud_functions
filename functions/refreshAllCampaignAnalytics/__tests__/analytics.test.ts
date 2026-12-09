import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processCampaignAnalytics } from "../lib/analytics";
import { TaskRequestError } from "../lib/taskClient";
import type { AmplifyPost, Campaign, PerformanceEntry } from "../lib/types";

const h = vi.hoisted(() => ({
    ref: vi.fn(),
    store: vi.fn(),
    historical: vi.fn(),
    realtime: vi.fn(),
    tiktok: vi.fn(),
    instagram: vi.fn(),
    bitly: vi.fn(),
}));
vi.mock("../lib/firebase", () => ({ default: { database: () => ({ ref: h.ref }) } }));
vi.mock("../lib/taskClient", async (original) => ({
    ...(await original<typeof import("../lib/taskClient")>()),
    storePerformance: h.store,
    storeHistoricalPoint: h.historical,
    storeRealtimeAnalytics: h.realtime,
}));
vi.mock("../lib/vendors", () => ({
    fetchTikTokData: h.tiktok,
    fetchInstagramData: h.instagram,
    fetchBitlyData: h.bitly,
}));
const metrics: PerformanceEntry = { views: 10, likes: 2, comments: 3, shares: 4 };
const post = (extra: Partial<AmplifyPost> = {}): AmplifyPost => ({
    creator_id: "creator",
    platform: "instagram",
    media_id: "media",
    link: null,
    short_link: null,
    last_performance: null,
    ...extra,
});
const campaign = (tasks: Campaign["tasks"]): Campaign => ({ brand_id: "brand", status: "active", tasks });
const run = async (value: Campaign): Promise<void> =>
    processCampaignAnalytics({ campaign_id: "campaign", campaign: value, curDate: "now" });
beforeEach(() => {
    vi.resetAllMocks();
    h.ref.mockImplementation((path: string) => ({
        once: async () => ({
            val: () =>
                path.endsWith("access_token") ? "synthetic" : { access_token: "synthetic", api_path: "instagram" },
        }),
    }));
    h.instagram.mockImplementation(async () => ({ ...metrics }));
    h.tiktok.mockImplementation(async () => ({ ...metrics }));
    h.bitly.mockResolvedValue(8);
});
afterEach(() => vi.restoreAllMocks());
describe("campaign analytics parity", () => {
    it("keeps provider order, counts shared-creator clicks once and awaits totals after performance", async () => {
        await run(
            campaign({
                task: {
                    posts: {
                        instagram: post({ short_link: "https://bit.ly/instagram" }),
                        tiktok: post({
                            platform: "tiktok",
                            media_id: null,
                            link: "https://www.tiktok.com/video/video?x=1",
                            short_link: "https://bit.ly/tiktok",
                        }),
                    },
                },
            }),
        );
        expect(h.store.mock.calls.map((call) => call[1].post_id)).toEqual(["tiktok", "instagram"]);
        expect(h.bitly).toHaveBeenCalledTimes(2);
        expect(h.historical).toHaveBeenCalledExactlyOnceWith("campaign", {
            totalViews: 20,
            totalLikes: 4,
            totalComments: 6,
            totalShares: 8,
            totalClicks: 8,
            totalPosts: 2,
            updated: "now",
        });
        expect(h.realtime).toHaveBeenCalledWith("campaign", h.historical.mock.calls[0][1]);
        expect(h.historical.mock.invocationCallOrder[0]).toBeGreaterThan(h.store.mock.invocationCallOrder[1]);
        expect(h.realtime.mock.invocationCallOrder[0]).toBeGreaterThan(h.historical.mock.invocationCallOrder[0]);
        expect(h.ref.mock.calls.map((call) => call[0])).toEqual([
            "users/creator/creator_socials/instagram",
            "users/creator/creator_socials/tiktok/access_token",
        ]);
    });
    it("retains the existing campaign queues across tasks and their repeated performance writes", async () => {
        await run(
            campaign({
                first: { posts: { firstPost: post({ media_id: "first" }) } },
                second: { posts: { secondPost: post({ media_id: "second" }) } },
            }),
        );
        expect(h.store.mock.calls.map((call) => call[1].post_id)).toEqual(["firstPost", "firstPost", "secondPost"]);
        expect(h.historical.mock.calls[0][1]).toEqual({
            totalViews: 30,
            totalLikes: 6,
            totalComments: 9,
            totalShares: 12,
            totalPosts: 2,
            totalClicks: 0,
            updated: "now",
        });
        expect(h.ref).toHaveBeenCalledTimes(1);
    });
    it("shares creator-social cache across campaigns for one invocation", async () => {
        const instagramCreators = new Map();
        for (const campaign_id of ["first", "second"])
            await processCampaignAnalytics({
                campaign_id,
                campaign: campaign({ task: { posts: { post: post() } } }),
                curDate: "now",
                instagramCreators,
            });
        expect(h.ref).toHaveBeenCalledTimes(1);
        await run(campaign({ task: { posts: { post: post() } } }));
        expect(h.ref).toHaveBeenCalledTimes(2);
    });
    it("keeps supplied no-media performance available without a creator token", async () => {
        h.ref.mockReturnValue({ once: async () => ({ val: () => null }) });
        const previous = { prior: metrics };
        await run(
            campaign({
                task: {
                    posts: {
                        post: post({
                            creator_id: null,
                            media_id: null,
                            performance: previous,
                            last_performance: metrics,
                        }),
                    },
                },
            }),
        );
        expect(h.instagram).toHaveBeenCalledWith(
            expect.objectContaining({ performance: previous, last_performance: metrics }),
            0,
        );
        expect(h.store).toHaveBeenCalledTimes(1);
    });
    it("stops before aggregate writes when awaited performance storage is refused", async () => {
        let release: (() => void) | undefined;
        h.store.mockImplementationOnce(
            () =>
                new Promise<void>((_resolve, reject) => {
                    release = () => reject(new TaskRequestError("status", 500));
                }),
        );
        const pending = run(campaign({ task: { posts: { post: post() } } }));
        const rejected = expect(pending).rejects.toMatchObject({ status: 500 });
        await vi.waitFor(() => expect(h.store).toHaveBeenCalledTimes(1));
        expect(h.historical).not.toHaveBeenCalled();
        if (!release) throw new Error("Performance request did not start");
        release();
        await rejected;
        expect(h.historical).not.toHaveBeenCalled();
        expect(h.realtime).not.toHaveBeenCalled();
    });
    it("skips completed and no-task campaigns but retains zero totals for an explicitly supplied empty task", async () => {
        await run({ ...campaign({ task: { posts: { post: post() } } }), status: "completed" });
        await run(campaign({}));
        expect(h.historical).not.toHaveBeenCalled();
        await run(campaign({ task: { posts: {} } }));
        expect(h.historical.mock.calls[0][1].totalPosts).toBe(0);
        expect(h.ref).not.toHaveBeenCalled();
    });
    it("counts unsupported platforms as posts without fetching vendor data", async () => {
        await run(campaign({ task: { posts: { post: post({ platform: null }) } } }));
        expect(h.ref).not.toHaveBeenCalled();
        expect(h.historical.mock.calls[0][1]).toMatchObject({ totalPosts: 1, totalViews: 0 });
    });
});
