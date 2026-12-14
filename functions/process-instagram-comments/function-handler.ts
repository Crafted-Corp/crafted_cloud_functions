import "dotenv/config";
import type { HttpFunction } from "@google-cloud/functions-framework";
import cors from "cors";
import { type Counts, failureDiagnostic, syncAll, validKey } from "./lib/comments";
import firebase from "./lib/firebase";
import { CommentsLogger } from "./lib/logging";
import Sentry from "./lib/sentry";
import { TaskRequestError } from "./lib/taskClient";

const corsHandler = cors({ origin: true });
export const processInstagramComments: HttpFunction = (req, res) => {
    const logger = new CommentsLogger();
    if (req.method !== "POST") {
        logger.reject("method", 405);
        res.setHeader("Allow", "POST");
        res.status(405).json({ error: "Method not allowed" });
        return;
    }
    corsHandler(req, res, async () => {
        const id = req.query.campaign_id;
        if (id !== undefined && !validKey(id)) {
            logger.reject("campaign_id", 400);
            res.status(400).json({ error: "campaign_id must be a valid single identifier" });
            return;
        }
        logger.start(id === undefined ? "all" : "campaign");
        let counts: Counts;
        try {
            counts = await syncAll(firebase, { campaignId: id }, logger);
        } catch (error) {
            const diagnostic = failureDiagnostic(error, "task_list");
            const empty: Counts = { campaigns: 0, postsProcessed: 0, commentsCollected: 0, skipped: 0, failed: 0 };
            if (error instanceof TaskRequestError && error.status === 404) {
                logger.finish(empty, diagnostic, 404);
                res.status(404).json({ error: "Campaign not found" });
                return;
            }
            logger.finish(empty, diagnostic, 500);
            try {
                Sentry.captureException(
                    new Error(`Comment synchronization failed: ${diagnostic.phase}/${diagnostic.category}`),
                    { tags: { run_id: logger.runId } },
                );
                await Sentry.flush(2000);
            } catch {
                // The terminal Cloud Logging event already records the failure if Sentry is unavailable.
            }
            res.status(500).json({ error: "Comment synchronization failed" });
            return;
        }
        logger.finish(counts);
        res.status(200).json(counts);
    });
};
