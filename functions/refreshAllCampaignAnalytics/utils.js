require("dotenv").config();
const firebase = require(process.env.PRODEV);
const moment = require("moment");
const axios = require("axios");
const { graphHostFor } = require("./graphHost");

/**
 * Processes analytics for a single campaign.
 * @param {string} params.campaign_id - The campaign ID.
 * @param {object} params.campaign - The campaign data object.
 * @param {string} params.curDate - The current date string.
 */
async function processCampaignAnalytics({ campaign_id, campaign, curDate, instagramCreators = new Map() }) {
  let { brand_id } = campaign;
  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalPosts = 0;
  let posts = 0;
  let totalClicks = 0;
  // Track which creator_ids have already had their clicks counted
  const countedClicksCreators = new Set();
  const tiktok_posts = [];
  const instagram_posts = [];
  const { tasks } = campaign;

  if (campaign.status === "completed") {
    console.warn(
      `[WARN] Campaign ${campaign_id} is completed. Skipping analytics processing.`,
    );
    return;
  }

  if (!tasks || Object.keys(tasks).length === 0) {
    console.warn(`[WARN] No tasks found for campaign ${campaign_id}`);
    return;
  }

  for (const [task_id, task] of Object.entries(tasks)) {
    const taskPosts = task.posts;

    if (!taskPosts || Object.keys(taskPosts).length === 0) {
      console.warn(
        `[WARN] No posts found for task ${task_id} in campaign ${campaign_id}`,
      );
      continue;
    }

    posts += Object.entries(taskPosts).length || 0;
    for (const [postId, post] of Object.entries(taskPosts)) {
      if (post.platform === "tiktok") {
        const videoId =
          post.link && post.link.split("/video/")[1]?.split("?")[0];
        const userSnapshotPromise = firebase
          .database()
          .ref(`users/${post.creator_id}/creator_socials/tiktok/access_token`)
          .once("value");
        const snapshot = await userSnapshotPromise;
        const accessToken = snapshot.val();
        if (accessToken && videoId) {
          const new_entry = {
            video_id: videoId,
            task_id: task_id,
            post_id: postId,
            token: accessToken,
            short_link: post.short_link,
            creator_id: post.creator_id,
            last_performance: post.last_performance,
            performance: post.performance,
          };
          tiktok_posts.push(new_entry);
        }
      }

      if (post.platform === "instagram") {
        if (!instagramCreators.has(post.creator_id)) {
          instagramCreators.set(post.creator_id, firebase.database()
            .ref(`users/${post.creator_id}/creator_socials/instagram`)
            .once("value").then((snapshot) => snapshot.val()));
        }
        const instagramInfo = await instagramCreators.get(post.creator_id);
        const accessToken = instagramInfo?.access_token;
        if (accessToken) {
          const new_entry = {
            media_id: post.media_id,
            task_id: task_id,
            post_id: postId,
            token: accessToken,
            api_path: instagramInfo.api_path,
            short_link: post.short_link,
            creator_id: post.creator_id,
            last_performance: post.last_performance,
            performance: post.performance,
          };
          instagram_posts.push(new_entry);
        } else if (!post.media_id) {
          const performanceValue = post.performance;
          if (performanceValue != null) {
            const new_entry = {
              task_id: task_id,
              post_id: postId,
              creator_id: post.creator_id,
              last_performance: post.last_performance,
              performance: performanceValue,
            };
            instagram_posts.push(new_entry);
          }
        }
      }
    }

    // 2 - iterate through each object in the array and make a call to TikTok to get the likes, comments, shares, views for that post -> add this to a new array of objects with the video ids as keys
    for (const post of tiktok_posts) {
      try {
        // Make call to TikTok API
        const performance_data = await fetchTikTokData(
          post,
          campaign_id,
          task_id,
        );

        if (!performance_data || Object.keys(performance_data).length === 0) {
          console.warn(
            `[WARN] No TikTok data found for post ID: ${post.post_id} in campaign ${campaign_id}`,
          );
          continue;
        }
        console.log("[INFO] TikTok post data: ", performance_data);

        // Make call to Bitly API, but only aggregate clicks once per creator_id
        let totalClicksForLink = 0;
        if (
          post.short_link &&
          post.short_link !== "" &&
          !countedClicksCreators.has(post.creator_id)
        ) {
          totalClicksForLink = await fetchBitlyData(post);
          countedClicksCreators.add(post.creator_id);
          totalClicks += totalClicksForLink || 0;
        } else if (post.short_link && post.short_link !== "") {
          // Fetch clicks for updating performance_data, but don't aggregate to totalClicks
          totalClicksForLink = await fetchBitlyData(post);
        }
        performance_data.clicks =
          totalClicksForLink || performance_data.clicks || 0;

        // Update your database with performance data
        await updateDatabaseWithPerformanceData(
          performance_data,
          post,
          campaign_id,
          brand_id,
        );

        // Update totals (do not aggregate clicks here)
        totalViews += performance_data.views;
        totalLikes += performance_data.likes;
        totalShares += performance_data.shares;
        totalComments += performance_data.comments;
        // totalClicks handled above
        totalPosts += 1;
      } catch (error) {
        if (error.taskRequest) throw error;
        // Handle errors
        console.error(
          `[ERROR] Failed to fetch TikTok data for post ID: ${post.post_id} in campaign ${campaign_id}:`,
          error,
        );
      }
    }

    for (const post of instagram_posts) {
      let totalClicksForLink = 0;
      // Only aggregate clicks once per creator_id
      if (
        post.short_link &&
        post.short_link !== "" &&
        !countedClicksCreators.has(post.creator_id)
      ) {
        totalClicksForLink = await fetchBitlyData(post);
        countedClicksCreators.add(post.creator_id);
        totalClicks += totalClicksForLink || 0;
      } else if (post.short_link && post.short_link !== "") {
        // Fetch clicks for updating performance_data, but don't aggregate to totalClicks
        totalClicksForLink = await fetchBitlyData(post);
      }
      try {
        // Always use fetchInstagramData, regardless of media_id
        const performance_data = await fetchInstagramData(
          post,
          totalClicksForLink,
          campaign_id,
        );

        if (performance_data && Object.keys(performance_data).length > 0) {
          await updateDatabaseWithPerformanceData(
            performance_data,
            post,
            campaign_id,
            brand_id,
          );

          totalViews += performance_data.views || 0;
          totalLikes += performance_data.likes || 0;
          totalShares += performance_data.shares || 0;
          totalComments += performance_data.comments || 0;
          // totalClicks handled above
          totalPosts += 1;
        } else {
          totalPosts += 1;
          continue;
        }
      } catch (error) {
        if (error.taskRequest) throw error;
        console.error(
          `[ERROR] Failed to fetch Instagram data for post ID: ${post.post_id} in campaign ${campaign_id}: `,
          error,
        );
      }
    }
  }

  // 4 - prepare the campaign update object
  let campaignUpdate = {
    totalViews: safeNumber(totalViews),
    totalLikes: safeNumber(totalLikes),
    totalComments: safeNumber(totalComments),
    totalShares: safeNumber(totalShares),
    totalPosts: safeNumber(posts),
    totalClicks: safeNumber(totalClicks),
    updated: curDate,
  };

  // 5 - save the historical point and realtime analytics for the campaign
  await saveHistoricalPoint(campaignUpdate, brand_id, campaign_id);
  await saveRealtimeAnalytics(campaignUpdate, campaign_id, brand_id);
}

