import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const action = readFileSync(
    resolve(__dirname, "../../../.github/actions/deploy-campaign-analytics/action.yml"),
    "utf8",
);
const scripts = Array.from(action.matchAll(/^ {6}run: \|\n((?: {8}.*\n|\n)+)/gm), (match) =>
    match[1]
        .split("\n")
        .map((line) => line.slice(8))
        .join("\n"),
);
const temporaryDirectories: string[] = [];

const fixture = (
    environment = "prod",
): { directory: string; env: NodeJS.ProcessEnv; run: (index: number) => number | null; commands: () => string } => {
    const directory = mkdtempSync(join(tmpdir(), "analytics-deploy-"));
    temporaryDirectories.push(directory);
    const bin = join(directory, "bin");
    mkdirSync(bin);
    const githubEnvironment = join(directory, "github-env");
    writeFileSync(githubEnvironment, "");
    const metadata = {
        environment: "GEN_2",
        serviceConfig: {
            service: "projects/hosting/locations/us-central1/services/existing-analytics",
            availableMemory: "512Mi",
            availableCpu: "1",
            timeoutSeconds: 540,
            maxInstanceRequestConcurrency: 8,
            maxInstanceCount: 3,
            minInstanceCount: 0,
            serviceAccountEmail: "runtime-service-account",
            ingressSettings: "ALLOW_ALL",
        },
    };
    writeFileSync(join(directory, "metadata.json"), JSON.stringify(metadata));
    writeFileSync(
        join(directory, "traffic.json"),
        JSON.stringify({
            status: {
                traffic: [
                    { revisionName: "revision-a", percent: 70 },
                    { revisionName: "revision-b", percent: 30 },
                ],
            },
        }),
    );
    writeFileSync(
        join(bin, "gcloud"),
        `#!/bin/bash
printf '%s\\n' "$*" >> "$STUB_COMMANDS"
if [ "$1" = "functions" ] && [ "$2" = "describe" ]; then
  cat "$STUB_METADATA"
elif [ "$1" = "run" ] && [ "$2" = "services" ] && [ "$3" = "describe" ]; then
  [ -n "$4" ] || exit 8
  cat "$STUB_TRAFFIC"
elif [ "$1" = "functions" ] && [ "$2" = "deploy" ]; then
  [ "$STUB_DEPLOY_FAIL" != "true" ] || exit 9
elif [ "$1" = "run" ] && [ "$2" = "services" ] && [ "$3" = "update-traffic" ]; then
  exit 0
else
  exit 10
fi
`,
        { mode: 0o700 },
    );
    const env: NodeJS.ProcessEnv = {
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: directory,
        GITHUB_ENV: githubEnvironment,
        ENVIRONMENT: environment,
        PROJECT: "hosting",
        REGION: "us-central1",
        FIREBASE_SA_KEY: JSON.stringify({
            project_id: environment === "prod" ? "crafted-v1" : `crafted-${environment}-v1`,
        }),
        SERVER_API_URL: "https://server.invalid",
        TASK_INTERNAL_SECRET: "x".repeat(32),
        SENTRY_DSN: "test-only",
        BITLY_ACCESS_TOKEN: "test-only",
        STUB_COMMANDS: join(directory, "commands"),
        STUB_METADATA: join(directory, "metadata.json"),
        STUB_TRAFFIC: join(directory, "traffic.json"),
    };
    const run = (index: number): number | null => {
        const result = spawnSync("bash", ["-e", "-c", scripts[index]], { cwd: directory, env, encoding: "utf8" });
        for (const line of readFileSync(githubEnvironment, "utf8").trim().split("\n")) {
            const separator = line.indexOf("=");
            if (separator !== -1) env[line.slice(0, separator)] = line.slice(separator + 1);
        }
        return result.status;
    };
    return { directory, env, run, commands: () => readFileSync(join(directory, "commands"), "utf8") };
};

afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("analytics deployment", () => {
    it("reuses the existing public production function and its serving configuration", () => {
        const test = fixture();
        expect(scripts).toHaveLength(5);
        expect(test.run(0)).toBe(0);
        expect(test.run(1)).toBe(0);
        expect(test.run(2)).toBe(0);
        const commands = test.commands();
        expect(commands).toContain("run services describe existing-analytics");
        expect(commands).toContain("functions deploy refreshAllCampaignAnalytics ");
        expect(commands).toContain("--source=functions/refresh-all-campaign-analytics ");
        expect(commands).toContain("--entry-point=refresh-all-campaign-analytics ");
        for (const flag of [
            "--memory=512Mi",
            "--cpu=1",
            "--timeout=540s",
            "--concurrency=8",
            "--max-instances=3",
            "--min-instances=0",
            "--service-account=runtime-service-account",
            "--ingress-settings=all",
            "--format=none",
            "--serve-all-traffic-latest-revision",
        ])
            expect(commands).toContain(flag);
        expect(commands).not.toContain("--allow-unauthenticated");
        expect(commands).not.toContain("--no-allow-unauthenticated");
        expect(commands).not.toContain("scheduler");
        expect(test.run(3)).toBe(0);
        expect(test.commands()).toContain("--to-revisions=revision-a=70,revision-b=30");
    });

    it.each(["dev", "staging"])("creates a private %s target without production metadata reads", (environment) => {
        const test = fixture(environment);
        expect(test.run(0)).toBe(0);
        expect(test.run(2)).toBe(0);
        expect(test.commands()).toContain(`functions deploy refresh-all-campaign-analytics-${environment} `);
        expect(test.commands()).toContain("--no-allow-unauthenticated");
        expect(test.commands()).not.toContain("describe");
    });

    it("rejects a missing secret or a key for another data project before deployment", () => {
        const test = fixture();
        test.env.TASK_INTERNAL_SECRET = "short";
        expect(test.run(0)).not.toBe(0);
        test.env.TASK_INTERNAL_SECRET = "x".repeat(32);
        test.env.FIREBASE_SA_KEY = JSON.stringify({ project_id: "crafted-dev-v1" });
        expect(test.run(0)).not.toBe(0);
    });

    it("fails a missing production target before any deploy", () => {
        const test = fixture();
        expect(test.run(0)).toBe(0);
        writeFileSync(join(test.directory, "metadata.json"), "{}");
        expect(test.run(1)).not.toBe(0);
        expect(test.commands()).not.toContain("functions deploy");
    });

    it("restores a captured traffic split after a failed production deployment", () => {
        const test = fixture();
        expect(test.run(0)).toBe(0);
        expect(test.run(1)).toBe(0);
        test.env.STUB_DEPLOY_FAIL = "true";
        expect(test.run(2)).not.toBe(0);
        expect(test.run(3)).toBe(0);
        expect(test.commands()).toContain("--to-revisions=revision-a=70,revision-b=30");
    });
});
