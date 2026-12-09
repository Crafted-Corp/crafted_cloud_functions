import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, test } from "node:test";
import { database, type Json, reset, writes } from "./firebaseStub.ts";

interface Post {
  platform: "instagram" | "tiktok";
  creator_id?: string;
  media_id?: string;
  short_link?: string;
  performance?: Json;
  last_performance?: Json;
}

interface Campaign {
  brand_id: string;
  status: string;
  tasks: Record<string, { posts: Record<string, Post> }>;
}

interface UtilsModule {
  processCampaignAnalytics(params: { campaign_id: string; campaign: Campaign; curDate: string }): Promise<void>;
}

interface HttpClient {
  get(url: string): Promise<never>;
  post(url: string): Promise<never>;
}

const CAMPAIGN_ID = "campaign-1";
const BRAND_ID = "brand-1";
const TASK_ID = "task-1";
const POST_ID = "post-1";
const POST_PERFORMANCE = `tasks/${TASK_ID}/posts/${POST_ID}/performance`;
const requests: { url: string; method: string; body: Json }[] = [];
process.env.SERVER_API_URL = "https://server.example.test";
process.env.TASK_INTERNAL_SECRET = "s".repeat(32);
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  requests.push({ url: String(input), method: init?.method ?? "GET", body: JSON.parse(String(init?.body)) as Json });
  return new Response("{}", { status: 200 });
};

const storedPerformance: Json = {
  "-existing": { likes: 1, comments: 2, shares: 3, views: 4, updated: "2026-10-01T00:00:00Z" },
};

const httpClient: HttpClient = {
  get: async (url): Promise<never> => assert.fail(`unexpected network GET ${url}`),
  post: async (url): Promise<never> => assert.fail(`unexpected network POST ${url}`),
};
const moduleValue: { exports: Partial<UtilsModule> } = { exports: {} };
runInNewContext(readFileSync(new URL("../utils.js", import.meta.url), "utf8"), {
  module: moduleValue,
  require: (name: string): unknown => {
    if (name === "dotenv") return { config: (): void => {} };
    if (name === "test-firebase") return { database };
    if (name === "moment") return (): { format(): string } => ({ format: (): string => "2026-10-16" });
    if (name === "axios") return httpClient;
    if (name === "./graphHost") return { graphHostFor: (): string => "https://graph.facebook.com/v24.0" };
    throw new Error(`Unexpected require ${name}`);
  },
  process: { env: { PRODEV: "test-firebase", SERVER_API_URL: "https://server.example.test", TASK_INTERNAL_SECRET: "s".repeat(32) } },
  fetch: globalThis.fetch,
  URL, AbortSignal,
  console: { log: (): void => {}, warn: (): void => {}, error: (): void => {} },
});
const processCampaignAnalytics = async (params: Parameters<UtilsModule["processCampaignAnalytics"]>[0]): Promise<void> => {
  assert.ok(moduleValue.exports.processCampaignAnalytics);
  await moduleValue.exports.processCampaignAnalytics(params);
};

function campaignWithInstagramPost(post: Omit<Post, "platform">): Campaign {
  return {
    brand_id: BRAND_ID,
    status: "active",
    tasks: { [TASK_ID]: { posts: { [POST_ID]: { platform: "instagram", ...post } } } },
  };
}

async function run(campaign: Campaign): Promise<string[]> {
  await processCampaignAnalytics({ campaign_id: CAMPAIGN_ID, campaign, curDate: "2026-10-16" });
  return writes.map((write) => write.path);
}

beforeEach(() => {
  reset({});
  requests.length = 0;
});

test("a post without creator_id stores the supplied performance through one server endpoint", async (): Promise<void> => {
  const paths = await run(campaignWithInstagramPost({ performance: storedPerformance,
    last_performance: { likes: 1, comments: 2, shares: 3, views: 4, updated: "2026-10-01T00:00:00Z" } }));
  assert.deepEqual(paths, []);
  assert.deepEqual(requests.map((request) => request.method), ["POST", "POST", "PATCH"]);
  assert.ok(requests[0].url.endsWith(`/amplify-campaigns/${CAMPAIGN_ID}/${POST_PERFORMANCE}`));
});

test("a post with creator_id leaves the server to own every performance copy", async (): Promise<void> => {
  const paths = await run(campaignWithInstagramPost({ creator_id: "creator-1", performance: storedPerformance,
    last_performance: { likes: 1, comments: 2, shares: 3, views: 4, updated: "2026-10-01T00:00:00Z" } }));
  assert.deepEqual(paths, []);
  assert.equal(requests.length, 3);
  assert.ok(requests[0].url.endsWith(`/amplify-campaigns/${CAMPAIGN_ID}/${POST_PERFORMANCE}`));
});
