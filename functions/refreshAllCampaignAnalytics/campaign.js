require("dotenv").config();
const moment = require("moment");
const cors = require("cors")({ origin: true });
const { processCampaignAnalytics, taskRequest } = require("./utils");

async function listCampaigns(campaignId) {
  const campaigns = new Map();
  const seen = new Set();
  let cursor = null;
  do {
    const query = new URLSearchParams({ limit: "250" });
    if (campaignId) query.set("campaign_id", campaignId);
    if (cursor !== null) query.set("cursor", cursor);
    const response = await taskRequest(`amplify-posts?${query}`);
    let page;
    try {
      page = await response.json();
    } catch {
      throw new Error("Task response is malformed");
    }
    if (!page || !Array.isArray(page.rows) ||
        !(page.next_cursor === null || (typeof page.next_cursor === "string" && page.next_cursor))) {
      throw new Error("Task response is malformed");
    }
    for (const row of page.rows) {
      if (campaignId && row?.campaign_id !== campaignId) throw new Error("Task response has the wrong campaign");
      if (!row || ["campaign_id", "brand_id", "campaign_status", "task_id", "post_id"].some(
        (key) => typeof row[key] !== "string" || !row[key],
      )) throw new Error("Task response is malformed");
      const campaign = campaigns.get(row.campaign_id) || {
        brand_id: row.brand_id, status: row.campaign_status, tasks: Object.create(null),
      };
      const task = campaign.tasks[row.task_id] || { posts: Object.create(null) };
      task.posts[row.post_id] = row;
      campaign.tasks[row.task_id] = task;
      campaigns.set(row.campaign_id, campaign);
    }
    cursor = page.next_cursor;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new Error("Task response repeated a cursor");
      seen.add(cursor);
    }
  } while (cursor !== null);
  return campaigns;
}

const refreshAllCampaignAnalytics = async (req, res) => {
  cors(req, res, async () => {
    const campaignId = req.query.campaign_id;
    try {
      const campaigns = await listCampaigns(campaignId);
      const instagramCreators = new Map();
      const curDate = moment().format();
      for (const [campaign_id, campaign] of campaigns) {
        try {
          await processCampaignAnalytics({ campaign_id, campaign, curDate, instagramCreators });
          console.log(`[SUCCESS] Processed analytics for campaign ${campaign_id}`);
        } catch {
          console.error(`[ERROR] Failed processing campaign ${campaign_id}`);
          if (campaignId) return res.status(500).json({
            statuscode: 500, message: `Failed to process campaign ${campaignId}.`,
          });
        }
      }
      return res.status(200).json({
        statuscode: 200,
        message: campaignId
          ? `Successfully updated analytics for campaign ${campaignId}`
          : "Successfully updated campaign analytics",
      });
    } catch (error) {
      if (campaignId && error.status === 404) return res.status(404).json({
        statuscode: 404, message: `Campaign ${campaignId} not found.`,
      });
      console.error("[FATAL] Error finding campaigns");
      return res.status(500).json({ statuscode: 500, message: "Failed to find campaigns." });
    }
  });
};

module.exports = { refreshAllCampaignAnalytics };
