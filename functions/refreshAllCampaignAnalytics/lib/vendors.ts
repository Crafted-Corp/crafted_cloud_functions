import axios from "axios";
import moment from "moment";
import type { AnalyticsPost, PerformanceEntry } from "./types";
import { performanceEntry, record } from "./types";

const vendorFailure = (platform: string, postId: string): void => {
    console.warn(JSON.stringify({ operation: "analytics_vendor_failed", platform, post_id: postId }));
};
export const fetchTikTokData = async (post: AnalyticsPost): Promise<PerformanceEntry | null> => {
    try {
        const response = await axios.post<unknown>(
            "https://open.tiktokapis.com/v2/video/query/?fields=id,share_count,like_count,comment_count,view_count",
            { filters: { video_ids: [post.video_id] } },
            { headers: { Authorization: `Bearer ${post.token}`, "Content-Type": "application/json" } },
        );
        const videos = record(record(response.data)?.data)?.videos;
        const video = Array.isArray(videos) ? record(videos[0]) : null;
        const result = performanceEntry({
            likes: video?.like_count,
            comments: video?.comment_count,
            shares: video?.share_count,
            views: video?.view_count,
            date: moment().format(),
        });
        if (!result) throw new Error("Malformed TikTok performance");
        return result;
    } catch {
        vendorFailure("tiktok", post.post_id);
        const previous = performanceEntry(post.last_performance);
        return previous ? { ...previous, date: moment().format() } : null;
    }
};
export const fetchBitlyData = async (post: AnalyticsPost): Promise<number> => {
    const shortLink = post.short_link?.replace("https://", "");
    try {
        const response = await axios.get<unknown>(
            `https://api-ssl.bitly.com/v4/bitlinks/${shortLink}/clicks/summary?unit=day&units=-1`,
            { headers: { Authorization: `Bearer ${process.env.BITLY_ACCESS_TOKEN}` } },
        );
        const clicks = record(response.data)?.total_clicks;
        return typeof clicks === "number" ? clicks : 0;
    } catch {
        vendorFailure("bitly", post.post_id);
        return 0;
    }
};
export const fetchInstagramData = async (post: AnalyticsPost, clicks: number): Promise<PerformanceEntry | null> => {
    try {
        if (!post.media_id) throw new Error("Missing Instagram media id");
        const host =
            post.api_path === "instagram" ? "https://graph.instagram.com/v24.0" : "https://graph.facebook.com/v24.0";
        const response = await axios.get<unknown>(
            `${host}/${post.media_id}/insights?access_token=${post.token}&metric=views,comments,likes,shares`,
        );
        const body = record(response.data);
        if (!body || body.error) throw new Error("Instagram request failed");
        const data = body.data;
        if (!Array.isArray(data) || data.length === 0) return null;
        const metric = (index: number): unknown => {
            const values = record(data[index])?.values;
            return Array.isArray(values) ? record(values[0])?.value : undefined;
        };
        const result = performanceEntry({
            views: metric(0),
            comments: metric(1),
            likes: metric(2),
            shares: metric(3),
            clicks,
            updated: moment().format(),
        });
        if (!result) throw new Error("Malformed Instagram performance");
        return result;
    } catch {
        vendorFailure("instagram", post.post_id);
        const previous = performanceEntry(post.last_performance);
        return previous ? { ...previous, updated: moment().format() } : null;
    }
};