/**
 * Ensures the value is a number, returns 0 if NaN.
 * @param {*} val - The value to check.
 * @returns {number}
 */
function safeNumber(val) {
  return isNaN(val) ? 0 : val;
}

/**
 * Checks if the metrics object contains all required performance fields.
 * @param {object} metrics - The metrics object.
 * @returns {boolean}
 */
const isPerformanceValid = (metrics) => {
  return (
    "likes" in metrics &&
    "comments" in metrics &&
    "shares" in metrics &&
    "views" in metrics
  );
};

async function fetchTikTokData(post, campaign_id, task_id) {
  const headers = {
    Authorization: `Bearer ${post.token}`,
    "Content-Type": "application/json",
  };
  const body = {
    filters: {
      video_ids: [post.video_id],
    },
  };

  try {
    const response = await axios.post(
      `https://open.tiktokapis.com/v2/video/query/?fields=id,share_count,like_count,comment_count,view_count`,
      body,
      { headers },
    );

    const { data: responseData } = response;

    if (responseData.data.videos.length === 0) {
      throw new Error("Failed to fetch from TikTok API. No videos found.");
    }

    const analytics = {
      likes: responseData.data.videos[0].like_count,
      comments: responseData.data.videos[0].comment_count,
      shares: responseData.data.videos[0].share_count,
      views: responseData.data.videos[0].view_count,
      date: moment().format(),
    };

    return analytics;
  } catch (error) {
    const message =
      error?.response?.statusText || error.message || "Unknown error";

    console.error(
      "[ERROR] Failed to fetch TikTok post information: ",
      error.response?.status,
      message,
    );

    try {
      const lastPerformance = post.last_performance ? { ...post.last_performance } : null;

      if (lastPerformance) {
        if (!isPerformanceValid(lastPerformance)) {
          return null;
        }

        lastPerformance.date = moment().format();

        return lastPerformance;
      }

      return null;
    } catch (performanceError) {
      console.error(
        "[ERROR] Failed to fetch TikTok supplied performance: ",
        performanceError.message,
      );
    }
  }
}

