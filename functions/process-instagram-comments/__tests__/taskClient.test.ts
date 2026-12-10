import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAmplifyPosts, storeInstagramComments } from "../lib/taskClient";

const request = vi.fn<typeof fetch>();
const response = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const row = {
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
describe("task server boundary", () => {
    it("follows empty pages and keeps campaign scope with the secret", async () => {
        request
            .mockResolvedValueOnce(response({ rows: [], next_cursor: "cursor" }))
            .mockResolvedValueOnce(response({ rows: [row], next_cursor: null }));
        expect(await listAmplifyPosts({ campaignId: "campaign" })).toEqual([row]);
        const url = new URL(String(request.mock.calls[1][0]));
        expect(url.searchParams.get("campaign_id")).toBe("campaign");
        expect(url.searchParams.get("cursor")).toBe("cursor");
        expect(new Headers(request.mock.calls[1][1]?.headers).get("x-task-internal-secret")).toBe("s".repeat(32));
    });
    it("rejects a post from another campaign", async () => {
        request.mockResolvedValue(response({ rows: [{ ...row, campaign_id: "other" }], next_cursor: null }));
        await expect(listAmplifyPosts({ campaignId: "campaign" })).rejects.toThrow("campaign_scope");
    });
    it("rejects repeated cursors", async () => {
        request.mockImplementation(async () => response({ rows: [], next_cursor: "same" }));
        await expect(listAmplifyPosts()).rejects.toThrow("pagination");
        expect(request).toHaveBeenCalledTimes(2);
    });
    it.each([401, 404, 500])("retains HTTP%s without fallback", async (status) => {
        request.mockResolvedValue(response({}, status));
        await expect(listAmplifyPosts()).rejects.toMatchObject({ status });
    });
    it("rejects malformed rows and transport failures", async () => {
        request.mockResolvedValueOnce(response({ rows: [{}], next_cursor: null }));
        await expect(listAmplifyPosts()).rejects.toThrow("malformed");
        request.mockRejectedValueOnce(new Error("synthetic"));
        await expect(listAmplifyPosts()).rejects.toThrow("transport");
    });
    it("replaces only the complete comments array with one PUT", async () => {
        request.mockResolvedValue(response({}));
        const comments = [{ id: "comment" }];
        await storeInstagramComments(row, comments);
        expect(request).toHaveBeenCalledExactlyOnceWith(
            "https://server.example.test/api/internal/tasks/amplify-campaigns/campaign/instagram-comments/post",
            expect.objectContaining({ method: "PUT", body: JSON.stringify(comments) }),
        );
    });
    it("fails before requests when settings are missing or the secret is short", async () => {
        vi.stubEnv("TASK_INTERNAL_SECRET", "short");
        await expect(listAmplifyPosts()).rejects.toThrow("configuration");
        expect(request).not.toHaveBeenCalled();
    });
});
