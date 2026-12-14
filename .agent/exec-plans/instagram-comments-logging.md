# Make Instagram comments synchronization failures diagnosable


This ExecPlan follows .agent/PLANS.md. Keep Progress, Surprises & Discoveries, Decision Log and Outcomes & Retrospective current. The coordinator owns the plan and GitHub delivery. The cloud engineer owns the implementation and local checks.

## Purpose / Big Picture


An operator can tell from Cloud Logging whether a run finished, which posts failed, what failed for each post, and how many posts were skipped for each reason. The operator can distinguish Meta credentials, a rejected media request, a Firebase social lookup, and a failed internal API write. Logs use safe technical fields so the team can investigate without recording access tokens, submitted links, comment content or raw errors.

## Progress


- [x] (2026-12-14 16:13Z) Read the deployed code and production log shapes. Verified that PR 39 has merged. Created branch fix/instagram-comments-logging from origin/dev at 08f8d8a.
- [x] (2026-12-14 16:23Z) Implemented structured logging, Sentry projection, synthetic failure tests and the operator query.
- [x] (2026-12-14 16:25Z) Reviewed the combined diff, verified the targeted corrections, and passed all local gates. Prepared the draft for dev.

## Surprises & Discoveries


The December 14 run returned HTTP 200 with 134 Meta 190 failures and 29 Meta 100 failures. The per-post warnings held only operation, category and code. Meta's subcode was parsed, and code 100 had no saved social error. All 411 eligible post records had 17-digit media IDs. The exact cause of existing code 100 failures is unrecoverable from those logs.

## Decision Log


- Decision: Make single-line JSON with Cloud Logging severity and one generated run ID per invocation the format for application logs. Keep comments_post_failed and its code field for existing queries.
  Rationale: Cloud Run collects structured stdout and operators can query one run or a recurring failure. Stable operation names preserve comparison with prior runs.
  Date/Author: 2026-12-14, coordinator.
- Decision: Emit one terminal run summary with existing counters and aggregated skip/failure reasons. Emit details for failed posts and for a failed attempt to save a Meta credential error.
  Rationale: Per-post errors need context, and aggregate counts explain most skips without a log line per skipped or successful post.
  Date/Author: 2026-12-14, coordinator.
- Decision: Use allowlisted diagnostics at the vendor boundary, bounded technical IDs, and static log messages. Keep request status codes, response counts, Graph calls and data writes compatible.
  Rationale: Meta responses and internal errors may contain credentials or personal data. Stable behavior lets the team compare old and new runs.
  Date/Author: 2026-12-14, coordinator.

## Outcomes & Retrospective


The handler emits one correlated start and terminal event per accepted run, plus a warning for each failed post. Existing response totals feed the terminal summary directly. The failed provider page is identifiable even when recording a credential error fails. Sentry retains fatal reports with a run ID and projects only approved fields. Local and mocked checks passed. Live diagnosis of code 100 needs a scheduled run after promotion.

## Context and Orientation


functions/process-instagram-comments/index.ts registers the private handler in function-handler.ts. The handler calls syncAll in lib/comments.ts. That code lists Amplify posts through lib/taskClient.ts, looks up the current Instagram connection in Firebase, fetches all pages from Meta, then writes the complete comments array through the internal task endpoint. lib/social-errors.ts maps actionable Meta authentication failures to the existing Firebase last_error shape. The handler reports unexpected run failures to Sentry. The scheduler uses POST with no campaign filter. A single campaign can also be requested with the campaign_id query.

## Plan of Work


Add a function-local logger in lib/logging.ts. It writes explicit events with severity, operation, and run_id. Log an accepted start, a terminal lifecycle event for each run and a categorized warning for each post that fails. Keep existing response counters and add skip and failure breakdowns to the terminal log only. Give each failure a phase and include available campaign, task and post IDs. Use a generated run ID and static event messages. Filter record and trace IDs through short character allowlists. Keep free-form input, error messages, stacks, URLs, paging cursors, tokens and raw response data out of the log payload.

