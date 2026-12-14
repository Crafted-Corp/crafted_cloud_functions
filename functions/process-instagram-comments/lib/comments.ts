import type * as admin from "firebase-admin";
import { graphHostFor } from "./graph-host";
import {
    CommentsLogger,
    type FailureCategory,
    type FailureDiagnostic,
    type FailurePhase,
    metaTraceId,
    type PostContext,
    type ProviderReason,
    type SkipReason,
} from "./logging";
import { lastErrorFor, metaMessageKey } from "./social-errors";
import { listAmplifyPosts, storeInstagramComments, TaskRequestError } from "./taskClient";

export type RecordValue = Record<string, unknown>;
export interface Comment extends RecordValue {
    id: string;
    text?: string;
    timestamp?: string;
    username?: string;
}
export interface Counts {
    campaigns: number;
    postsProcessed: number;
    commentsCollected: number;
    skipped: number;
    failed: number;
}
export const record = (value: unknown): RecordValue | null =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;
export const validKey = (value: unknown): value is string =>
    typeof value === "string" &&
    value.trim() !== "" &&
    !/[.#$[\]/]/.test(value) &&
    [...value].every((char) => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127);
const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value !== "null";
export class CommentFetchError extends Error {
    constructor(
        readonly category: "transport" | "malformed" | "provider" | "pagination" | "campaign_shape",
        readonly status?: number,
        readonly code?: number,
        readonly subcode?: number,
        readonly diagnostics: {
            meta_trace_id?: string;
            provider_reason?: ProviderReason;
            login_route?: "facebook" | "instagram";
            page_number?: number;
        } = {},
    ) {
        super(`Comment synchronization failed: ${category}`);
    }
}
const providerReason = (error: RecordValue | null): ProviderReason => {
    if (error?.code === 190) {
        switch (error.error_subcode) {
            case 458:
                return "app_not_authorized";
            case 459:
                return "account_checkpoint";
            case 460:
                return "password_changed";
            case 463:
                return "token_expired";
            case 464:
                return "account_unconfirmed";
            default:
                return "invalid_token";
        }
    }
    if (error?.code === 10 || error?.code === 200) return "permission_denied";
    if (error?.code === 4 || error?.code === 17 || error?.code === 32 || error?.code === 613) return "rate_limited";
    if (error?.code === 100) {
        const message = typeof error.message === "string" ? error.message.replace(/^\(#100\)\s*/, "") : "";
        if (/^unsupported get request(?:[.\s]|$)/i.test(message)) return "unsupported_get_request";
        if (/^tried accessing nonexisting field(?:[.\s]|$)/i.test(message)) return "nonexisting_field";
        if (/^invalid parameter(?:[.:\s]|$)/i.test(message)) return "invalid_parameter";
    }
    return "provider_rejected";
};
export const failureDiagnostic = (error: unknown, phase: FailurePhase): FailureDiagnostic => {
    if (error instanceof CommentFetchError)
        return {
            phase,
            category: error.category,
            status: error.status,
            code: error.code,
            subcode: error.subcode,
            ...error.diagnostics,
        };
    if (error instanceof TaskRequestError) {
        const categories: readonly FailureCategory[] = [
            "configuration",
            "transport",
            "status",
            "malformed",
            "campaign_scope",
            "pagination",
        ];
        return {
            phase,
            category: categories.includes(error.category as FailureCategory)
                ? (error.category as FailureCategory)
                : "storage",
            status: error.status,
        };
    }
    return { phase, category: "storage" };
};
export const collectComments = async (
    mediaId: string,
    token: string,
    apiPath?: string,
    request: typeof fetch = fetch,
): Promise<Comment[]> => {
    const comments = new Map<string, Comment>();
    const seen = new Set<string>();
    let after: string | undefined;
    let page = 0;
    const loginRoute = apiPath === "instagram" ? "instagram" : "facebook";
    for (;;) {
        page++;
        const diagnostics: CommentFetchError["diagnostics"] = { login_route: loginRoute, page_number: page };
        const url = new URL(`${graphHostFor({ api_path: apiPath })}/${mediaId}/comments`);
        url.searchParams.set("fields", "id,text,username,timestamp");
        url.searchParams.set("limit", "100");
        if (after) url.searchParams.set("after", after);
        let response: Response;
        try {
            response = await request(url, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(20000),
            });
        } catch {
            throw new CommentFetchError("transport", undefined, undefined, undefined, diagnostics);
        }
        let payload: unknown;
        try {
            payload = await response.json();
        } catch {
            throw new CommentFetchError("malformed", response.status, undefined, undefined, diagnostics);
        }
        const body = record(payload);
        const error = record(body?.error);
        if (!response.ok || error)
            throw new CommentFetchError(
                "provider",
                response.status,
                typeof error?.code === "number" ? error.code : undefined,
                typeof error?.error_subcode === "number" ? error.error_subcode : undefined,
                {
                    ...diagnostics,
                    meta_trace_id: metaTraceId(error?.fbtrace_id),
                    provider_reason: providerReason(error),
                },
            );
        if (!body || !Array.isArray(body.data))
            throw new CommentFetchError("malformed", response.status, undefined, undefined, diagnostics);
        for (const raw of body.data) {
            const item = record(raw);
            if (
                !item ||
                !text(item.id) ||
                (item.text !== undefined && typeof item.text !== "string") ||
                (item.timestamp !== undefined && typeof item.timestamp !== "string") ||
                (item.username !== undefined && typeof item.username !== "string")
            )
                throw new CommentFetchError("malformed", response.status, undefined, undefined, diagnostics);
            comments.set(item.id, item as Comment);
        }
        const paging = body.paging === undefined ? null : record(body.paging);
        if (body.paging !== undefined && !paging)
            throw new CommentFetchError("pagination", response.status, undefined, undefined, diagnostics);
        if (!paging || paging.next === undefined) break;
        const cursor = record(paging.cursors)?.after;
        if (typeof paging.next !== "string" || !text(cursor) || seen.has(cursor) || body.data.length === 0)
            throw new CommentFetchError("pagination", response.status, undefined, undefined, diagnostics);
        seen.add(cursor);
        after = cursor;
    }
    return [...comments.values()];
};
type SocialConnection = { skip: SkipReason } | { token: string; apiPath: "facebook" | "instagram" | undefined };
const socialConnection = (social: RecordValue | null): SocialConnection => {
    if (!social) return { skip: "missing_social" };
    if (!text(social.access_token)) return { skip: "missing_token" };
    const apiPath = social.api_path;
    if (apiPath !== undefined && apiPath !== "facebook" && apiPath !== "instagram")
        return { skip: "unsupported_login_route" };
    const accountId = apiPath === "instagram" ? social.instagram_user_id : social.instagram_business_account_id;
    if (!text(accountId)) return { skip: "missing_account_id" };
    return { token: social.access_token, apiPath };
};
export const syncCampaign = async (
    app: admin.app.App,
    campaignId: string,
    campaign: RecordValue,
    request: typeof fetch = fetch,
    logger: CommentsLogger = new CommentsLogger(),
): Promise<Counts> => {
    const counts: Counts = { campaigns: 1, postsProcessed: 0, commentsCollected: 0, skipped: 0, failed: 0 };
    const tasks = campaign.tasks === undefined ? {} : record(campaign.tasks);
    if (!tasks) throw new CommentFetchError("campaign_shape");
    for (const [taskId, rawTask] of Object.entries(tasks)) {
        const task = record(rawTask);
        const posts = task?.posts === undefined ? {} : record(task.posts);
        if (!task || !posts) {
            logger.postFailed({ campaign_id: campaignId, task_id: taskId }, { phase: "input", category: "task_shape" });
            counts.failed++;
            continue;
        }
        for (const [postId, rawPost] of Object.entries(posts)) {
            const post = record(rawPost);
            const context: PostContext = {
                campaign_id: campaignId,
                task_id: taskId,
                post_id: postId,
                creator_id: typeof post?.creator_id === "string" ? post.creator_id : undefined,
                media_id: typeof post?.media_id === "string" ? post.media_id : undefined,
            };
            if (!post || !validKey(postId)) {
                logger.postFailed(context, { phase: "input", category: "post_shape" });
                counts.failed++;
                continue;
            }
            const legacyInstagram =
                (post.platform === undefined || post.platform === null) &&
                text(post.media_id) &&
                typeof post.link === "string" &&
                /^https:\/\/(www\.)?instagram\.com\//i.test(post.link);
            if (post.platform !== "instagram" && !legacyInstagram) {
                logger.skip("not_instagram");
                counts.skipped++;
                continue;
            }
            if (!validKey(post.media_id)) {
                logger.skip("missing_media_id");
                counts.skipped++;
                continue;
            }
            if (!validKey(post.creator_id)) {
                logger.skip("missing_creator_id");
                counts.skipped++;
                continue;
            }
            let phase: FailurePhase = "social_lookup";
            let loginRoute: "facebook" | "instagram" | undefined;
            try {
                const socialRef = app.database().ref(`users/${post.creator_id}/creator_socials/instagram`);
                const social = record((await socialRef.once("value")).val());
                const connection = socialConnection(social);
                if ("skip" in connection) {
                    logger.skip(connection.skip);
                    counts.skipped++;
                    continue;
                }
                loginRoute = connection.apiPath === "instagram" ? "instagram" : "facebook";
                try {
                    phase = "meta_fetch";
                    const comments = await collectComments(
                        post.media_id,
                        connection.token,
                        connection.apiPath,
                        request,
                    );
                    phase = "comments_store";
                    await storeInstagramComments({ campaign_id: campaignId, post_id: postId }, comments);
                    counts.postsProcessed++;
                    counts.commentsCollected += comments.length;
                } catch (error) {
                    if (error instanceof CommentFetchError) {
                        const messageKey = metaMessageKey({ code: error.code, error_subcode: error.subcode });
                        if (messageKey && error.code !== undefined) {
                            try {
                                await socialRef
                                    .child("last_error")
                                    .set(lastErrorFor(error.code, error.subcode, messageKey));
                            } catch {
                                logger.markerFailed(context);
                            }
                        }
                    }
                    throw error;
                }
            } catch (error) {
                counts.failed++;
                logger.postFailed(context, { login_route: loginRoute, ...failureDiagnostic(error, phase) });
            }
        }
    }
    return counts;
};
export const syncAll = async (
    app: admin.app.App,
    options: { campaignId?: string } = {},
    logger: CommentsLogger = new CommentsLogger(),
): Promise<Counts> => {
    const rows = await listAmplifyPosts(options);
    const campaigns = new Map<string, Record<string, { posts: RecordValue }>>();
    for (const row of rows) {
        const tasks: Record<string, { posts: RecordValue }> = campaigns.get(row.campaign_id) ?? Object.create(null);
        const task: { posts: RecordValue } = tasks[row.task_id] ?? { posts: Object.create(null) };
        task.posts[row.post_id] = row;
        tasks[row.task_id] = task;
        campaigns.set(row.campaign_id, tasks);
    }
    const counts: Counts = { campaigns: 0, postsProcessed: 0, commentsCollected: 0, skipped: 0, failed: 0 };
    for (const [id, tasks] of campaigns) {
        const outcome = await syncCampaign(app, id, { tasks }, fetch, logger);
        for (const key of Object.keys(counts) as (keyof Counts)[]) counts[key] += outcome[key];
    }
    if (options.campaignId !== undefined && rows.length === 0) {
        counts.campaigns = 1;
    }
    return counts;
};
