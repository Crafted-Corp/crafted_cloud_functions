import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listCampaigns, storeHistoricalPoint, storePerformance, storeRealtimeAnalytics } from "../lib/taskClient";
import type { AmplifyPostRow, CampaignTotals } from "../lib/types";

const request = vi.fn<typeof fetch>();
const response = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status });
const row: AmplifyPostRow = {
    campaign_id: "campaign",
    brand_id: "brand",
    campaign_status: "active",
    task_id: "task",
    post_id: "post",
    creator_id: "creator",
    platform: "instagram",
    media_id: "media",
    link: null,
    short_link: null,
    last_performance: null,
};
const totals: CampaignTotals = {
    totalViews: 0,
    totalLikes: 0,
    totalComments: 0,
    totalShares: 0,
    totalPosts: 0,
    totalClicks: 0,
    updated: "now",
};
beforeEach(() => {
    request.mockReset();
    vi.stubGlobal("fetch", request);
    vi.stubEnv("SERVER_API_URL", "https://server.example.test");
    vi.stubEnv("TASK_INTERNAL_SECRET", "s".repeat(32));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});
describe("analytics task client", () => {
    it("follows empty pages, preserves scope and rebuilds the previous campaign shape", async () => {
        request
            .mockResolvedValueOnce(response({ rows: [], next_cursor: "cursor" }))
            .mockResolvedValueOnce(response({ rows: [row], next_cursor: null }));
        const campaigns = await listCampaigns("campaign");
        expect(campaigns.get("campaign")).toEqual({
            brand_id: "brand",
            status: "active",
            tasks: { task: { posts: { post: row } } },
        });
        const url = new URL(String(request.mock.calls[1][0]));
        expect(url.searchParams.get("campaign_id")).toBe("campaign");
        expect(url.searchParams.get("cursor")).toBe("cursor");
        expect(request.mock.calls[1][1]).toMatchObject({ redirect: "error" });
        expect(new Headers(request.mock.calls[1][1]?.headers).get("x-task-internal-secret")).toBe("s".repeat(32));
    });
    it("normalizes omitted nullable post fields while keeping the required performance boundary", async () => {
        const {
            creator_id: _creator,
            platform: _platform,
            media_id: _media,
            link: _link,
            short_link: _short,
            ...wire
        } = row;
        request.mockResolvedValueOnce(response({ rows: [wire], next_cursor: null }));
        expect((await listCampaigns()).get("campaign")?.tasks.task.posts.post).toMatchObject({
            creator_id: null,
            platform: null,
            media_id: null,
            link: null,
            short_link: null,
            last_performance: null,
        });
        request.mockResolvedValueOnce(response({ rows: [{ ...row, media_id: 7 }], next_cursor: null }));
        await expect(listCampaigns()).rejects.toThrow("malformed");
        const { last_performance: _performance, ...missingPerformance } = row;
        request.mockResolvedValueOnce(response({ rows: [missingPerformance], next_cursor: null }));
        await expect(listCampaigns()).rejects.toThrow("malformed");
    });
    it("leaves known zero-post campaigns empty without inventing metadata", async () => {
        request.mockResolvedValue(response({ rows: [], next_cursor: null }));
        expect((await listCampaigns("campaign")).size).toBe(0);
    });
    it.each([401, 404, 500])("preserves HTTP%s failures", async (status) => {
        request.mockResolvedValue(response({}, status));
        await expect(listCampaigns("campaign")).rejects.toMatchObject({ status });
    });
    it("rejects malformed rows, mismatched campaign IDs and repeated cursors", async () => {
        request.mockResolvedValueOnce(response({ rows: [{}], next_cursor: null }));
        await expect(listCampaigns()).rejects.toThrow("malformed");
        request.mockResolvedValueOnce(response({ rows: [row], next_cursor: null }));
        await expect(listCampaigns("other")).rejects.toThrow("campaign_scope");
        request.mockImplementation(async () => response({ rows: [], next_cursor: "same" }));
        await expect(listCampaigns()).rejects.toThrow("pagination");
    });
    it("awaits each performance and totals write with the unchanged payload", async () => {
        request.mockResolvedValue(response({}));
        const metrics = { views: 1, likes: 2, comments: 3, shares: 4 };
        await storePerformance("campaign", row, metrics);
        await storeHistoricalPoint("campaign", totals);
        await storeRealtimeAnalytics("campaign", totals);
        expect(
            request.mock.calls.map(([url, init]) => [
                String(url).split("/api/internal/tasks/")[1],
                init?.method,
                JSON.parse(String(init?.body)),
            ]),
        ).toEqual([
            ["amplify-campaigns/campaign/tasks/task/posts/post/performance", "POST", metrics],
            ["amplify-campaigns/campaign/historical-analytics", "POST", totals],
            ["amplify-campaigns/campaign/realtime-analytics", "PATCH", totals],
        ]);
    });
    it("fails closed for missing settings and unreachable servers", async () => {
        vi.stubEnv("TASK_INTERNAL_SECRET", "short");
        await expect(listCampaigns()).rejects.toThrow("configuration");
        expect(request).not.toHaveBeenCalled();
        vi.stubEnv("TASK_INTERNAL_SECRET", "s".repeat(32));
        request.mockRejectedValue(new Error("synthetic"));
        await expect(listCampaigns()).rejects.toThrow("transport");
    });
});
