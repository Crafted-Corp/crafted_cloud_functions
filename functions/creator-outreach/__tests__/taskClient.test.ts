import type { OutreachRequest } from "../lib/schemas";
import { type BlastRecipient, listBlastRecipients, RecipientRequestError, storeBlastResult } from "../lib/taskClient";

const SECRET = "s".repeat(32);
const SERVER = "https://server.example.test";
const ENDPOINT = `${SERVER}/api/internal/outreach/recipients`;

interface Page {
    recipients: BlastRecipient[];
    next_cursor: string | null;
}

interface SentRequest {
    url: string;
    secret: string | null;
    body: Record<string, unknown>;
}

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

const jsonResponse = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const page = (recipients: BlastRecipient[], next_cursor: string | null): Response =>
    jsonResponse({ statuscode: 200, recipients, next_cursor } satisfies Page & { statuscode: number });

const sentRequests = (): SentRequest[] =>
    fetchMock.mock.calls.map(([input, init]) => {
        const headers = new Headers(init?.headers);
        return {
            url: String(input),
            secret: headers.get("x-task-internal-secret"),
            body: JSON.parse(String(init?.body)),
        };
    });

const studioRequest: OutreachRequest = {
    product: "studio",
    brand_id: "brand-1",
    message: "",
    task: { uid: "task-1", name: "Brief", regions: [{ value: "CA" }, { value: "USA" }], price: 15000 },
};

const amplifyRequest: OutreachRequest = {
    product: "amplify",
    brand_id: "brand-1",
    message: "join",
    campaign_id: "camp-1",
    campaign_name: "Camp",
    follower_count: [1000, 100000],
    platforms: ["tiktok", "instagram"],
    states: ["TX"],
};

const recipient = (id: string, email: string, extra: Partial<BlastRecipient> = {}): BlastRecipient => ({
    id,
    email,
    name: `Name ${id}`,
    ...extra,
});

let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("SERVER_API_URL", SERVER);
    vi.stubEnv("TASK_INTERNAL_SECRET", SECRET);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    logSpy.mockRestore();
});

