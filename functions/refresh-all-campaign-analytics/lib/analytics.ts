import firebase from "./firebase";
import { storeHistoricalPoint, storePerformance, storeRealtimeAnalytics, TaskRequestError } from "./taskClient";
import type { AnalyticsPost, Campaign, CampaignTotals, InstagramSocial } from "./types";
import { record } from "./types";
import { fetchBitlyData, fetchInstagramData, fetchTikTokData } from "./vendors";

export type InstagramCreators = Map<string | null, Promise<InstagramSocial | null>>;
const safeNumber = (value: number): number => (Number.isNaN(value) ? 0 : value);
const readInstagramSocial = async (creatorId: string | null): Promise<InstagramSocial | null> => {
    const value: unknown = (
        await firebase.database().ref(`users/${creatorId}/creator_socials/instagram`).once("value")
    ).val();
    const social = record(value);
    if (!social || typeof social.access_token !== "string" || !social.access_token) return null;
    return {
        access_token: social.access_token,
        api_path: typeof social.api_path === "string" ? social.api_path : undefined,
    };
};
export const processCampaignAnalytics = async (params: {
    campaign_id: string;
    campaign: Campaign;
    curDate: string;
    instagramCreators?: InstagramCreators;
}): Promise<void> => {
    const { campaign_id, campaign, curDate } = params;
    const instagramCreators: InstagramCreators = params.instagramCreators ?? new Map();
    if (campaign.status === "completed" || Object.keys(campaign.tasks).length === 0) return;
    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalShares = 0;
    let posts = 0;
    let totalClicks = 0;
    const countedClicksCreators = new Set<string | null>();
    // Migration parity requires retaining these queues across task iterations.
    const tiktokPosts: AnalyticsPost[] = [];
    const instagramPosts: AnalyticsPost[] = [];
    for (const [taskId, task] of Object.entries(campaign.tasks)) {
        if (Object.keys(task.posts).length === 0) continue;
        posts += Object.keys(task.posts).length;
        for (const [postId, post] of Object.entries(task.posts)) {
            if (post.platform === "tiktok") {
                const videoId = post.link?.split("/video/")[1]?.split("?")[0];
                const token: unknown = (
                    await firebase
                        .database()
                        .ref(`users/${post.creator_id}/creator_socials/tiktok/access_token`)
                        .once("value")
                ).val();
                if (typeof token === "string" && token && videoId)
                    tiktokPosts.push({
                        video_id: videoId,
                        task_id: taskId,
                        post_id: postId,
                        token,
                        short_link: post.short_link,
                        creator_id: post.creator_id,
                        last_performance: post.last_performance,
                        performance: post.performance,
                    });
            }
            if (post.platform === "instagram") {
                if (!instagramCreators.has(post.creator_id))
                    instagramCreators.set(post.creator_id, readInstagramSocial(post.creator_id));
                const social = await instagramCreators.get(post.creator_id);
                if (social)
                    instagramPosts.push({
                        media_id: post.media_id,
                        task_id: taskId,
                        post_id: postId,
                        token: social.access_token,
                        api_path: social.api_path,
                        short_link: post.short_link,
                        creator_id: post.creator_id,
                        last_performance: post.last_performance,
                        performance: post.performance,
                    });
                else if (!post.media_id && post.performance != null)
                    instagramPosts.push({
                        task_id: taskId,
                        post_id: postId,
                        creator_id: post.creator_id,
                        last_performance: post.last_performance,
                        performance: post.performance,
                    });
            }
        }
        for (const post of tiktokPosts) {
            try {
                const performance = await fetchTikTokData(post);
                if (!performance) continue;
                let clicks = 0;
                if (post.short_link) {
                    clicks = await fetchBitlyData(post);
                    if (!countedClicksCreators.has(post.creator_id)) {
                        countedClicksCreators.add(post.creator_id);
                        totalClicks += clicks || 0;
                    }
                }
                performance.clicks = clicks || performance.clicks || 0;
                await storePerformance(campaign_id, post, performance);
                totalViews += performance.views;
                totalLikes += performance.likes;
                totalShares += performance.shares;
                totalComments += performance.comments;
            } catch (error) {
                if (error instanceof TaskRequestError) throw error;
                console.warn(
                    JSON.stringify({ operation: "analytics_post_failed", campaign_id, post_id: post.post_id }),
                );
            }
        }
        for (const post of instagramPosts) {
            let clicks = 0;
            if (post.short_link) {
                clicks = await fetchBitlyData(post);
                if (!countedClicksCreators.has(post.creator_id)) {
                    countedClicksCreators.add(post.creator_id);
                    totalClicks += clicks || 0;
                }
            }
            try {
                const performance = await fetchInstagramData(post, clicks);
                if (!performance) continue;
                await storePerformance(campaign_id, post, performance);
                totalViews += performance.views || 0;
                totalLikes += performance.likes || 0;
                totalShares += performance.shares || 0;
                totalComments += performance.comments || 0;
            } catch (error) {
                if (error instanceof TaskRequestError) throw error;
                console.warn(
                    JSON.stringify({ operation: "analytics_post_failed", campaign_id, post_id: post.post_id }),
                );
            }
        }
    }
    const totals: CampaignTotals = {
        totalViews: safeNumber(totalViews),
        totalLikes: safeNumber(totalLikes),
        totalComments: safeNumber(totalComments),
        totalShares: safeNumber(totalShares),
        totalPosts: safeNumber(posts),
        totalClicks: safeNumber(totalClicks),
        updated: curDate,
    };
    await storeHistoricalPoint(campaign_id, totals);
    await storeRealtimeAnalytics(campaign_id, totals);
};
