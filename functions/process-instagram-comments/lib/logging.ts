import { randomUUID } from "node:crypto";
import type { Counts } from "./comments";

export type FailurePhase =
    | "input"
    | "task_list"
    | "social_lookup"
    | "meta_fetch"
    | "comments_store"
    | "social_error_store";
export type FailureCategory =
    | "transport"
    | "malformed"
    | "provider"
    | "pagination"
    | "campaign_shape"
    | "task_shape"
    | "post_shape"
    | "configuration"
    | "status"
    | "campaign_scope"
    | "storage";
export type SkipReason =
    | "not_instagram"
    | "missing_media_id"
    | "missing_creator_id"
    | "missing_social"
    | "missing_token"
    | "unsupported_login_route"
    | "missing_account_id";
export type ProviderReason =
    | "app_not_authorized"
    | "account_checkpoint"
    | "password_changed"
    | "token_expired"
    | "account_unconfirmed"
    | "invalid_token"
    | "permission_denied"
    | "unsupported_get_request"
    | "nonexisting_field"
    | "invalid_parameter"
    | "rate_limited"
    | "provider_rejected";
export interface FailureDiagnostic {
    phase: FailurePhase;
    category: FailureCategory;
    status?: number;
    code?: number;
    subcode?: number;
    meta_trace_id?: string;
    provider_reason?: ProviderReason;
    login_route?: "facebook" | "instagram";
    page_number?: number;
}
export interface PostContext {
    campaign_id?: string;
    task_id?: string;
    post_id?: string;
    creator_id?: string;
    media_id?: string;
}
type Severity = "INFO" | "WARNING" | "ERROR";
type Operation =
    | "comments_run_started"
    | "comments_run_completed"
    | "comments_run_failed"
    | "comments_request_rejected"
    | "comments_post_failed"
    | "comments_social_error_store_failed";

const technicalId = (value: string | undefined): string | undefined =>
    value !== undefined && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
const integer = (value: number | undefined): number | undefined =>
    value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
export const metaTraceId = (value: unknown): string | undefined =>
    typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
const safeFailure = (failure: FailureDiagnostic): FailureDiagnostic => ({
    phase: failure.phase,
    category: failure.category,
    status: integer(failure.status),
    code: integer(failure.code),
    subcode: integer(failure.subcode),
    meta_trace_id: metaTraceId(failure.meta_trace_id),
    provider_reason: failure.provider_reason,
    login_route: failure.login_route,
    page_number: integer(failure.page_number),
});
const safePost = (post: PostContext): PostContext => ({
    campaign_id: technicalId(post.campaign_id),
    task_id: technicalId(post.task_id),
    post_id: technicalId(post.post_id),
    creator_id: technicalId(post.creator_id),
    media_id: post.media_id !== undefined && /^[0-9]{1,32}$/.test(post.media_id) ? post.media_id : undefined,
});

export class CommentsLogger {
    readonly runId = randomUUID();
    private readonly startedAt = Date.now();
    private readonly skips: Partial<Record<SkipReason, number>> = {};
    private readonly failures: Partial<Record<FailurePhase, number>> = {};
    private readonly failureReasons: Record<string, number> = {};
    private readonly providerCodes: Record<string, number> = {};
    private markerFailures = 0;

    private write(severity: Severity, operation: Operation, fields: object = {}): void {
        console.log(
            JSON.stringify({
                severity,
                operation,
                message: operation.replaceAll("_", " "),
                run_id: this.runId,
                ...fields,
            }),
        );
    }

    start(scope: "all" | "campaign"): void {
        this.write("INFO", "comments_run_started", { scope });
    }

    reject(reason: "method" | "campaign_id", status: 400 | 405): void {
        this.write("WARNING", "comments_request_rejected", { reason, status });
    }

    skip(reason: SkipReason): void {
        this.skips[reason] = (this.skips[reason] ?? 0) + 1;
    }

    postFailed(post: PostContext, failure: FailureDiagnostic): void {
        this.failures[failure.phase] = (this.failures[failure.phase] ?? 0) + 1;
        const reason = `${failure.phase}/${failure.category}`;
        this.failureReasons[reason] = (this.failureReasons[reason] ?? 0) + 1;
        const code = integer(failure.code);
        if (failure.phase === "meta_fetch" && code !== undefined)
            this.providerCodes[String(code)] = (this.providerCodes[String(code)] ?? 0) + 1;
        this.write("WARNING", "comments_post_failed", { ...safePost(post), ...safeFailure(failure) });
    }

    markerFailed(post: PostContext): void {
        this.markerFailures++;
        this.write("WARNING", "comments_social_error_store_failed", {
            ...safePost(post),
            phase: "social_error_store",
            category: "storage",
        });
    }

    finish(counts: Counts, fatal?: FailureDiagnostic, status = 200): void {
        this.write(
            fatal ? (status >= 500 ? "ERROR" : "WARNING") : counts.failed > 0 ? "WARNING" : "INFO",
            fatal ? "comments_run_failed" : "comments_run_completed",
            {
                outcome: fatal ? "failed" : counts.failed > 0 ? "partial" : "completed",
                status,
                duration_ms: Math.max(0, Date.now() - this.startedAt),
                ...counts,
                skipped_by_reason: this.skips,
                failed_by_phase: this.failures,
                failed_by_reason: this.failureReasons,
                provider_errors_by_code: this.providerCodes,
                social_error_store_failures: this.markerFailures,
                ...(fatal ? { failure: safeFailure(fatal) } : {}),
            },
        );
    }
}
