import * as functions from "@google-cloud/functions-framework";
import { refreshAllCampaignAnalytics } from "./function-handler";

functions.http("refreshAllCampaignAnalytics", refreshAllCampaignAnalytics);
