import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyticsPost, PerformanceEntry } from "../lib/types";
import { fetchBitlyData, fetchInstagramData, fetchTikTokData } from "../lib/vendors";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: { get: h.get, post: h.post } }));
const previous: PerformanceEntry = { views: 10, likes: 2, comments: 3, shares: 4, clicks: 6, extra: "retained" };
const post: AnalyticsPost = {
    task_id: "task",
    post_id: "post",
    creator_id: "creator",
    media_id: "media",
    video_id: "video",
    token: "synthetic",
    last_performance: previous,
};
beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());
describe("vendor boundaries", () => {
    it("uses the existing TikTok request shape and metric mapping", async () => {
        h.post.mockResolvedValue({
            data: { data: { videos: [{ like_count: 2, comment_count: 3, share_count: 4, view_count: 10 }] } },
        });
        expect(await fetchTikTokData(post)).toEqual(
            expect.objectContaining({ likes: 2, comments: 3, shares: 4, views: 10, date: expect.any(String) }),
        );
        expect(h.post).toHaveBeenCalledWith(
            "https://open.tiktokapis.com/v2/video/query/?fields=id,share_count,like_count,comment_count,view_count",
            { filters: { video_ids: ["video"] } },
            { headers: { Authorization: "Bearer synthetic", "Content-Type": "application/json" } },
        );
    });
    it.each([
        undefined,
        "facebook",
        "instagram",
    ])("uses %s Graph routing and preserves metric ordering", async (api_path) => {
        h.get.mockResolvedValue({ data: { data: [10, 3, 2, 4].map((value) => ({ values: [{ value }] })) } });
        expect(await fetchInstagramData({ ...post, api_path }, 8)).toMatchObject({
            views: 10,
            comments: 3,
            likes: 2,
            shares: 4,
            clicks: 8,
        });
        expect(h.get.mock.calls[0][0]).toBe(
            `${api_path === "instagram" ? "https://graph.instagram.com" : "https://graph.facebook.com"}/v24.0/media/insights?access_token=synthetic&metric=views,comments,likes,shares`,
        );
    });
    it("returns no Instagram performance for an empty successful response", async () => {
        h.get.mockResolvedValue({ data: { data: [] } });
        expect(await fetchInstagramData(post, 8)).toBeNull();
    });
    it("falls back to supplied metrics after provider failure and retains existing click totals", async () => {
        h.get.mockRejectedValue({ config: { access_token: "synthetic-sensitive" } });
        h.post.mockRejectedValue({ config: { access_token: "synthetic-sensitive" } });
        expect(await fetchInstagramData(post, 8)).toMatchObject({ ...previous, updated: expect.any(String) });
        expect(await fetchTikTokData(post)).toMatchObject({ ...previous, date: expect.any(String) });
        expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("synthetic-sensitive");
        expect(previous).not.toHaveProperty("updated");
        expect(previous).not.toHaveProperty("date");
    });
    it("retains arbitrary stored metadata while renewing only its provider timestamp", async () => {
        const legacy = { ...previous, clicks: null, date: 7, updated: 8, extra: { retained: true } };
        expect(await fetchInstagramData({ ...post, media_id: null, last_performance: legacy }, 9)).toMatchObject({
            ...legacy,
            updated: expect.any(String),
        });
        h.post.mockRejectedValueOnce(new Error("synthetic"));
        expect(await fetchTikTokData({ ...post, last_performance: legacy })).toMatchObject({
            ...legacy,
            date: expect.any(String),
        });
        expect(legacy).toMatchObject({ clicks: null, date: 7, updated: 8 });
    });
    it("uses no-media fallback without a provider request and rejects malformed stored metrics", async () => {
        expect(await fetchInstagramData({ ...post, media_id: null }, 8)).toMatchObject(previous);
        expect(h.get).not.toHaveBeenCalled();
        expect(await fetchInstagramData({ ...post, media_id: null, last_performance: { views: 1 } }, 8)).toBeNull();
    });
    it("keeps Bitly request normalization, headers and zero-on-failure behavior", async () => {
        h.get.mockResolvedValueOnce({ data: { total_clicks: 7 } }).mockRejectedValueOnce(new Error("synthetic"));
        vi.stubEnv("BITLY_ACCESS_TOKEN", "synthetic-bitly");
        try {
            expect(await fetchBitlyData({ ...post, short_link: "https://bit.ly/short" })).toBe(7);
            expect(h.get).toHaveBeenCalledWith(
                "https://api-ssl.bitly.com/v4/bitlinks/bit.ly/short/clicks/summary?unit=day&units=-1",
                { headers: { Authorization: "Bearer synthetic-bitly" } },
            );
            expect(await fetchBitlyData(post)).toBe(0);
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
