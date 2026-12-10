import { z } from "zod";
import type { BlastResults } from "./email";
import type { OutreachRequest } from "./schemas";

const RECIPIENTS_PATH = "/api/internal/outreach/recipients";
const MIN_SECRET_LENGTH = 32;
const REQUEST_TIMEOUT_MS = 30_000;

const blastRecipientSchema = z.object({
    id: z.string().min(1),
    email: z.string(),
    name: z.string(),
    tiktok_suggested_rate: z.number().optional(),
    instagram_suggested_rate: z.number().optional(),
});

const recipientsPageSchema = z.object({
    recipients: z.array(blastRecipientSchema),
    next_cursor: z.string().min(1).nullable(),
});

export type BlastRecipient = z.infer<typeof blastRecipientSchema>;

type RecipientCriteria =
    | { product: "studio"; regions: string[] }
    | {
          product: "amplify";
          states: string[];
          platforms: ("tiktok" | "instagram")[];
          follower_count: [number, number];
      };

export type RecipientRequestFailure = "configuration" | "transport" | "status" | "malformed" | "repeated_cursor";

export class RecipientRequestError extends Error {
    constructor(
        readonly failure: RecipientRequestFailure,
        readonly status?: number,
    ) {
        super(`Blast recipients request failed: ${failure}${status === undefined ? "" : ` (HTTP ${status})`}`);
        this.name = "RecipientRequestError";
    }
}

interface ServerConfig {
    url: string;
    secret: string;
}

const readServerConfig = (): ServerConfig => {
    const base = process.env.SERVER_API_URL?.trim();
    const secret = process.env.TASK_INTERNAL_SECRET;
    if (!base || !secret || secret.length < MIN_SECRET_LENGTH) throw new RecipientRequestError("configuration");
    const url = `${base.replace(/\/+$/, "")}${RECIPIENTS_PATH}`;
    if (!URL.canParse(url)) throw new RecipientRequestError("configuration");
    return { url, secret };
};

const toCriteria = (request: OutreachRequest): RecipientCriteria => {
    if (request.product === "studio") {
        return { product: "studio", regions: request.task.regions.map((region) => region.value) };
    }
    const [lowest, highest] = request.follower_count;
    return {
        product: "amplify",
        states: request.states,
        platforms: request.platforms,
        follower_count: [lowest, highest],
    };
};

const fetchPage = async (
    config: ServerConfig,
    criteria: RecipientCriteria,
    cursor: string | null,
): Promise<z.infer<typeof recipientsPageSchema>> => {
    let response: Response;
    try {
        response = await fetch(config.url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-task-internal-secret": config.secret },
            body: JSON.stringify(cursor === null ? criteria : { ...criteria, cursor }),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
    } catch {
        throw new RecipientRequestError("transport");
    }
    if (response.status !== 200) throw new RecipientRequestError("status", response.status);

    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        throw new RecipientRequestError("malformed", response.status);
    }
    const parsed = recipientsPageSchema.safeParse(payload);
    if (!parsed.success) throw new RecipientRequestError("malformed", response.status);
    return parsed.data;
};

const emailKey = (email: string): string => email.trim().toLowerCase();

export const listBlastRecipients = async (request: OutreachRequest): Promise<BlastRecipient[]> => {
    const config = readServerConfig();
    const criteria = toCriteria(request);
    const recipients: BlastRecipient[] = [];
    const keptEmails = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    let duplicates = 0;

    do {
        const page = await fetchPage(config, criteria, cursor);
        pages += 1;
        for (const recipient of page.recipients) {
            const key = emailKey(recipient.email);
            if (keptEmails.has(key)) {
                duplicates += 1;
                continue;
            }
            keptEmails.add(key);
            recipients.push(recipient);
        }
        cursor = page.next_cursor;
        if (cursor !== null) {
            if (seenCursors.has(cursor)) throw new RecipientRequestError("repeated_cursor");
            seenCursors.add(cursor);
        }
    } while (cursor !== null);

    console.log(
        `creator-outreach: received ${recipients.length} recipients over ${pages} pages (${duplicates} duplicate addresses dropped)`,
    );
    return recipients;
};

export const storeBlastResult = async (request: OutreachRequest, result: BlastResults): Promise<void> => {
    const config = readServerConfig();
    const target =
        request.product === "studio"
            ? `studio-tasks/${encodeURIComponent(request.task.uid)}`
            : `amplify-campaigns/${encodeURIComponent(request.campaign_id)}`;
    const url = config.url.replace(RECIPIENTS_PATH, `/api/internal/tasks/${target}/invites`);
    let response: Response;
    try {
        response = await fetch(url, {
            method: "PUT",
            headers: { "content-type": "application/json", "x-task-internal-secret": config.secret },
            body: JSON.stringify(result),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
    } catch {
        throw new RecipientRequestError("transport");
    }
    if (!response.ok) throw new RecipientRequestError("status", response.status);
};
