/**
 * Email service — brand data fetch, Handlebars rendering, one SendGrid send per message.
 *
 * Brand data is fetched ONCE per request (not per-creator) and templates compile
 * at module load (cold start), not per-request.
 */

import fs from "node:fs";
import path from "node:path";
import sgMail from "@sendgrid/mail";
import type * as admin from "firebase-admin";
import Handlebars from "handlebars";
import { getCreatorTasksUrl, resolveEnvironment } from "./environment";
import type { AmplifyOutreachRequest, OutreachRequest, StudioOutreachRequest } from "./schemas";
import Sentry from "./sentry";
import type { BlastRecipient } from "./taskClient";

sgMail.setApiKey(process.env.SENDGRID_API_KEY as string);

const FROM = "Crafted <team@usecrafted.com>";

interface StudioTemplateData {
    name: string;
    brand_name: string;
    brand_email: string;
    task_name: string;
    note1: string;
    note2: string;
    note3: string;
    brief_link: string;
    price: string;
    application_url: string;
}

interface AmplifyTemplateData {
    name: string;
    brand_name: string;
    brand_email: string;
    message: string;
    campaign_name: string;
    suggested_rate: number;
    application_url: string;
}

const studioTemplate = Handlebars.compile<StudioTemplateData>(
    fs.readFileSync(path.resolve(__dirname, "../templates/StudioBriefInvite.hbs"), "utf8"),
);
const amplifyTemplate = Handlebars.compile<AmplifyTemplateData>(
    fs.readFileSync(path.resolve(__dirname, "../templates/CampaignInviteInNetwork.hbs"), "utf8"),
);

export interface BlastResults {
    messages: string;
    sent: number;
    failed: number;
}

// Email sending only reads values, so it asks for that surface instead of a full Admin app.
export interface OutreachDatabase {
    database(): { ref(path: string): { once(eventType: "value"): Promise<Pick<admin.database.DataSnapshot, "val">> } };
}

interface BrandData {
    brandName: string | null;
    brandEmail: string | null;
}

interface AdminPrices {
    creator_amplify_video_price: number;
}

interface EmailPersonalization {
    from: string;
    to: string;
    subject: string;
    html: string;
}

interface SendGridResponse {
    statusCode: number;
    headers: Record<string, string>;
}

type SettledSend = PromiseSettledResult<[SendGridResponse, unknown]>;

const fetchBrandData = async (firebase: OutreachDatabase, brandId: string): Promise<BrandData> => {
    const [brandNameSnap, brandEmailSnap] = await Promise.all([
        firebase.database().ref(`brands/${brandId}/brand_name`).once("value"),
        firebase.database().ref(`brands/${brandId}/email`).once("value"),
    ]);
    return { brandName: brandNameSnap.val(), brandEmail: brandEmailSnap.val() };
};

const fetchAdminPrices = async (firebase: OutreachDatabase): Promise<AdminPrices> => {
    const snap = await firebase.database().ref("admin/pricing").once("value");
    return snap.val();
};

const isAccepted = (send: SettledSend): boolean => send.status === "fulfilled" && send.value[0].statusCode === 202;

export const extractResults = (settled: SettledSend[]): BlastResults => {
    const messageIds = settled
        .map((send) => (send.status === "fulfilled" ? send.value[0].headers["x-message-id"] : undefined))
        .filter(Boolean)
        .join(",");
    const sent = settled.filter(isAccepted).length;

    return { messages: messageIds, sent, failed: settled.length - sent };
};

const refusalStatusCode = (send: SettledSend): number | null => {
    if (send.status === "fulfilled") return send.value[0].statusCode;
    const code: unknown = send.reason?.code;
    return typeof code === "number" ? code : null;
};

