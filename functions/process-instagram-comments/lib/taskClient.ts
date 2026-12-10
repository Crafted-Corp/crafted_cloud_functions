import type { Comment } from "./comments";

export interface AmplifyPostRow {
    campaign_id: string;
    brand_id: string;
    campaign_status: string;
    task_id: string;
    post_id: string;
    creator_id: string | null;
    platform: string | null;
    media_id: string | null;
    link: string | null;
    short_link: string | null;
    last_performance: Record<string, unknown> | null;
    performance?: Record<string, unknown> | null;
}
interface PostsPage {
    rows: AmplifyPostRow[];
    next_cursor: string | null;
}
export class TaskRequestError extends Error {
    constructor(
        readonly category: string,
        readonly status?: number,
    ) {
        super(`Task request failed: ${category}`);
    }
}
const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
const postRow = (value: unknown): value is AmplifyPostRow =>
    object(value) &&
    ["campaign_id", "brand_id", "campaign_status", "task_id", "post_id"].every(
        (key) => typeof value[key] === "string" && value[key] !== "",
    ) &&
    ["creator_id", "platform", "media_id", "link", "short_link"].every((key) => nullableText(value[key])) &&
    (value.last_performance === null || object(value.last_performance)) &&
    (value.performance === undefined || value.performance === null || object(value.performance));
const taskRequest = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const base = process.env.SERVER_API_URL?.trim();
    const secret = process.env.TASK_INTERNAL_SECRET;
    if (!base || !secret || secret.length < 32) throw new TaskRequestError("configuration");
    const url = `${base.replace(/\/+$/, "")}/api/internal/tasks/${path}`;
    if (!URL.canParse(url)) throw new TaskRequestError("configuration");
    let response: Response;
    try {
        response = await fetch(url, {
            ...init,
            headers: { "content-type": "application/json", "x-task-internal-secret": secret },
            redirect: "error",
            signal: AbortSignal.timeout(30_000),
        });
    } catch {
        throw new TaskRequestError("transport");
    }
    if (!response.ok) throw new TaskRequestError("status", response.status);
    return response;
};
export const listAmplifyPosts = async (options: { campaignId?: string } = {}): Promise<AmplifyPostRow[]> => {
    const rows: AmplifyPostRow[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
        const query = new URLSearchParams({ limit: "250" });
        if (options.campaignId !== undefined) query.set("campaign_id", options.campaignId);
        if (cursor !== null) query.set("cursor", cursor);
        const response = await taskRequest(`amplify-posts?${query}`);
        let value: unknown;
        try {
            value = await response.json();
        } catch {
            throw new TaskRequestError("malformed");
        }
        if (
            !object(value) ||
            !Array.isArray(value.rows) ||
            !value.rows.every(postRow) ||
            !(value.next_cursor === null || (typeof value.next_cursor === "string" && value.next_cursor !== ""))
        )
            throw new TaskRequestError("malformed");
        const page: PostsPage = { rows: value.rows, next_cursor: value.next_cursor };
        if (options.campaignId !== undefined && page.rows.some((row) => row.campaign_id !== options.campaignId))
            throw new TaskRequestError("campaign_scope");
        rows.push(...page.rows);
        cursor = page.next_cursor;
        if (cursor !== null) {
            if (seen.has(cursor)) throw new TaskRequestError("pagination");
            seen.add(cursor);
        }
    } while (cursor !== null);
    return rows;
};
export const storeInstagramComments = async (
    post: { campaign_id: string; post_id: string },
    comments: Comment[],
): Promise<void> => {
    await taskRequest(
        `amplify-campaigns/${encodeURIComponent(post.campaign_id)}/instagram-comments/${encodeURIComponent(post.post_id)}`,
        { method: "PUT", body: JSON.stringify(comments) },
    );
};
