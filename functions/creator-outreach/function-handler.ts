import "dotenv/config";
import type { HttpFunction } from "@google-cloud/functions-framework";
import cors from "cors";
import { sendOutreachEmails } from "./lib/email";
import firebase from "./lib/firebase";
import { outreachRequestSchema } from "./lib/schemas";
import Sentry from "./lib/sentry";
import { listBlastRecipients, storeBlastResult } from "./lib/taskClient";

const corsHandler = cors({ origin: true });

const creatorOutreach: HttpFunction = (req, res) => {
    corsHandler(req, res, async () => {
        try {
            const parsed = outreachRequestSchema.safeParse(req.body);
            if (!parsed.success) {
                console.warn(
                    `creator-outreach: rejected ${req.body?.product ?? "unknown"} request — ${parsed.error.errors.map((e) => e.message).join(", ")}`,
                );
                return res.status(400).json({
                    status: "400",
                    statuscode: "-1",
                    message: "Validation failed",
                    errors: parsed.error.errors.map((e) => e.message),
                });
            }
            const data = parsed.data;
            const target = data.product === "studio" ? `task=${data.task.uid}` : `campaign=${data.campaign_id}`;
            console.log(`creator-outreach: processing ${data.product} blast (brand=${data.brand_id} ${target})`);

            const recipients = await listBlastRecipients(data);

            const blastResults = await sendOutreachEmails(firebase, data, recipients);

            await storeBlastResult(data, blastResults);

            console.log(
                `creator-outreach: completed ${data.product} blast (brand=${data.brand_id} ${target}) — matched=${recipients.length} sent=${blastResults.sent} failed=${blastResults.failed}`,
            );
            return res.status(200).json({
                status: "200",
                statuscode: "1",
                message: data.message || "",
                length: recipients.length,
                data: recipients,
                blastResults,
            });
        } catch (error) {
            Sentry.captureException(error);
            console.error("creator-outreach error:", error);
            return res.status(500).json({
                status: "500",
                statuscode: "-1",
                message: "An unexpected error occurred during creator outreach.",
            });
        }
    });
};

export { creatorOutreach };
