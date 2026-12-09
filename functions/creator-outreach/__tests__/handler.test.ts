const h = vi.hoisted(() => {
    const refSet = vi.fn();
    const refUpdate = vi.fn();
    const refOnce = vi.fn();
    const ref = vi.fn((path?: string) => (path === undefined ? { update: refUpdate } : { set: refSet, once: refOnce }));
    const database = vi.fn(() => ({ ref }));
    return {
        refSet,
        refUpdate,
        refOnce,
        ref,
        database,
        captureException: vi.fn(),
        listBlastRecipients: vi.fn(),
        storeBlastResult: vi.fn(),
        sendOutreachEmails: vi.fn(),
    };
});

vi.mock("../lib/firebase", () => ({ default: { database: h.database } }));
vi.mock("../lib/sentry", () => ({ default: { captureException: h.captureException } }));
vi.mock("../lib/taskClient", () => ({
    listBlastRecipients: h.listBlastRecipients,
    storeBlastResult: h.storeBlastResult,
}));
vi.mock("../lib/email", () => ({ sendOutreachEmails: h.sendOutreachEmails }));

import { creatorOutreach } from "../function-handler";

type ResMock = {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
    getHeader: ReturnType<typeof vi.fn>;
};

const invoke = (body: unknown): Promise<ResMock> =>
    new Promise((resolve) => {
        const res: ResMock = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(() => {
                resolve(res);
                return res;
            }),
            setHeader: vi.fn(),
            getHeader: vi.fn(() => undefined),
        };
        creatorOutreach({ body, method: "POST", headers: {} } as never, res as never);
    });

const studioBody = {
    product: "studio",
    brand_id: "brand-1",
    message: "hello",
    task: { uid: "task-1", name: "Brief", regions: [{ value: "CA" }], price: 15000 },
};

const amplifyBody = {
    product: "amplify",
    brand_id: "brand-1",
    message: "join",
    campaign_id: "camp-1",
    campaign_name: "Camp",
    follower_count: [1000, 100000],
    platforms: ["tiktok"],
    states: ["USA"],
};

const matched = [{ id: "c1", email: "c1@x.com", name: "Cee One" }];
const blastResults = { messages: "m1", sent: 1, failed: 0 };

let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.clearAllMocks();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
});

describe("creatorOutreach", () => {
    it("returns 400 without asking for recipients or emailing when the body is invalid", async () => {
        const res = await invoke({ product: "studio" });

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ status: "400", statuscode: "-1", message: "Validation failed" }),
        );
        expect(h.listBlastRecipients).not.toHaveBeenCalled();
        expect(h.sendOutreachEmails).not.toHaveBeenCalled();
        expect(warnSpy).toHaveBeenCalled();
    });

    it("returns 200 with the full response envelope on a valid studio body", async () => {
        h.listBlastRecipients.mockResolvedValue(matched);
        h.sendOutreachEmails.mockResolvedValue(blastResults);

        const res = await invoke(studioBody);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({
            status: "200",
            statuscode: "1",
            message: "hello",
            length: 1,
            data: matched,
            blastResults,
        });
    });

    it.each([studioBody, amplifyBody])("stores the blast result through the server", async (body) => {
        h.listBlastRecipients.mockResolvedValue(matched);
        h.sendOutreachEmails.mockResolvedValue(blastResults);
        await invoke(body);
        expect(h.storeBlastResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(body), blastResults);
        expect(h.database).not.toHaveBeenCalled();
    });

    it("returns an error after a result write is refused", async () => {
        h.listBlastRecipients.mockResolvedValue(matched);
        h.sendOutreachEmails.mockResolvedValue(blastResults);
        h.storeBlastResult.mockRejectedValueOnce(new Error("Task result refused"));
        const res = await invoke(studioBody);
        expect(res.status).toHaveBeenCalledWith(500);
        expect(h.sendOutreachEmails).toHaveBeenCalledTimes(1);
        expect(h.database).not.toHaveBeenCalled();
    });

    it.each([
        ["studio", studioBody],
        ["amplify", amplifyBody],
    ] as const)("asks the server for the %s blast's recipients and emails exactly those", async (_product, body) => {
        h.listBlastRecipients.mockResolvedValue(matched);
        h.sendOutreachEmails.mockResolvedValue(blastResults);

        await invoke(body);

        expect(h.listBlastRecipients).toHaveBeenCalledTimes(1);
        expect(h.listBlastRecipients).toHaveBeenCalledWith(expect.objectContaining(body));
        expect(h.sendOutreachEmails).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(body), matched);
    });

    it.each([
        ["studio", studioBody],
        ["amplify", amplifyBody],
    ] as const)("captures the error and returns 500 without sending or storing when the %s recipients request fails", async (_product, body) => {
        h.listBlastRecipients.mockRejectedValue(new Error("recipients boom"));

        const res = await invoke(body);

        expect(h.captureException).toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                status: "500",
                message: "An unexpected error occurred during creator outreach.",
            }),
        );
        expect(h.sendOutreachEmails).not.toHaveBeenCalled();
        expect(h.refSet).not.toHaveBeenCalled();
        expect(h.refUpdate).not.toHaveBeenCalled();
    });

    it("logs the processing start line and the completion summary on the happy path", async () => {
        h.listBlastRecipients.mockResolvedValue(matched);
        h.sendOutreachEmails.mockResolvedValue(blastResults);

        await invoke(studioBody);

        expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("creator-outreach: processing studio blast"));
        expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/completed studio blast.*matched=1 sent=1 failed=0/));
    });
});