// A refusal's error can quote the recipient, so only its status code leaves this function.
const reportRefusals = (data: OutreachRequest, settled: SettledSend[], results: BlastResults): void => {
    if (results.failed === 0) return;
    Sentry.captureMessage(`creator-outreach: ${results.failed} of ${settled.length} SendGrid sends refused`, {
        level: "error",
        extra: {
            product: data.product,
            brand_id: data.brand_id,
            target_id: data.product === "studio" ? data.task.uid : data.campaign_id,
            sent: results.sent,
            failed: results.failed,
            refusal_status_codes: settled.filter((send) => !isAccepted(send)).map(refusalStatusCode),
        },
    });
};

const sendEach = async (data: OutreachRequest, messages: EmailPersonalization[]): Promise<BlastResults> => {
    if (messages.length === 0) return { messages: "", sent: 0, failed: 0 };
    const settled = await Promise.allSettled(messages.map((message) => sgMail.send(message)));
    const results = extractResults(settled);
    reportRefusals(data, settled, results);
    return results;
};

export const calculateAmplifySuggestedRate = (
    tiktokSuggestedRate: number | undefined,
    instagramSuggestedRate: number | undefined,
    amplifyVideoPriceCents: number,
): number =>
    Number.parseInt(String((tiktokSuggestedRate || 0) / 100 + (instagramSuggestedRate || 0) / 100), 10) +
    amplifyVideoPriceCents / 100;

const sendStudioEmails = async (
    firebase: OutreachDatabase,
    data: StudioOutreachRequest,
    recipients: BlastRecipient[],
): Promise<BlastResults> => {
    const brand = await fetchBrandData(firebase, data.brand_id);
    const applicationUrl = getCreatorTasksUrl(resolveEnvironment());

    const personalizations: EmailPersonalization[] = [];

    for (const recipient of recipients) {
        if (!recipient.email) continue;

        const html = studioTemplate({
            name: recipient.name,
            brand_name: brand.brandName || "",
            brand_email: brand.brandEmail || "",
            task_name: data.task.name || "",
            note1: data.task.note1 || "",
            note2: data.task.note2 || "",
            note3: data.task.note3 || "",
            brief_link: data.task.brief_link || "",
            price: (data.task.price / 100).toFixed(2),
            application_url: applicationUrl,
        });

        personalizations.push({
            from: FROM,
            to: recipient.email,
            subject: `You've been invited to ${brand.brandName}'s Studio brief!`,
            html,
        });
    }

    return sendEach(data, personalizations);
};

const sendAmplifyEmails = async (
    firebase: OutreachDatabase,
    data: AmplifyOutreachRequest,
    recipients: BlastRecipient[],
): Promise<BlastResults> => {
    const brand = await fetchBrandData(firebase, data.brand_id);
    const prices = await fetchAdminPrices(firebase);
    const applicationUrl = getCreatorTasksUrl(resolveEnvironment());

    const personalizations: EmailPersonalization[] = [];

    for (const recipient of recipients) {
        if (!recipient.email) continue;

        const tiktokSuggestedRate = recipient.tiktok_suggested_rate;
        const instagramSuggestedRate = recipient.instagram_suggested_rate;

        // Skip creators without any rate data
        if (!tiktokSuggestedRate && !instagramSuggestedRate) continue;

        const suggestedRate = calculateAmplifySuggestedRate(
            tiktokSuggestedRate,
            instagramSuggestedRate,
            prices.creator_amplify_video_price,
        );

        const html = amplifyTemplate({
            name: recipient.name,
            brand_name: brand.brandName || "",
            brand_email: brand.brandEmail || "",
            message: data.message || "",
            campaign_name: data.campaign_name || "",
            suggested_rate: suggestedRate || 0,
            application_url: applicationUrl,
        });

        personalizations.push({
            from: FROM,
            to: recipient.email,
            subject: `You've been invited to ${brand.brandName}'s campaign!`,
            html,
        });
    }

    return sendEach(data, personalizations);
};

export const sendOutreachEmails = async (
    firebase: OutreachDatabase,
    data: OutreachRequest,
    recipients: BlastRecipient[],
): Promise<BlastResults> => {
    if (data.product === "studio") return sendStudioEmails(firebase, data, recipients);
    return sendAmplifyEmails(firebase, data, recipients);
};
