import sgMail from "@sendgrid/mail";

const h = vi.hoisted(() => ({ captureMessage: vi.fn(), captureException: vi.fn() }));

vi.mock("@sendgrid/mail", () => ({
    default: { setApiKey: vi.fn(), send: vi.fn() },
}));
vi.mock("../lib/firebase", () => ({ default: {} }));
vi.mock("../lib/sentry", () => ({
    default: { captureMessage: h.captureMessage, captureException: h.captureException },
}));

// Imported after the mocks so the real module load exercises the real
// path.resolve(__dirname, "../templates/*.hbs") reads — a failed import here
// is itself the template-path regression guard.
import type { OutreachDatabase } from "../lib/email";
import { calculateAmplifySuggestedRate, extractResults, sendOutreachEmails } from "../lib/email";
import type { AmplifyOutreachRequest, StudioOutreachRequest } from "../lib/schemas";
import type { BlastRecipient } from "../lib/taskClient";

interface SentMessage {
    to: string;
    html: string;
}

type SendTuple = [{ statusCode: number; headers: Record<string, string> }, unknown];

const accepted = (id: string): SendTuple => [{ statusCode: 202, headers: { "x-message-id": id } }, {}];

const refusal = (code: number): Error & { code: number } => Object.assign(new Error("Bad Request"), { code });

const sendMock = vi.mocked(sgMail.send);

const sentMessages = (): SentMessage[] =>
    sendMock.mock.calls.map(([message]) => {
        if (Array.isArray(message) || typeof message.to !== "string" || typeof message.html !== "string") {
            throw new Error("sgMail.send must receive one message per call");
        }
        return { to: message.to, html: message.html };
    });

const fakeFirebase = (): OutreachDatabase => ({
    database: () => ({
        ref: (path: string) => ({
            once: async () => {
                if (path.endsWith("/brand_name")) return { val: () => "BrandName" };
                if (path.endsWith("/email")) return { val: () => "brand@x.com" };
                if (path === "admin/pricing") return { val: () => ({ creator_amplify_video_price: 5000 }) };
                return { val: () => null };
            },
        }),
    }),
});

const amplifyRequest: AmplifyOutreachRequest = {
    product: "amplify",
    brand_id: "brand-1",
    message: "hi",
    campaign_id: "camp-1",
    campaign_name: "Camp",
    follower_count: [1000, 100000],
    platforms: ["tiktok"],
    states: ["USA"],
};

const studioRequest: StudioOutreachRequest = {
    product: "studio",
    brand_id: "brand-1",
    message: "",
    task: { uid: "task-1", name: "Summer Brief", regions: [{ value: "USA" }], price: 10000 },
};

const studioRecipients = (count: number): BlastRecipient[] =>
    Array.from({ length: count }, (_, i) => ({ id: `c${i}`, email: `c${i}@x.com`, name: `Creator ${i}` }));

