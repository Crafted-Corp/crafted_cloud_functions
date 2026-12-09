export type RecordValue = Record<string, unknown>;
export interface PerformanceEntry extends RecordValue {
    likes: number;
    comments: number;
    shares: number;
    views: number;
}
export interface AmplifyPost {
    creator_id: string | null;
    platform: string | null;
    media_id: string | null;
    link: string | null;
    short_link: string | null;
    last_performance: RecordValue | null;
    performance?: RecordValue | null;
}
export interface AmplifyPostRow extends AmplifyPost {
    campaign_id: string;
    brand_id: string;
    campaign_status: string;
    task_id: string;
    post_id: string;
}
export interface Campaign {
    brand_id: string;
    status: string;
    tasks: Record<string, { posts: Record<string, AmplifyPost> }>;
}
export interface CampaignTotals {
    totalViews: number;
    totalLikes: number;
    totalComments: number;
    totalShares: number;
    totalPosts: number;
    totalClicks: number;
    updated: string;
}
export interface InstagramSocial {
    access_token: string;
    api_path?: string;
}
export interface AnalyticsPost {
    task_id: string;
    post_id: string;
    creator_id: string | null;
    token?: string;
    video_id?: string;
    media_id?: string | null;
    api_path?: string;
    short_link?: string | null;
    last_performance: RecordValue | null;
    performance?: RecordValue | null;
}
export const record = (value: unknown): RecordValue | null =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;
export const performanceEntry = (value: unknown): PerformanceEntry | null => {
    const fields = record(value);
    if (!fields || ["likes", "comments", "shares", "views"].some((key) => typeof fields[key] !== "number")) return null;
    return fields as PerformanceEntry;
};