Extend CommentFetchError in lib/comments.ts with validated Meta trace ID, a finite reason derived from known message shapes when possible, the chosen login route, and page information as appropriate. Keep status, code and subcode. Preserve the original Meta error when writing the social error marker fails, emitting a separate storage warning. Distinguish lookup, Graph, task write and data shape failures. Add sanitized reason and status for task API errors. In function-handler.ts record outcomes for valid, rejected, missing-campaign and failed runs. Preserve the Sentry path for fatal failures with categorized, sanitized diagnostics.

Extend the existing tests under functions/process-instagram-comments/__tests__ with synthetic Meta errors, storage errors, mixed results and terminal run outcomes. In README.md give operators a short Logs Explorer query and explain how to read the summary and per-post diagnostics.

## Concrete Steps


Use the Cloud Functions worktree for fix/instagram-comments-logging. With Node 22 and the root lockfile, install the existing npm workspace dependencies in that isolated worktree. Run the root commands used by .github/workflows/instagram-comments-build.yml.

    npm run check:ci
    npm run typecheck
    npm run test:ci
    npm run build -w process-instagram-comments

The function build should compile dist/index.js. The draft PR also runs the compiled cold-start probe and buildpack preview.

## Validation and Acceptance


A synthetic code-100 response produces a post warning with the operation, run ID, identifiers, route, HTTP status, code, subcode, sanitized Meta trace ID and page number. A response or exception containing planted credential, comment, URL and cursor strings leaves those markers absent from logs and Sentry. Mixed successes, skips and failures produce a single correlated summary whose counts match the HTTP result. Task list failure emits an error and returns the existing generic 500. A post storage failure remains isolated. An actionable Meta error still saves the existing Firebase marker and does not overwrite stored comments.

## Idempotence and Recovery


Tests run offline with mocked dependencies and can be repeated. Logging adds no storage or deployment prerequisite. If a deployed revision needs rollback, use the existing function promotion process to redeploy the previous reviewed revision. This task delivers a draft PR.

## Artifacts and Notes


Production evidence covers historical app logs and saved last_error markers from the December 14 run. Final checks ran in the isolated worktree on Node 22.22.0 and npm 10.9.4. The base was 08f8d8acb68a4079b19d4e7f3906e02faf6c8dc5. The six changed TypeScript source and test files had a combined path-and-digest hash of ca50651a63c13c25aa3bd96d4860beb44de0820db950b97c19a2a44d98be6186. The root lockfile SHA-256 was b9860912311a116da9985654577d2146f22e78cb1c47accecec746eab4b743e0. Unit tests used mocks and the cold-start probe used a disposable service account key.

    npm run check:ci                  exit 0, 4 s, 5 projects
    npm run typecheck                 exit 0, 6 s, 5 projects
    npm run test:ci                   exit 0, 9 s, 25 files and 308 tests
    npm run build -w process-instagram-comments
                                     exit 0, 2 s
    Local compiled function smoke    exit 0, 1 s, 405 and 400 responses
                                     each with a structured rejection event

The buildpack preview runs in GitHub CI. Hosted environment verification awaits deployment.

## Interfaces and Dependencies


Use TypeScript and built-in Node features. lib/logging.ts provides the function-local structured event, run context and aggregate reporting. CommentFetchError passes only approved diagnostics to the per-post logger. The public handler response and internal task endpoint clients retain their existing payloads. No external logging package or project setting is needed.

## Revision note 1 — 2026-12-14, coordinator


Recorded the production evidence, the logging contract and the test and delivery scope before implementation.


## Revision note 2 — 2026-12-14, coordinator


Recorded the integrated checks, completed review and remaining hosted verification. The review removed duplicate counters and an unnecessary credential type assertion, made the terminal response independent of Sentry failures, and extended fixed code-100 reason labels.
