import "dotenv/config";
import type { HttpFunction } from "@google-cloud/functions-framework";
import cors from "cors";
import moment from "moment";
import { type InstagramCreators, processCampaignAnalytics } from "./lib/analytics";
import Sentry from "./lib/sentry";
import { listCampaigns, TaskRequestError } from "./lib/taskClient";

const corsHandler = cors({ origin: true });
export const refreshAllCampaignAnalytics: HttpFunction = (req, res) => {
    corsHandler(req, res, async () => {
        const rawId = req.query.campaign_id;
        if (rawId !== undefined && typeof rawId !== "string") {
            res.status(500).json({ statuscode: 500, message: "Failed to find campaigns." });
            return;
        }
        const campaignId = rawId || undefined;
        try {
            const campaigns = await listCampaigns(campaignId);
            const instagramCreators: InstagramCreators = new Map();
            const curDate = moment().format();
            for (const [campaign_id, campaign] of campaigns) {
                try {
                    await processCampaignAnalytics({ campaign_id, campaign, curDate, instagramCreators });
                    console.log(JSON.stringify({ operation: "analytics_campaign_completed", campaign_id }));
                } catch {
                    Sentry.captureException(new Error("Campaign analytics processing failed"));
                    console.error(JSON.stringify({ operation: "analytics_campaign_failed", campaign_id }));
                    if (campaignId) {
                        res.status(500).json({ statuscode: 500, message: `Failed to process campaign ${campaignId}.` });
                        return;
                    }
                }
            }
            res.status(200).json({
                statuscode: 200,
                message: campaignId
                    ? `Successfully updated analytics for campaign ${campaignId}`
                    : "Successfully updated campaign analytics",
            });
        } catch (error) {
            if (campaignId && error instanceof TaskRequestError && error.status === 404) {
                res.status(404).json({ statuscode: 404, message: `Campaign ${campaignId} not found.` });
                return;
            }
            Sentry.captureException(new Error("Campaign analytics listing failed"));
            console.error(JSON.stringify({ operation: "analytics_campaign_list_failed" }));
            res.status(500).json({ statuscode: 500, message: "Failed to find campaigns." });
        }
    });
};
