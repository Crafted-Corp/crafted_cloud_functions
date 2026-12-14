import type { Event } from "@sentry/node";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ init: vi.fn() }));
vi.mock("@sentry/node", () => ({ init: h.init }));

import { sanitizeSentryEvent } from "../lib/sentry";

it("projects safe fatal diagnostics while dropping attached request and error data", () => {
    const secret = "synthetic-sensitive@example.test/?access_token=private";
    const runId = "12345678-1234-1234-1234-123456789012";
    const event: Event = {
        environment: "prod",
        event_id: "event",
        timestamp: 1,
        exception: {
            values: [
                {
                    type: secret,
                    value: "Comment synchronization failed: task_list/status",
                    stacktrace: { frames: [{ vars: { secret } }] },
                },
            ],
        },
        message: secret,
        request: { headers: { authorization: secret }, url: secret, data: secret },
        user: { email: secret },
        breadcrumbs: [{ message: secret }],
        extra: { secret },
        contexts: { secret: { secret } },
        tags: { run_id: runId, secret },
    };
    const result = sanitizeSentryEvent(event);
    expect(result).toEqual({
        event_id: "event",
        timestamp: 1,
        platform: "node",
        environment: "prod",
        level: "error",
        exception: { values: [{ type: "Error", value: "Comment synchronization failed: task_list/status" }] },
        tags: { run_id: runId },
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(sanitizeSentryEvent({ exception: { values: [{ value: secret }] }, tags: { run_id: secret } })).toMatchObject(
        { exception: { values: [{ value: "Comment synchronization failed" }] }, tags: {} },
    );
});

describe("Sentry collector configuration", () => {
    it("filters payload collectors while preserving global error handlers", () => {
        type Integration = { name: string };
        const config = h.init.mock.calls[0][0] as {
            integrations: (values: Integration[]) => Integration[];
            beforeSend: typeof sanitizeSentryEvent;
        };
        const names = [
            "RequestData",
            "Console",
            "Http",
            "Undici",
            "LocalVariables",
            "OnUncaughtException",
            "OnUnhandledRejection",
        ];
        expect(config.integrations(names.map((name) => ({ name })))).toEqual([
            { name: "OnUncaughtException" },
            { name: "OnUnhandledRejection" },
        ]);
        expect(config.beforeSend).toBe(sanitizeSentryEvent);
    });
});