describe("listBlastRecipients", () => {
    it("follows next_cursor across two pages and sends the studio criteria with the secret", async () => {
        fetchMock
            .mockResolvedValueOnce(page([recipient("a", "a@x.com")], "cursor-1"))
            .mockResolvedValueOnce(page([recipient("b", "b@x.com", { tiktok_suggested_rate: 5000 })], null));

        const recipients = await listBlastRecipients(studioRequest);

        expect(recipients.map((r) => r.id)).toEqual(["a", "b"]);
        expect(recipients[1].tiktok_suggested_rate).toBe(5000);
        expect(sentRequests()).toEqual([
            { url: ENDPOINT, secret: SECRET, body: { product: "studio", regions: ["CA", "USA"] } },
            { url: ENDPOINT, secret: SECRET, body: { product: "studio", regions: ["CA", "USA"], cursor: "cursor-1" } },
        ]);
        expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    });

    it("sends the amplify criteria and nothing else from the request", async () => {
        fetchMock.mockResolvedValueOnce(page([], null));

        await listBlastRecipients(amplifyRequest);

        expect(sentRequests()[0].body).toEqual({
            product: "amplify",
            states: ["TX"],
            platforms: ["tiktok", "instagram"],
            follower_count: [1000, 100000],
        });
    });

    it("keeps paging past an empty page that still carries a cursor", async () => {
        fetchMock
            .mockResolvedValueOnce(page([], "cursor-1"))
            .mockResolvedValueOnce(page([recipient("a", "a@x.com")], null));

        const recipients = await listBlastRecipients(studioRequest);

        expect(recipients.map((r) => r.id)).toEqual(["a"]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("keeps one recipient per address across pages, compared trimmed and lower-cased, first one winning", async () => {
        fetchMock
            .mockResolvedValueOnce(page([recipient("a", "Same@X.com"), recipient("b", "b@x.com")], "cursor-1"))
            .mockResolvedValueOnce(page([recipient("c", "  same@x.COM "), recipient("d", "B@x.com")], null));

        const recipients = await listBlastRecipients(studioRequest);

        expect(recipients.map((r) => r.id)).toEqual(["a", "b"]);
        expect(recipients[0].email).toBe("Same@X.com");
    });

    it("logs counts and never an address", async () => {
        fetchMock.mockResolvedValueOnce(page([recipient("a", "a@x.com"), recipient("b", "A@x.com")], null));

        await listBlastRecipients(studioRequest);

        const logged = logSpy.mock.calls.flat().join("\n");
        expect(logged).toContain("received 1 recipients over 1 pages (1 duplicate addresses dropped)");
        expect(logged).not.toMatch(/@/);
    });

    it.each([401, 500])("throws on HTTP %i", async (status) => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ statuscode: status, message: "no" }, status));

        const failure = listBlastRecipients(studioRequest);

        await expect(failure).rejects.toBeInstanceOf(RecipientRequestError);
        await expect(failure).rejects.toMatchObject({ failure: "status", status });
    });

    it("throws when a later page fails, returning nothing from the earlier one", async () => {
        fetchMock
            .mockResolvedValueOnce(page([recipient("a", "a@x.com")], "cursor-1"))
            .mockResolvedValueOnce(jsonResponse({}, 500));

        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "status", status: 500 });
    });

    it("throws on a network error or a timeout", async () => {
        fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "transport" });

        fetchMock.mockRejectedValueOnce(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "transport" });
    });

    it("bounds every request with an abort signal", async () => {
        fetchMock.mockResolvedValueOnce(page([], null));

        await listBlastRecipients(studioRequest);

        expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it.each([
        ["a body that is not JSON", new Response("<html>", { status: 200 })],
        ["a recipient missing its email", jsonResponse({ recipients: [{ id: "a", name: "" }], next_cursor: null })],
        [
            "a rate that is not a number",
            jsonResponse({
                recipients: [{ id: "a", email: "a@x.com", name: "", tiktok_suggested_rate: "5000" }],
                next_cursor: null,
            }),
        ],
        ["a missing next_cursor", jsonResponse({ recipients: [] })],
        ["an empty next_cursor", jsonResponse({ recipients: [], next_cursor: "" })],
    ])("throws on %s", async (_case, response) => {
        fetchMock.mockResolvedValueOnce(response);

        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "malformed" });
    });

    it("throws instead of looping when the server repeats a cursor", async () => {
        fetchMock
            .mockResolvedValueOnce(page([], "cursor-1"))
            .mockResolvedValueOnce(page([], "cursor-2"))
            .mockResolvedValueOnce(page([], "cursor-1"));

        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "repeated_cursor" });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([
        ["no server URL", { SERVER_API_URL: "", TASK_INTERNAL_SECRET: SECRET }],
        ["no secret", { SERVER_API_URL: SERVER, TASK_INTERNAL_SECRET: "" }],
        ["a secret under 32 characters", { SERVER_API_URL: SERVER, TASK_INTERNAL_SECRET: "s".repeat(31) }],
        ["a server URL that does not parse", { SERVER_API_URL: "not a url", TASK_INTERNAL_SECRET: SECRET }],
    ])("throws without calling the server when there is %s", async (_case, env) => {
        vi.stubEnv("SERVER_API_URL", env.SERVER_API_URL);
        vi.stubEnv("TASK_INTERNAL_SECRET", env.TASK_INTERNAL_SECRET);

        await expect(listBlastRecipients(studioRequest)).rejects.toMatchObject({ failure: "configuration" });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("reads its configuration at call time, not at import", async () => {
        vi.stubEnv("SERVER_API_URL", "https://later.example.test/");
        vi.stubEnv("TASK_INTERNAL_SECRET", "t".repeat(40));
        fetchMock.mockResolvedValueOnce(page([], null));

        await listBlastRecipients(studioRequest);

        expect(sentRequests()[0]).toMatchObject({
            url: "https://later.example.test/api/internal/outreach/recipients",
            secret: "t".repeat(40),
        });
    });
});

describe("storeBlastResult", () => {
    it.each([
        [studioRequest, "studio-tasks/task-1"],
        [amplifyRequest, "amplify-campaigns/camp-1"],
    ] as const)("sends the stored result to its product endpoint", async (request, target) => {
        const result = { messages: "message-id", sent: 1, failed: 0 };
        fetchMock.mockResolvedValue(jsonResponse({}));
        await storeBlastResult(request, result);
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
            `${SERVER}/api/internal/tasks/${target}/invites`,
            expect.objectContaining({ method: "PUT", body: JSON.stringify(result) }),
        );
        expect(sentRequests()[0].secret).toBe(SECRET);
    });
    it.each([401, 404, 500])("fails when storing returns HTTP%s", async (status) => {
        fetchMock.mockResolvedValue(jsonResponse({}, status));
        await expect(storeBlastResult(studioRequest, { messages: "", sent: 0, failed: 0 })).rejects.toMatchObject({
            status,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
