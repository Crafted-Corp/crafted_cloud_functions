import type { AmplifyPostRow, Campaign, CampaignTotals, PerformanceEntry } from "./types";
import { record } from "./types";

export class TaskRequestError extends Error {
    constructor(
        readonly category: string,
        readonly status?: number,
    ) {
        super(`Task server request failed: ${category}`);
    }
}
type NullablePostField = "creator_id" | "platform" | "media_id" | "link" | "short_link";
type WirePostRow = Omit<AmplifyPostRow, NullablePostField> & Partial<Pick<AmplifyPostRow, NullablePostField>>;
const nullableText = (value: unknown): value is string | null | undefined =>
    value === undefined || value === null || typeof value === "string";
const postRow = (value: unknown): value is WirePostRow => {
    const row = record(value);
    return (
        row !== null &&
        ["campaign_id", "brand_id", "campaign_status", "task_id", "post_id"].every(
            (key) => typeof row[key] === "string" && row[key] !== "",
        ) &&
        ["creator_id", "platform", "media_id", "link", "short_link"].every((key) => nullableText(row[key])) &&
        (row.last_performance === null || record(row.last_performance) !== null) &&
        (row.performance === undefined || row.performance === null || record(row.performance) !== null)
    );
};
const taskRequest = async (
    path: string,
    method = "GET",
    body?: PerformanceEntry | CampaignTotals,
): Promise<Response> => {
    const base = process.env.SERVER_API_URL?.trim();
    const secret = process.env.TASK_INTERNAL_SECRET;
    if (!base || !secret || secret.length < 32) throw new TaskRequestError("configuration");
    const url = `${base.replace(/\/+$/, "")}/api/internal/tasks/${path}`;
    if (!URL.canParse(url)) throw new TaskRequestError("configuration");
    let response: Response;
    try {
        response = await fetch(url, {
            method,
            headers: { "content-type": "application/json", "x-task-internal-secret": secret },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            redirect: "error",
            signal: AbortSignal.timeout(30_000),
        });
    } catch {
        throw new TaskRequestError("transport");
    }
    if (!response.ok) throw new TaskRequestError("status", response.status);
    return response;
};
export const listCampaigns = async (campaignId?: string): Promise<Map<string, Campaign>> => {
    const campaigns = new Map<string, Campaign>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
        const query = new URLSearchParams({ limit: "250" });
        if (campaignId) query.set("campaign_id", campaignId);
        if (cursor !== null) query.set("cursor", cursor);
        const response = await taskRequest(`amplify-posts?${query}`);
        let value: unknown;
        try {
            value = await response.json();
        } catch {
            throw new TaskRequestError("malformed");
        }
        const page = record(value);
        if (
            !page ||
            !Array.isArray(page.rows) ||
            !page.rows.every(postRow) ||
            !(page.next_cursor === null || (typeof page.next_cursor === "string" && page.next_cursor !== ""))
        )
            throw new TaskRequestError("malformed");
        for (const wire of page.rows) {
            const row: AmplifyPostRow = {
                ...wire,
                creator_id: wire.creator_id ?? null,
                platform: wire.platform ?? null,
                media_id: wire.media_id ?? null,
                link: wire.link ?? null,
                short_link: wire.short_link ?? null,
            };
            if (campaignId && row.campaign_id !== campaignId) throw new TaskRequestError("campaign_scope");
            const campaign: Campaign = campaigns.get(row.campaign_id) ?? {
                brand_id: row.brand_id,
                status: row.campaign_status,
                tasks: Object.create(null),
            };
            const task = campaign.tasks[row.task_id] ?? { posts: Object.create(null) };
            task.posts[row.post_id] = row;
            campaign.tasks[row.task_id] = task;
            campaigns.set(row.campaign_id, campaign);
        }
        cursor = page.next_cursor;
        if (cursor !== null) {
            if (seen.has(cursor)) throw new TaskRequestError("pagination");
            seen.add(cursor);
        }
    } while (cursor !== null);
    return campaigns;
};
export const storePerformance = async (
    campaignId: string,
    post: { task_id: string; post_id: string },
    performance: PerformanceEntry,
): Promise<void> => {
    await taskRequest(
        `amplify-campaigns/${encodeURIComponent(campaignId)}/tasks/${encodeURIComponent(post.task_id)}/posts/${encodeURIComponent(post.post_id)}/performance`,
        "POST",
        performance,
    );
};
export const storeHistoricalPoint = async (campaignId: string, totals: CampaignTotals): Promise<void> => {
    await taskRequest(`amplify-campaigns/${encodeURIComponent(campaignId)}/historical-analytics`, "POST", totals);
};
export const storeRealtimeAnalytics = async (campaignId: string, totals: CampaignTotals): Promise<void> => {
    await taskRequest(`amplify-campaigns/${encodeURIComponent(campaignId)}/realtime-analytics`, "PATCH", totals);
};