beforeEach(() => {
    vi.clearAllMocks();
    // Vitest runs with NODE_ENV=test, which the outreach emails reject as an unknown environment.
    vi.stubEnv("NODE_ENV", "dev");
    sendMock.mockResolvedValue(accepted("m") as never);
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("extractResults", () => {
    it("counts only 202 answers as sent, and takes message ids from every send that answered", () => {
        const settled: PromiseSettledResult<SendTuple>[] = [
            { status: "fulfilled", value: accepted("m1") },
            { status: "fulfilled", value: [{ statusCode: 202, headers: {} }, {}] },
            { status: "fulfilled", value: [{ statusCode: 400, headers: { "x-message-id": "m3" } }, {}] },
            { status: "rejected", reason: refusal(403) },
        ];

        expect(extractResults(settled)).toEqual({ messages: "m1,m3", sent: 2, failed: 2 });
    });
});

describe("calculateAmplifySuggestedRate", () => {
    it("truncates the summed per-platform dollar rates before adding the video price", () => {
        expect(calculateAmplifySuggestedRate(5099, 3099, 2000)).toBe(101);
    });

    it("treats missing platform rates as zero", () => {
        expect(calculateAmplifySuggestedRate(undefined, undefined, 1500)).toBe(15);
    });
});

describe("sendOutreachEmails, recipients from the server", () => {
    it("skips an amplify recipient with neither suggested rate", async () => {
        const recipients: BlastRecipient[] = [
            { id: "with-rate", email: "with@x.com", name: "", tiktok_suggested_rate: 5000 },
            { id: "no-rate", email: "no@x.com", name: "" },
        ];

        await sendOutreachEmails(fakeFirebase(), amplifyRequest, recipients);

        expect(sentMessages().map((m) => m.to)).toEqual(["with@x.com"]);
    });

    it("skips a recipient with no email", async () => {
        await sendOutreachEmails(fakeFirebase(), studioRequest, [
            { id: "a", email: "", name: "A" },
            { id: "b", email: "b@x.com", name: "B" },
        ]);

        expect(sentMessages().map((m) => m.to)).toEqual(["b@x.com"]);
    });

    it("greets with the recipient's name and prices from its two rates", async () => {
        const recipients: BlastRecipient[] = [
            {
                id: "c1",
                email: "c1@x.com",
                name: "Jamie Doe",
                tiktok_suggested_rate: 5099,
                instagram_suggested_rate: 3099,
            },
        ];

        await sendOutreachEmails(fakeFirebase(), amplifyRequest, recipients);

        const [message] = sentMessages();
        expect(message.html).toContain("Jamie Doe");
        // 50.99 + 30.99 truncates to 81, plus the 5000-cent video price.
        expect(message.html).toContain("your influencer rate for this campaign is $131.");
    });

    it("greets a studio recipient with its name", async () => {
        await sendOutreachEmails(fakeFirebase(), studioRequest, [{ id: "c1", email: "c1@x.com", name: "Sam Roe" }]);

        expect(sentMessages()[0].html).toContain("Sam Roe");
    });

    it("sends nothing and reports nothing when there are no recipients", async () => {
        const result = await sendOutreachEmails(fakeFirebase(), studioRequest, []);

        expect(result).toEqual({ messages: "", sent: 0, failed: 0 });
        expect(sendMock).not.toHaveBeenCalled();
        expect(h.captureMessage).not.toHaveBeenCalled();
    });
});

describe("sendOutreachEmails, one send per message", () => {
    it("starts one send per message, all before any settles", async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        sendMock.mockImplementation((async () => {
            await gate;
            return accepted("m");
        }) as never);

        const pending = sendOutreachEmails(fakeFirebase(), studioRequest, studioRecipients(3));
        await vi.waitFor(() => expect(sendMock).toHaveBeenCalledTimes(3));
        release();

        await expect(pending).resolves.toMatchObject({ sent: 3, failed: 0 });
        expect(sentMessages().map((m) => m.to)).toEqual(["c0@x.com", "c1@x.com", "c2@x.com"]);
        expect(h.captureMessage).not.toHaveBeenCalled();
    });

    it("counts one refused send as one failure, still returns the result, and reports once without an address", async () => {
        sendMock
            .mockResolvedValueOnce(accepted("m0") as never)
            .mockRejectedValueOnce(refusal(400))
            .mockResolvedValueOnce(accepted("m2") as never)
            .mockResolvedValueOnce(accepted("m3") as never);

        const result = await sendOutreachEmails(fakeFirebase(), studioRequest, studioRecipients(4));

        expect(result).toEqual({ messages: "m0,m2,m3", sent: 3, failed: 1 });
        expect(h.captureMessage).toHaveBeenCalledTimes(1);
        const [message, context] = h.captureMessage.mock.calls[0];
        expect(context).toMatchObject({
            level: "error",
            extra: { sent: 3, failed: 1, refusal_status_codes: [400] },
        });
        expect(JSON.stringify([message, context])).not.toMatch(/@/);
        expect(h.captureException).not.toHaveBeenCalled();
    });

    it("counts every send failed when all are refused, and still returns the result", async () => {
        sendMock.mockRejectedValueOnce(refusal(401)).mockRejectedValueOnce(new TypeError("socket hang up"));
        sendMock.mockResolvedValueOnce([{ statusCode: 500, headers: {} }, {}] as never);

        const result = await sendOutreachEmails(fakeFirebase(), amplifyRequest, [
            { id: "a", email: "a@x.com", name: "", tiktok_suggested_rate: 1 },
            { id: "b", email: "b@x.com", name: "", tiktok_suggested_rate: 1 },
            { id: "c", email: "c@x.com", name: "", instagram_suggested_rate: 1 },
        ]);

        expect(result).toEqual({ messages: "", sent: 0, failed: 3 });
        expect(h.captureMessage).toHaveBeenCalledTimes(1);
        expect(h.captureMessage.mock.calls[0][1]).toMatchObject({
            extra: { sent: 0, failed: 3, refusal_status_codes: [401, null, 500] },
        });
    });
});
