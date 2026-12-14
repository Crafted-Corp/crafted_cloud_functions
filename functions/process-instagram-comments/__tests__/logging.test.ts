import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processInstagramComments } from "../function-handler";
import { syncCampaign } from "../lib/comments";
import { CommentsLogger } from "../lib/logging";
import { TaskRequestError } from "../lib/taskClient";

const h = vi.hoisted(() => ({ database: vi.fn(), capture: vi.fn(), flush: vi.fn(), list: vi.fn(), store: vi.fn() }));
vi.mock("../lib/taskClient", async (original) => ({
    ...(await original<typeof import("../lib/taskClient")>()),
    listAmplifyPosts: h.list,
    storeInstagramComments: h.store,
}));
vi.mock("../lib/firebase", () => ({ default: { database: h.database } }));
vi.mock("../lib/sentry", () => ({ default: { captureException: h.capture, flush: h.flush } }));

const post = { platform: "instagram", media_id: "17900000000000001", creator_id: "creator" };
const row = { ...post, campaign_id: "campaign", task_id: "task", post_id: "post" };
const sensitive = "synthetic-sensitive@example.test/?access_token=private";
const response = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
let logs: Record<string, unknown>[];
const social = { api_path: "instagram", access_token: sensitive, instagram_user_id: "account" };
const app = (set = vi.fn(), lookup = vi.fn().mockResolvedValue({ val: () => social })) => ({
    database: () => ({ ref: () => ({ once: lookup, child: () => ({ set }) }) }),
});
const invoke = (method: string, query: Record<string, unknown> = {}): Promise<{ status: number; body: unknown }> =>
    new Promise((resolve) => {
        let status = 200;
        const res = {
            setHeader: vi.fn(),
            getHeader: vi.fn(),
            status: (value: number) => {
                status = value;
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
    vi.clearAllMocks();
    h.list.mockReset();
    h.store.mockReset();
    logs = [];
    vi.spyOn(console, "log").mockImplementation((value: unknown) => {
        if (typeof value !== "string") throw new Error("Expected one JSON string");
        logs.push(JSON.parse(value) as Record<string, unknown>);
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("comment failure diagnostics", () => {
    it("retains code100 details for the failed page without logging provider payloads", async () => {
        const logger = new CommentsLogger();
        logger.start("all");
        const request = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(
                response({
                    data: [{ id: "comment", text: sensitive }],
                    paging: { next: sensitive, cursors: { after: sensitive } },
                }),
            )
            .mockResolvedValueOnce(
                response(
                    {
                        error: {
                            code: 100,
                            error_subcode: 33,
                            fbtrace_id: "MetaTrace_123",
                            message: `Unsupported get request. ${sensitive}`,
                            error_user_msg: sensitive,
                        },
                    },
                    400,
                ),
            );
        const counts = await syncCampaign(
            app() as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            request,
            logger,
        );
        logger.finish(counts);
        expect(counts).toEqual({ campaigns: 1, postsProcessed: 0, commentsCollected: 0, skipped: 0, failed: 1 });
        expect(logs[1]).toMatchObject({
            operation: "comments_post_failed",
            severity: "WARNING",
            campaign_id: "campaign",
            task_id: "task",
            post_id: "post",
            creator_id: "creator",
            media_id: post.media_id,
            phase: "meta_fetch",
            category: "provider",
            status: 400,
            code: 100,
            subcode: 33,
            meta_trace_id: "MetaTrace_123",
            provider_reason: "unsupported_get_request",
            login_route: "instagram",
            page_number: 2,
        });
        expect(logs[2]).toMatchObject({
            operation: "comments_run_completed",
            outcome: "partial",
            ...counts,
            failed_by_phase: { meta_fetch: 1 },
            failed_by_reason: { "meta_fetch/provider": 1 },
            provider_errors_by_code: { "100": 1 },
        });
        expect(new Set(logs.map((line) => line.run_id)).size).toBe(1);
        expect(JSON.stringify(logs)).not.toContain(sensitive);
        expect(h.store).not.toHaveBeenCalled();
    });
    it.each([
        { message: "(#100) Unsupported get request. synthetic", reason: "unsupported_get_request" },
        { message: "(#100) Tried accessing nonexisting field (comments) on node type", reason: "nonexisting_field" },
        { message: "Invalid parameter", reason: "invalid_parameter" },
        { message: sensitive, reason: "provider_rejected" },
    ])("uses a fixed reason for $reason without echoing the message", async ({ message, reason }) => {
        await syncCampaign(
            app() as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            vi.fn<typeof fetch>().mockResolvedValue(response({ error: { code: 100, message } }, 400)),
        );
        expect(logs[0]).toMatchObject({ code: 100, provider_reason: reason });
        expect(JSON.stringify(logs)).not.toContain(message);
    });
    it("preserves the provider error when saving its credential marker also fails", async () => {
        const set = vi.fn().mockRejectedValue(new Error(sensitive));
        const logger = new CommentsLogger();
        const counts = await syncCampaign(
            app(set) as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            vi.fn<typeof fetch>().mockResolvedValue(response({ error: { code: 190, error_subcode: 460 } }, 400)),
            logger,
        );
        logger.finish(counts);
        expect(set).toHaveBeenCalledWith(expect.objectContaining({ code: 190, subcode: 460 }));
        expect(counts.failed).toBe(1);
        expect(logs[0]).toMatchObject({ operation: "comments_social_error_store_failed", phase: "social_error_store" });
        expect(logs[1]).toMatchObject({
            operation: "comments_post_failed",
            phase: "meta_fetch",
            category: "provider",
            code: 190,
            subcode: 460,
            provider_reason: "password_changed",
        });
        expect(logs[2]).toMatchObject({ failed: 1, social_error_store_failures: 1 });
        expect(h.store).not.toHaveBeenCalled();
        expect(JSON.stringify(logs)).not.toContain(sensitive);
    });
    it("distinguishes lookup failures from internal result-write errors", async () => {
        const logger = new CommentsLogger();
        await syncCampaign(
            app(vi.fn(), vi.fn().mockRejectedValue(new Error(sensitive))) as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            vi.fn<typeof fetch>(),
            logger,
        );
        h.store.mockRejectedValueOnce(new TaskRequestError("status", 503));
        await syncCampaign(
            app() as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            vi.fn<typeof fetch>().mockResolvedValue(response({ data: [] })),
            logger,
        );
        expect(logs[0]).toMatchObject({ phase: "social_lookup", category: "storage" });
        expect(logs[1]).toMatchObject({ phase: "comments_store", category: "status", status: 503 });
        expect(JSON.stringify(logs)).not.toContain(sensitive);
    });
    it.each([
        { value: null, reason: "missing_social" },
        { value: { ...social, access_token: "null" }, reason: "missing_token" },
        { value: { ...social, api_path: "unknown" }, reason: "unsupported_login_route" },
        { value: { ...social, instagram_user_id: "" }, reason: "missing_account_id" },
    ])("summarizes $reason without a per-post skip event", async ({ value, reason }) => {
        const logger = new CommentsLogger();
        const request = vi.fn<typeof fetch>();
        const counts = await syncCampaign(
            app(vi.fn(), vi.fn().mockResolvedValue({ val: () => value })) as never,
            "campaign",
            { tasks: { task: { posts: { post } } } },
            request,
            logger,
        );
        logger.finish(counts);
        expect(counts.skipped).toBe(1);
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({ skipped: 1, skipped_by_reason: { [reason]: 1 } });
        expect(request).not.toHaveBeenCalled();
    });
    it("omits malformed identifiers and trace values at the logging boundary", () => {
        const logger = new CommentsLogger();
        logger.postFailed(
            { campaign_id: sensitive, task_id: "x".repeat(129), post_id: "post", media_id: sensitive },
            { phase: "meta_fetch", category: "provider", meta_trace_id: sensitive, code: Number.NaN },
        );
        expect(logs[0]).toMatchObject({ post_id: "post" });
        expect(logs[0]).not.toHaveProperty("campaign_id");
        expect(logs[0]).not.toHaveProperty("task_id");
        expect(logs[0]).not.toHaveProperty("media_id");
        expect(logs[0]).not.toHaveProperty("meta_trace_id");
        expect(logs[0]).not.toHaveProperty("code");
    });
});

describe("run lifecycle", () => {
    it("matches the HTTP counts and explains mixed outcomes in one summary", async () => {
        h.database.mockImplementation(app().database);
        h.list.mockResolvedValue([
            row,
            { ...row, post_id: "skip", platform: "tiktok" },
            { ...row, post_id: "missing-media", media_id: null },
            { ...row, post_id: "fail" },
        ]);
        vi.stubGlobal(
            "fetch",
            vi
                .fn<typeof fetch>()
                .mockResolvedValueOnce(response({ data: [{ id: "comment", text: sensitive }] }))
                .mockRejectedValueOnce(new Error(sensitive)),
        );
        const result = await invoke("POST");
        expect(result).toEqual({
            status: 200,
            body: { campaigns: 1, postsProcessed: 1, commentsCollected: 1, skipped: 2, failed: 1 },
        });
        expect(logs).toHaveLength(3);
        expect(logs[0]).toMatchObject({ operation: "comments_run_started", scope: "all", severity: "INFO" });
        expect(logs[2]).toMatchObject({
            operation: "comments_run_completed",
            severity: "WARNING",
            outcome: "partial",
            ...(result.body as object),
            skipped_by_reason: { not_instagram: 1, missing_media_id: 1 },
            failed_by_phase: { meta_fetch: 1 },
        });
        expect(logs[2].duration_ms).toEqual(expect.any(Number));
        expect(new Set(logs.map((line) => line.run_id)).size).toBe(1);
        expect(JSON.stringify(logs)).not.toContain(sensitive);
    });
    it("finishes an empty campaign with matching counts and info severity", async () => {
        h.list.mockResolvedValue([]);
        const result = await invoke("POST", { campaign_id: "campaign" });
        expect(logs).toHaveLength(2);
        expect(logs[1]).toMatchObject({
            operation: "comments_run_completed",
            severity: "INFO",
            campaigns: 1,
            ...(result.body as object),
        });
    });
    it("reports fatal task-list failures through logs and sanitized Sentry", async () => {
        h.list.mockRejectedValue(new TaskRequestError("transport"));
        expect((await invoke("POST")).status).toBe(500);
        expect(logs).toHaveLength(2);
        expect(logs[1]).toMatchObject({
            operation: "comments_run_failed",
            severity: "ERROR",
            status: 500,
            failure: { phase: "task_list", category: "transport" },
        });
        expect(h.capture).toHaveBeenCalledWith(
            expect.objectContaining({ message: "Comment synchronization failed: task_list/transport" }),
            expect.objectContaining({ tags: expect.objectContaining({ run_id: logs[0].run_id }) }),
        );
    });
    it.each(["capture", "flush"] as const)("returns its generic failure when Sentry %s throws", async (operation) => {
        h.list.mockRejectedValue(new Error(sensitive));
        if (operation === "capture")
            h.capture.mockImplementationOnce(() => {
                throw new Error(sensitive);
            });
        else h.flush.mockRejectedValueOnce(new Error(sensitive));
        expect(await invoke("POST")).toEqual({ status: 500, body: { error: "Comment synchronization failed" } });
        expect(logs).toHaveLength(2);
        expect(logs[1]).toMatchObject({ operation: "comments_run_failed", status: 500 });
        expect(JSON.stringify(logs)).not.toContain(sensitive);
    });
    it("does not echo requested identifiers on rejection or a missing campaign", async () => {
        const requestedSecret = "synthetic_secret_that_matches_id_rules";
        await invoke("POST", { campaign_id: sensitive });
        h.list.mockRejectedValue(new TaskRequestError("status", 404));
        expect((await invoke("POST", { campaign_id: requestedSecret })).status).toBe(404);
        expect(logs).toHaveLength(3);
        expect(logs[0]).toMatchObject({ operation: "comments_request_rejected", reason: "campaign_id", status: 400 });
        expect(logs[2]).toMatchObject({ operation: "comments_run_failed", status: 404, severity: "WARNING" });
        expect(JSON.stringify(logs)).not.toContain(sensitive);
        expect(JSON.stringify(logs)).not.toContain(requestedSecret);
        expect(h.capture).not.toHaveBeenCalled();
    });
});
