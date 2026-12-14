import * as Sentry from "@sentry/node";

const failureMessage =
    /^Comment synchronization failed: (input|task_list|social_lookup|meta_fetch|comments_store|social_error_store)\/(transport|malformed|provider|pagination|campaign_shape|task_shape|post_shape|configuration|status|campaign_scope|storage)$/;
export const sanitizeSentryEvent = (event: Sentry.Event): Sentry.Event => {
    const message = event.exception?.values?.[0]?.value;
    const runId = event.tags?.run_id;
    return {
        event_id: event.event_id,
        timestamp: event.timestamp,
        platform: "node",
        environment: ["dev", "staging", "prod"].includes(event.environment ?? "") ? event.environment : undefined,
        level: "error",
        exception: {
            values: [
                {
                    type: "Error",
                    value:
                        typeof message === "string" && failureMessage.test(message)
                            ? message
                            : "Comment synchronization failed",
                },
            ],
        },
        tags:
            typeof runId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(runId)
                ? { run_id: runId }
                : {},
    };
};

Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "dev",
    integrations: (integrations) =>
        integrations.filter(
            (integration) => !["RequestData", "Console", "Http", "Undici", "LocalVariables"].includes(integration.name),
        ),
    beforeSend: sanitizeSentryEvent,
});

export default Sentry;
