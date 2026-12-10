import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshAllCampaignAnalytics } from "../function-handler";
import { resolveEnvironment, verifyCredentialProject } from "../lib/environment";
import { TaskRequestError } from "../lib/taskClient";

const h = vi.hoisted(() => ({ list: vi.fn(), process: vi.fn(), capture: vi.fn() }));
vi.mock("../lib/analytics", () => ({ processCampaignAnalytics: h.process }));
vi.mock("../lib/taskClient", async (original) => ({
    ...(await original<typeof import("../lib/taskClient")>()),
    listCampaigns: h.list,
}));
vi.mock("../lib/sentry", () => ({ default: { captureException: h.capture } }));
interface Reply {
    status: number;
    body: unknown;
    headers: Record<string, string | number | string[]>;
}
const invoke = (method: string, query: Record<string, unknown> = {}): Promise<Reply> =>
    new Promise((resolve) => {
        const result: Reply = { status: 200, body: undefined, headers: {} };
        const res = {
            statusCode: 200,
            setHeader: (name: string, value: string | number | string[]): void => {
                result.headers[name] = value;
            },
            getHeader: (name: string): string | number | string[] | undefined => result.headers[name],
            status: (code: number) => {
                result.status = code;
                return res;
            },
            json: (body: unknown) => {
                result.body = body;
                resolve(result);
                return res;
            },
            end: (): void => {
                result.status = res.statusCode;
                resolve(result);
            },
        };
        refreshAllCampaignAnalytics(
            {
                method,
                query,
                headers: { origin: "https://dashboard.example.test", "access-control-request-method": "GET" },
            } as never,
            res as never,
        );
    });
beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());
describe("dashboard and scheduler boundary", () => {
    it("keeps the dashboard GET success envelope and reflected CORS origin", async () => {
        h.list.mockResolvedValue(new Map());
        const result = await invoke("GET", { campaign_id: "campaign" });
        expect(result).toMatchObject({
            status: 200,
            body: { statuscode: 200, message: "Successfully updated analytics for campaign campaign" },
            headers: { "Access-Control-Allow-Origin": "https://dashboard.example.test" },
        });
        expect(h.list).toHaveBeenCalledWith("campaign");
        expect(h.process).not.toHaveBeenCalled();
    });
    it("answers OPTIONS before listing or writing", async () => {
        const result = await invoke("OPTIONS");
        expect(result.status).toBe(204);
        expect(result.headers["Access-Control-Allow-Methods"]).toContain("GET");
        expect(h.list).not.toHaveBeenCalled();
        expect(h.process).not.toHaveBeenCalled();
    });
    it("accepts scheduler POST and reuses one social cache across the returned campaigns", async () => {
        h.list.mockResolvedValue(
            new Map([
                ["first", { brand_id: "brand", status: "active", tasks: {} }],
                ["second", { brand_id: "brand", status: "active", tasks: {} }],
            ]),
        );
        const result = await invoke("POST");
        expect(result.body).toEqual({ statuscode: 200, message: "Successfully updated campaign analytics" });
        expect(h.process).toHaveBeenCalledTimes(2);
        expect(h.process.mock.calls[0][0].instagramCreators).toBe(h.process.mock.calls[1][0].instagramCreators);
    });
    it("preserves scoped404 and processing500 responses", async () => {
        h.list.mockRejectedValueOnce(new TaskRequestError("status", 404));
        expect(await invoke("GET", { campaign_id: "missing" })).toMatchObject({
            status: 404,
            body: { statuscode: 404, message: "Campaign missing not found." },
        });
        h.list.mockResolvedValueOnce(new Map([["campaign", { brand_id: "brand", status: "active", tasks: {} }]]));
        h.process.mockRejectedValueOnce(new TaskRequestError("status", 500));
        expect(await invoke("GET", { campaign_id: "campaign" })).toMatchObject({
            status: 500,
            body: { statuscode: 500, message: "Failed to process campaign campaign." },
        });
    });
    it.each([
        ["first", "second"],
        { malformed: "query" },
    ])("fails malformed provided scope without processing all campaigns", async (campaign_id) => {
        expect((await invoke("GET", { campaign_id })).status).toBe(500);
        expect(h.list).not.toHaveBeenCalled();
        expect(h.process).not.toHaveBeenCalled();
    });
    it("keeps empty-string scope as the existing batch request", async () => {
        h.list.mockResolvedValue(new Map());
        expect((await invoke("GET", { campaign_id: "" })).status).toBe(200);
        expect(h.list).toHaveBeenCalledWith(undefined);
    });
});

describe("environment isolation", () => {
    it.each([undefined, "production", ""])("rejects invalid environment %s", (value) => {
        expect(() => resolveEnvironment(value)).toThrow();
    });
    it.each(["dev", "staging", "prod"])("requires matching Firebase project for %s", (value) => {
        const config = resolveEnvironment(value);
        expect(() => verifyCredentialProject(config, { project_id: config.projectId })).not.toThrow();
        expect(() => verifyCredentialProject(config, { project_id: "other" })).toThrow();
    });
});