/**
 * Fetches Bitly click data for a post's short link.
 * @param {object} post - The post object containing short_link.
 * @returns {number} Total clicks for the Bitly link.
 */
async function fetchBitlyData(post) {
  const shortLink = post.short_link.replace("https://", "");
  try {
    console.log(`[INFO] Fetching Bitly data for short link: ${shortLink}`);
    const response = await axios.get(
      `https://api-ssl.bitly.com/v4/bitlinks/${shortLink}/clicks/summary?unit=day&units=-1`,
      {
        headers: {
          Authorization: `Bearer ${process.env.BITLY_ACCESS_TOKEN}`,
        },
      },
    );

    return response.data.total_clicks;
  } catch (error) {
    const message =
      error?.response?.statusText || error.message || "Unknown error";

    console.error(
      "[ERROR] Failed to get data from Bitly API: ",
      error.response?.status,
      message,
    );

    return 0;
  }
}

async function fetchInstagramData(post, totalClicksForLink, campaign_id) {
  try {
    if (!post.media_id) {
      throw new Error("Missing media_id");
    }

    const insightsUrl = `${graphHostFor(post)}/${post.media_id}/insights?access_token=${post.token}&metric=views,comments,likes,shares`;
    const insightsResponse = await axios.get(insightsUrl);
    const { data: insightsData } = insightsResponse;

    if (insightsData.error) {
      throw new Error(insightsData.error.message);
    }

    let performance_data = {};

    if (insightsData.data && insightsData.data.length > 0) {
      const plays = insightsData.data[0].values[0].value;
      const comments = insightsData.data[1].values[0].value;
      const likes = insightsData.data[2].values[0].value;
      const shares = insightsData.data[3].values[0].value;

      performance_data = {
        views: plays,
        comments: comments,
        likes: likes,
        shares: shares,
        clicks: totalClicksForLink,
        updated: moment().format(),
      };
    }

    return performance_data;
  } catch (error) {
    const message =
      error?.response?.statusText || error.message || "Unknown error";

    console.error(
      "[ERROR] Failed to fetch Instagram post information: ",
      error.response?.status,
      message,
    );

    try {
      const lastPerformance = post.last_performance ? { ...post.last_performance } : null;

      if (lastPerformance) {
        if (!isPerformanceValid(lastPerformance)) {
          return null;
        }

        lastPerformance.updated = moment().format();

        return lastPerformance;
      }

      return null;
    } catch (performanceError) {
      console.error(
        "[ERROR] Failed to fetch Instagram supplied performance: ",
        performanceError.message,
      );
    }
    console.error(
      "[ERROR] Failed to fetch Instagram insights: ",
      error.message,
    );
    return {};
  }
}

async function taskRequest(path, method = "GET", body) {
  const base = process.env.SERVER_API_URL?.trim();
  const secret = process.env.TASK_INTERNAL_SECRET;
  if (!base || !secret || secret.length < 32) throw new Error("Task server configuration is missing");
  const url = `${base.replace(/\/+$/, "")}/api/internal/tasks/${path}`;
  if (!URL.canParse(url)) throw new Error("Task server configuration is invalid");
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: { "content-type": "application/json", "x-task-internal-secret": secret },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw Object.assign(new Error("Task server request failed"), { taskRequest: true });
  }
  if (!response.ok) {
    const error = new Error(`Task server request failed (HTTP ${response.status})`);
    error.status = response.status;
    error.taskRequest = true;
    throw error;
  }
  return response;
}

async function updateDatabaseWithPerformanceData(performance_data, post, campaign_id) {
  await taskRequest(
    `amplify-campaigns/${encodeURIComponent(campaign_id)}/tasks/${encodeURIComponent(post.task_id)}/posts/${encodeURIComponent(post.post_id)}/performance`,
    "POST", performance_data,
  );
}

async function saveHistoricalPoint(metrics, brand_id, campaign_id) {
  await taskRequest(`amplify-campaigns/${encodeURIComponent(campaign_id)}/historical-analytics`, "POST", metrics);
}

async function saveRealtimeAnalytics(metrics, campaign_id) {
  await taskRequest(`amplify-campaigns/${encodeURIComponent(campaign_id)}/realtime-analytics`, "PATCH", metrics);
}

module.exports = { processCampaignAnalytics, taskRequest };
