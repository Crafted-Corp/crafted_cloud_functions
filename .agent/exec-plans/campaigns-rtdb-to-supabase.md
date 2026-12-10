# Cloud Functions after the tasks move: every read and write of campaigns, tasks and posts goes through the server

This ExecPlan is a living document. The sections `Progress`, `Surprises & Discoveries`,
`Decision Log` and `Outcomes & Retrospective` must be kept up to date as work proceeds.
`.agent/PLANS.md` in this repository points to the canonical doctrine in the crafted plugin
(`skills/exec-plan/references/PLANS.md`), and this document is maintained in accordance with it.

Companion plans. This is one of four plans for the same move, one per repository, all under the
file name `campaigns-rtdb-to-supabase.md`. The plan in `server/` is the authority: it owns the
cutover, the audit and everything the repositories share. The plans in `client/` and `crafted-src/`
own those repositories. This plan owns `crafted_cloud_functions/` and edits nothing else.

Worktree: `/home/gustavo/dev/crafted/.worktrees/feature/campaigns-rtdb-migration-plan-crafted_cloud_functions`,
branch `feature/campaigns-rtdb-migration-plan`, cut from `origin/dev` at `23de82e` and brought forward to
`2788a2f` on 2026-12-08. Plan edits happen there. The three function changes share the draft PR 39 worktree.

Authorization state: Gustavo authorized milestone 2 implementation and local verification on 2026-12-09. Code stays on draft PR 39 and this plan stays on draft PR 38. Milestone 3 branch preparation and live operations require a separate instruction.

## Purpose / Big Picture

Crafted is moving Amplify campaigns and their tasks, and Studio tasks, out of Firebase Realtime
Database into Supabase Postgres. The switch happens in one maintenance window: the server stops
writing those records to Firebase that night and writes them to Postgres from then on. The old
Firebase records stay, frozen, as they were.

Five functions in this repository read those records straight from Firebase, and write their
results back inside them. If they are left alone, nothing fails loudly. They keep running, they keep
finding the campaigns that existed on the night of the switch, and they never see one created after
it. A brand that launches a campaign the following week gets no analytics and no Instagram comments,
and no error is raised anywhere.

After this work no function names one of those records' paths. A function asks the server which
posts to process and hands the server what it computed, and the server alone knows where the
records and the results are kept. A person can see it working on staging once the staging server
runs on Postgres: create a campaign there, submit a post, call the analytics function for that
campaign, and the campaign's totals appear in the brand's dashboard. Before this work that call
answers 404, because the campaign does not exist in Firebase.

One more read was brought into this plan on 2026-12-08, although it is not of a record that
moves: the creator blast's scan of every creator. A creator's profile is kept in the server's
database first and the Firebase record is its copy, so the blast asks the server who its
recipients are and stops reading creators itself.

## Progress

- [x] (2026-12-07) Read-only trace of every function at `23de82e`: which of the eleven folders read
  or write the records that move, each site by file and line, and what the repository says about
  how each is deployed. Result in `Context and Orientation`.
- [x] (2026-12-07) Plan written for review, then revised the same day for two rulings: every read
  and write goes through the server, and every function is treated as running in production. Not
  committed.
- [x] (2026-12-08) Brought up to date with `dev` at `2788a2f`, which carries a fix to the Studio
  blast merged that day (pull request 36): the blast no longer tests for the creator's copy of
  their tasks. The one read this plan was going to replace in `creator-outreach` is gone, so that
  function only stores its result through the server. Gustavo also confirmed that both legacy
  functions are removed. `Decision Log` has both.
- [x] (2026-12-08, later) Scope added by Gustavo: the blast's scan of creators moves to the
  server. Milestone 2 for `creator-outreach` grew from storing a result to asking for recipients
  as well.
- [x] (2026-12-08, later still) The server plan's contract moved to revision 5: the server reads
  a blast's recipients from its database, and only their social accounts from Firebase. Nothing
  in this repository changes with it.
- [x] (2026-12-08, night) Plan committed and opened as a draft pull request for review, beside the
  server plan's pull request 525, also a draft.
- [x] (2026-12-08, late night) The server plan's contract moved to revision 8 on two rulings from
  Gustavo: the recipients are asked for at `/api/internal/outreach/recipients`, and this function
  sends one invitation per email address.
- [x] (2026-12-08, late night) Scope added by Gustavo: the blast counts each send's result on its
  own, so one refused email no longer fails the whole blast. Milestone 2 for `creator-outreach`
  grew by that change to `lib/email.ts`. Both changes of the night are committed and pushed to
  this plan's draft pull request.
- [x] (2026-12-08, late night) Gustavo started the implementation of milestone 2's first part for
  `creator-outreach`, on the branch `feature/outreach-server-recipients`.
- [x] (2026-12-08, late night) Milestone 2, first part, `creator-outreach`: recipients from the
  server, one invitation per email address, each send's result counted on its own. Built on
  `feature/outreach-server-recipients` and open as draft pull request 39; the server's side is
  `crafted_web_api` pull request 567. One tech-lead review of both together found no defect on
  this side. Nothing is deployed, and no blast has run against a deployed server yet. Evidence
  in `Artifacts and Notes`.
- [x] (2026-12-09) The server recipients endpoint merged into `master-dev` in PR 567.
- [ ] Before PR 39 merges, confirm the recipients endpoint and all seven task endpoints are
  deployed to dev. An operator configures the matching settings, confirms the missing-header
  401 and checks analytics timing with dev data.
- [x] (2026-12-09) Milestone 2, second part, `creator-outreach` stores blast results through
  the server in draft pull request 39.
- [x] (2026-12-09) Milestone 1: the deployed functions and the scheduler jobs were listed in the
  three Crafted projects, read-only, with `gcloud` under the access Gustavo set up that morning
  for this purpose. No function was invoked and no setting was read except each modern function's
  `NODE_ENV`. The table is in `Artifacts and Notes`, and what it changed is in `Surprises &
  Discoveries`.
- [x] (2026-12-09) Milestone 2 implementation. Comments and analytics use paginated server
  reads and awaited writes. Local tests cover pagination, campaign scope, 404, partial sends,
  write failures and the dashboard response.
- [ ] Milestone 2 hosted acceptance. Exercise the three functions against the server on
  approved dev or staging data once the endpoints are available, then ship before the rehearsal.
- [ ] Milestone 3: the two legacy functions are removed from production and from the repository,
  in the cutover window.
- [x] (2026-12-09) Milestone 4, the lists: written from the table, in `Artifacts and Notes`. The
  hand-over to the server plan's runbook waits for that runbook (its step 16).
- [ ] Milestone 4, remaining: the two lists copied into the server plan's runbook when it is
  written. Original item: the pause list and the switch-back list for the cutover night, handed to the
  server plan's runbook.

- [x] (2026-12-09) Rechecked contract revision 10 and the recorded cutover lists. Draft PR 39 stayed open for the second half of milestone 2.

- [x] (2026-12-09) Gustavo authorized modernizing `refreshAllCampaignAnalytics` and its
  delivery workflows on the same code branch and draft PR 39.
- [x] (2026-12-09) Port campaign analytics to the TypeScript workspace pattern and check deploy
  packaging, handler parity and deploy gates. Draft PR 39 carries the implementation at
  `d156e72`.
- [ ] Operator rollout. Configure the analytics Environment settings, verify that the server
  endpoints are live on dev, and compare a representative dev run against the production time
  limit before promotion.

- [x] (2026-12-09) Rename the analytics source folder and registered entry point in draft
  PR 39 at `a792709`. The production deployment keeps its existing name.

- [x] (2026-12-09) Confirmed the C3 posts page and the empty-campaign behavior for
  server contract revision 11.

## Surprises & Discoveries

- The repository instruction tree still has the old analytics folder label. The generator's
  check reports that the tracked `AGENTS.md` already differs from its source. The rename
  updates the README and active build and deployment paths without refreshing the instruction
  pair.

- The existing analytics loop accumulates post queues across tasks. A two-task local
  characterization at `29bbf30` appended three performance entries, totaled 12 views and
  counted five clicks and two submitted posts. The workspace migration preserves that behavior
  while moving its verification into the modern suite.

- An active campaign with tasks and no posts previously wrote zero totals. The server
  already returns an empty analytics envelope when there is no stored analytics, so the
  approved behavior is to skip those writes. The current function handles the empty page.
  Evidence: the server handoff and `refreshAllCampaignAnalytics/utils.js` at `2788a2f`.

- Observation: the functions do not only read the records that move, they write inside them.
  Analytics totals, Instagram comments and the performance history of each post are children of the
  campaign record, and post performance is written to four copies.
  Evidence: `functions/refreshAllCampaignAnalytics/utils.js` lines 505, 512, 521, 534, 550, 557, 573
  and 579; `functions/process-instagram-comments/lib/comments.ts` line 161.
- Observation: until 2026-12-08 the Studio blast only emailed creators whose own record had a
  `creator_tasks` node, the creator's copy of their Studio tasks, which exists only once a creator
  has applied to one. A production blast to New York and New Jersey reached 154 creators where 406
  with an email live there. The test was removed that day as a fix of its own. The blast now
  matches on the shipping address alone and reads nothing that moves.
  Evidence: commit `d731023`, pull request 36, merged to `main` and `dev` on 2026-12-08;
  `functions/creator-outreach/lib/scanner.ts`, `matchBatchStudio`.
- Observation: the blast stores its result inside the task or campaign record. The server reads the
  Amplify result back from the campaign for the brand dashboard's invite figures, and writes the
  same two paths itself. No reader was found for the Studio result or for the brand's copy.
  Evidence: `functions/creator-outreach/function-handler.ts` lines 20 to 26; in the server at
  `origin/master-dev`, `services/campaignService.js` lines 1266 to 1278, behind
  `GET /api/campaigns/:campaign_id/getInviteAnalytics`.
- Observation: the repository does not say whether the legacy functions are deployed or scheduled.
  Only `creator-outreach`, `process-instagram-comments` and the two rate functions have workflows.
  The README warns that the dev-hosted `updateInstagramDemographics` and
  `refreshAllCampaignAnalytics` have been found writing to production Firebase.
  Evidence: `.github/workflows/` holds six files, none for a legacy function; `README.md`, *Data
  targets and configuration*.
- Observation: the browser calls `refreshAllCampaignAnalytics` directly, as a GET with
  `campaign_id`, with no server in between. The function has two callers, a scheduler and the brand
  dashboard.
  Evidence: `client/src/Service/AnalyticsRefreshService.ts` at `c0a32a52`.
- Observation: the analytics function does not wait for its performance writes. It starts four
  Firebase writes per post and moves on.
  Evidence: `functions/refreshAllCampaignAnalytics/utils.js` lines 497 to 539,
  `updateDatabaseWithPerformanceData`, which is not `async` and awaits nothing.
- Observation: the blast reads creators from the older of their two homes. The server keeps a
  creator's profile in its database first and treats the Firebase record as the copy, laying the
  row over the record wherever it reads a creator; the function scans `users` directly and sees
  only the copy. It also has a region rule of its own, stricter than the server's: it compares the
  country with `USA` or `CAN` and the state with a state code exactly, where the server's rule
  also accepts `United States` or a state's full name.
  Evidence: `functions/creator-outreach/lib/scanner.ts`, `scanCreators` and `regionMatches`; in the
  server at `origin/master-dev`, `services/creatorProfileService.ts` and
  `utils/regions/regionGate.ts`.
- Observation: one refused email fails a whole blast, although the other emails are sent.
  `sendStudioEmails` and `sendAmplifyEmails` hand every message to SendGrid's library as one
  array. The library sends an array with `Promise.all`, which reports an error as soon as one
  request is refused. The function then leaves through its `catch`: it answers 500, reports to
  Sentry and never reaches `storeResults`, so the task or campaign shows no invite result for a
  blast that mostly went out. This was read in the code; nobody has reported it happening.
  Evidence: `functions/creator-outreach/lib/email.ts` lines 157 and 210 and `function-handler.ts`
  lines 51 to 69, at `2788a2f`; `node_modules/@sendgrid/mail/src/classes/mail-service.js` lines
  162 to 167.
- Observation: one of the two functions to remove is not deployed, and the other has had no
  caller for a month. `updateCampaignCreatorSocials` is in no project, so removing it is a
  deletion in the repository alone. The legacy `processInstagramComments` is deployed with no
  scheduler job, and its last request was on 2026-11-11, two days before its replacement
  `process-instagram-comments-prod` was deployed. Milestone 3 has nothing to coordinate in the
  window beyond deleting that one deployed function.
  Evidence: `gcloud functions list` and `gcloud scheduler jobs list` in `crafted-dev-v1`,
  `crafted-staging-v1` and `crafted-v1`, and the request logs of `crafted-dev-v1`, on 2026-12-09.
- Observation: a function is deployed that this repository does not hold. `studioOutreach`,
  second generation, last updated 2024-10-28, is in `crafted-dev-v1` and has no folder under
  `functions/`. It had no request in the last 30 days. What it reads and writes cannot be told
  from here; by its name it is the Studio blast that `creator-outreach` replaced.
  Evidence: the same listing; `ls functions/` at `origin/dev` `2788a2f`.
- Observation: every environment's functions live in the dev project. `crafted-dev-v1` hosts the
  `-prod`, `-staging` and `-dev` functions alike and all thirteen scheduler jobs; the environment
  is in the name and in `NODE_ENV`, which was read for the six modern functions and matches the
  name in each. Pausing a production job therefore happens in the dev project.
  Evidence: the same listing; `serviceConfig.environmentVariables.NODE_ENV` of each.

## Decision Log

### Blocking decisions

None is open in this repository. The one in the server plan that stopped part of this plan was
ruled on 2026-12-08: nothing is done now about a creator whose Firebase record was deleted and
whose database row remains, and the blast's switch does not wait on it.

The two decisions this plan was first written against were settled on 2026-12-08 and are recorded
below: the Studio blast's test for the creator's task copy, and the removal of the two legacy
functions.

### Settled decisions

- Decision: The C3 post-list page confirmed by the server uses `rows`. An existing campaign
  with no posts succeeds without analytics writes. An unknown campaign returns 404.
  Rationale: The server already supplies empty analytics when the campaign has no stored
  totals. The current clients follow the confirmed post page and can skip empty work.
  Date/Author: 2026-12-09, server handoff for contract revision 11.

- Decision: Use the modern functions workspace and Node 22 deployment pattern. The folder
  and HTTP entry point are `refresh-all-campaign-analytics`. Production keeps the deployed
  name `refreshAllCampaignAnalytics`.
  Rationale: The source follows the repository standard. The dashboard and scheduled job
  already call the deployed production name. Dev and staging use their own hosts and settings.
  Date/Author: 2026-12-09, Gustavo's modernization and naming requests.
- Decision: Keep Scheduler management with the existing runbook. Validate cold start with a
  localhost preflight, which returns before analytics begins.
  Rationale: Existing job targets already point to the production function, and a GET would
  start a run.
  Date/Author: 2026-12-09, Codex.

- Decision: Build all three adapters with local server doubles. Server deployment and credentials are operator gates before merge. The two legacy folders stay until a separate cutover request.
  Date/Author: 2026-12-09, Gustavo.

- Decision: every read and every write a function makes on these records goes through the server.
  The functions hold no database key for them and name none of their paths. A creator's social
  tokens under `users/{uid}/creator_socials` are not these records and are still read directly.
  Rationale: Gustavo's ruling. One place then knows where the records live, and that place can
  change stores, or move the functions' results later, without a function being touched.
  Date/Author: 2026-12-07, Gustavo.
- Decision: every function is treated as running in production. None is skipped on the guess that
  it is dead: each of the five is either changed in milestone 2 or removed in milestone 3.
  Rationale: Gustavo's ruling. This repository does not record what is deployed or scheduled.
  Date/Author: 2026-12-07, Gustavo.
- Decision: the Studio blast has no filter on a creator's tasks, and this plan asks the server for
  no list of creators.
  Rationale: the test was removed from the function on 2026-12-08 (pull request 36) for a reason
  that has nothing to do with the move: it was hiding most creators from Studio blasts. The first
  version of this plan kept the test alive by having the server supply the list.
  Date/Author: 2026-12-08, Gustavo.
- Decision: the blast's scan of creators moves to the server. The function sends the blast's
  criteria, receives its recipients a page at a time, and no longer opens `users`.
  Rationale: Gustavo's ruling. The server's database is where a creator's profile is kept first,
  and only the server knows how it combines with the Firebase record.
  Date/Author: 2026-12-08, Gustavo.
- Decision: this function's region comparison moves to the server unchanged, with its tests. The
  server's own, more forgiving region rule is not used for a blast.
  Rationale: Gustavo's ruling, so that moving the scan does not change who is emailed.
  Date/Author: 2026-12-08, Gustavo.
- Decision: a blast sends one invitation per email address. `listBlastRecipients` drops a
  recipient whose email, trimmed and in lower case, it has already kept; the server answers in
  order of creator id, so the lower id is the one emailed.
  Rationale: Gustavo's ruling. Two creator records can hold the same email, and today each gets
  its own copy of the invitation. The rule sits in this function because it holds the whole list
  before it sends.
  Date/Author: 2026-12-08, Gustavo.
- Decision: the blast counts each send's result on its own. A refused send is one failed email in
  the stored result and no longer fails the blast.
  Rationale: Gustavo's ruling. Today one refusal makes the function answer 500 and store nothing,
  although the other emails went out (`Surprises & Discoveries`). The sends still leave together,
  so a blast takes no longer. Sending them in groups of 100 was discussed and is not added.
  Date/Author: 2026-12-08, Gustavo.
- Decision: `updateCampaignCreatorSocials` and the legacy `processInstagramComments` are removed,
  in the cutover window: the deployed function, its schedule and its folder.
  Rationale: Gustavo confirmed the default. The first copies demographics onto each application's
  snapshot, and the move removes that snapshot: demographics are read from the creator record
  afterwards, so there is nothing left for it to write. The second does the work of
  `process-instagram-comments`, which milestone 2 changes.
  Date/Author: 2026-12-08, Gustavo.
- Initial decision, superseded by the 2026-12-09 follow-up: ship the task API adapter in the
  existing analytics JavaScript files.
  Rationale: the workspace rule is that an existing `.js` file stays `.js` and that conversion is
  its own task. The change needed here fits in the two files the function already has. No new `.js`
  file is created. If the edit turns out to need a new file, that file is TypeScript and the
  function has to gain a build step first, which is the moment to stop and ask.
  Date/Author: 2026-12-07, Gustavo.
- Decision: a function that cannot reach the server stops with an error and writes nothing.
  Rationale: the alternative is falling back to the Firebase records, which is exactly the silent
  stale read this plan removes. A blast that cannot get its recipients sends no email. Once its
  emails have gone out, a failed result write returns 500. The function makes no automatic
  retry. An operator checks delivery before repeating the blast because a second run can resend.
  Date/Author: 2026-12-07, Gustavo.

## Outcomes & Retrospective

The three function changes and deploy guards are in draft pull request 39. Campaign analytics
now uses the same TypeScript workspace and Node 22 build as the other modern functions. The new
workflows validate pull requests and deploy private dev and staging targets from their base
branches. Production promotion uses the existing dashboard and Scheduler endpoint. Local tests use
server doubles while the server routes are built. The operator checks and pre-rehearsal rollout
are pending. The pause and resume lists are ready for the server runbook.

The trace is done, and two rulings shaped the plan after it. The first, that
reads and writes both go through the server, made the plan simpler than its first draft: the
functions no longer care where their results are kept, so the question of where analytics and
comments live after the move left this repository altogether. The second, that every function is
treated as live, removed a milestone whose only purpose was to find out which ones were dead.
On 2026-12-08 a fix unrelated to the move removed the blast's test for the creator's task copy,
which took one read, one endpoint and one open decision out of this plan. Later the same day the
blast's scan of creators was brought in, the one piece of this plan that is not about a record
that moves.

## Context and Orientation

This repository holds Google Cloud Functions for Crafted's legacy stack. Each folder under
`functions/` is one function. Five packages use TypeScript, repository-wide checks and deployment
workflows. They are `creator-outreach`, `process-instagram-comments`, `refresh-instagram-rates`,
`refresh-tiktok-rates` and `refresh-all-campaign-analytics`. The remaining six use standalone
JavaScript packages. The trace below describes the original Firebase source at `23de82e`.

All of them talk to Firebase Realtime Database through the Admin SDK. Firebase is one large JSON
tree addressed by path. The records this plan is about live at these paths:

- An Amplify campaign is at `influencer_campaigns/{campaignId}`. Its tasks are nested at
  `tasks/{taskId}` under it, and under each task sit `proposals/{id}` (a creator's application) and
  `posts/{postId}` (a post the creator published). The same campaign is copied to
  `brands/{brandId}/influencer_campaigns/{campaignId}`, and each task to `influencer_tasks/{taskId}`
  and to `users/{uid}/influencer_tasks/{taskId}`.
- A Studio task is at `tasks/{taskId}`, and each creator on it holds a copy at
  `users/{uid}/creator_tasks/{taskId}`.

In this plan *derived data* means what a function computes and stores about a campaign, as opposed
to what a person entered: analytics totals, Instagram comments, the performance history of a post,
and the result of a creator blast. The *work list* is the set of posts a function has to process in
one run. The *cutover* is the maintenance window in which the server switches stores.

Five functions touch these records. The other six (`getBalancedUsers`, `loadUsers`,
`refreshTokens`, `updateInstagramDemographics`, `refresh-instagram-rates`, `refresh-tiktok-rates`)
name none of the paths above and are out of this plan.

`refreshAllCampaignAnalytics` (legacy JavaScript; called by a scheduler and by the brand dashboard
with `?campaign_id=`). `campaign.js` line 13 reads the `influencer_campaigns` root, ten campaigns at
a time, or one campaign by id. `utils.js` skips a campaign whose `status` is `completed` (line 28),
walks `campaign.tasks` and each task's `posts`, and reads from the campaign its `brand_id` and from
each post its `platform`, `media_id`, `creator_id`, `link` and `short_link`. It reads the creator's
tokens from `users/{uid}/creator_socials`. It reads earlier performance back in three places, always
from the campaign's nested copy: every stored entry for a post with no `media_id` (lines 94 to 99),
and the newest entry when a vendor call fails (lines 319 to 327 and 446 to 454). It writes a new
performance entry for the post to four places (`updateDatabaseWithPerformanceData`, lines 497 to
539), one history point to two places (`saveHistoricalPoint`, lines 547 to 561) and the running
totals to two places (`saveRealtimeAnalytics`, lines 570 to 580).

`process-instagram-comments` (modern TypeScript; scheduler, daily at 06:00 America/New_York).
`lib/comments.ts` line 193 pages the `influencer_campaigns` root a hundred at a time;
`function-handler.ts` line 24 reads one campaign when `campaign_id` is given. For each Instagram
post with a `media_id` it reads the creator's token and replaces
`influencer_campaigns/{campaignId}/instagram_comments/{postId}` (`lib/comments.ts` line 161).

`processInstagramComments` (legacy JavaScript). The same work as the function above, which replaces
it. `instagram.js` line 89 reads the root and line 72 writes the comments.

`creator-outreach` (modern TypeScript; called by the server when a brand sends a creator blast). It
does not read the task or campaign: the server sends what it needs in the request. It scans `users`
a hundred at a time (`lib/scanner.ts`, `scanCreators`), matching Studio creators on their shipping
address and Amplify creators on address, follower count and platform; since 2026-12-08 it reads
nothing that moves. For the email's text it also reads the brand's name and email and the admin
prices (`lib/email.ts`). It stores the result of the blast at `tasks/{taskId}/invites` for Studio, and at
`influencer_campaigns/{campaignId}/invites` and the brand's copy for Amplify (`function-handler.ts`
lines 20 to 26).

`updateCampaignCreatorSocials` (legacy JavaScript; no deployment or schedule recorded).
`instagram.js` reads the whole `influencer_campaigns` root in one call, walks every application, and
copies the creator's Instagram demographics onto it at `influencer_campaigns/{campaignId}/tasks/
{taskId}/proposals/{proposalId}/creator_socials/instagram/demographics`.

What does not move, and so does not change here: `users/{uid}/creator_socials`, where the tokens
and demographics live, and everything else under `users` apart from the two task copies. The one
exception is the blast's scan, which leaves this repository by Gustavo's ruling although `users`
does not move.

## Plan of Work

### Milestone 1, the schedules

Every function is treated as live, so this milestone does not ask whether something runs. It
collects names. On the cutover night every schedule that calls one of the five functions has to be
paused, and nobody can pause a job they cannot name. The README also records that two dev-hosted
functions write to production, so the dev and staging projects are listed as well as production.

The milestone is read-only and needs a person with access to the Google Cloud projects; an agent
does not run it, and nobody invokes a function to find out what it does. For each hosting project
list the deployed functions and the scheduler jobs with the commands in `Concrete Steps`, and for
each of the five functions write down the scheduler job that calls it, its schedule and state, and
the Firebase project its configuration points at (the `PRODEV` module's `databaseURL` for a legacy
function, `NODE_ENV` for a modern one). The result is a table in `Artifacts and Notes`.

### Milestone 2, through the server

The server exposes the endpoints described in the linked contract. They work on Firebase before the cutover and on Postgres after it, and behave
the same, so this milestone ships whenever it is ready and nothing in this repository changes on
the cutover night.

In `functions/process-instagram-comments`, add `lib/taskClient.ts`: a typed client with two calls,
one that lists the posts to process and follows `next_cursor` to the end, and one that stores the
comments of a post. `lib/comments.ts` takes its posts from the first where `syncAll` pages the root
today (line 193) and sends the comments through the second where it writes them today (line 161).
`function-handler.ts` passes `campaign_id` through where it reads one campaign today (line 24); an
unknown campaign stays a 404. The token read is untouched.

The initial analytics adapter asked the server for rows and rebuilt the campaign, task and post
grouping used by the analytics calculations. It took earlier performance from the row and
awaited an append for a performance entry and history point and a merge for realtime totals.
The follow-up ports that adapter to the TypeScript workspace, including the brand dashboard
GET with `campaign_id` and its CORS behavior. Awaited writes can lengthen a run, so the operator
checks runtime on dev with a campaign that has many posts.

In `functions/creator-outreach`, add `lib/taskClient.ts` with two calls. The first asks the server
for the blast's recipients, passing the criteria the request carries and following `next_cursor`
to the end, and keeps one recipient per email address, the first it was given; a test hands it
two pages that repeat an address in different case and expects one recipient.
`function-handler.ts` calls it where it calls `scanCreators` today. `lib/scanner.ts`
and its tests are deleted: the scan, both matchers and the region comparison now live in the
server, the comparison exactly as it is written here. `lib/email.ts` takes
each recipient's `name` and the two suggested rates from what the server returned, where it digs
them out of `shipping_details` and `creator_socials` today; its reads of the brand and of the
admin prices are untouched. The second call sends the blast's result to the server, from
`storeResults`, where it writes one Firebase path for Studio and two for Amplify today.

This function's work is done in two parts, because the server's endpoints arrive in two parts.
The first part needs only the recipients endpoint, which reads creators and does not wait for
the server's seam: recipients from the server, one invitation per address, `lib/scanner.ts`
deleted, and the change to how `lib/email.ts` waits, below. In that part `storeResults` still
writes Firebase as it does today. The second part uses server doubles until the task endpoints are deployed to dev.
Both the recipients and task endpoints must be live before this combined PR merges.

`lib/email.ts` also changes how it waits for SendGrid. Today both senders pass the whole array to
`sgMail.send(personalizations, true)` (lines 157 and 210), which fails as one if any message is
refused. After this change each message gets its own `sgMail.send` call, all started together as
today, and the function waits for every one to settle with `Promise.allSettled`. `extractResults`
takes the settled list: a send that answered 202 is counted as sent, and any other answer and
any refusal is counted as failed; message ids come from the sends that answered. The stored
result keeps its shape, `{ messages, sent, failed }`, and is stored whatever the counts are. When
at least one send was refused the function reports one event to Sentry carrying the two counts
and the refusals' status codes, and no address. A blast takes no longer, because the sends still
leave together; sending them in groups is not part of this change.

Each of the three gains two settings: `SERVER_API_URL`, the base address of the server for that
environment, and `TASK_INTERNAL_SECRET`. Each modern workflow reads the variable and secret from its matching GitHub Environment.
The analytics deployment also reads the Bitly token and validates the Firebase key against
the intended data project. The README covers the operator setup.

### Milestone 2 follow-up, modernize analytics packaging and delivery

Use `functions/refresh-all-campaign-analytics` as the Node 22, strict TypeScript npm workspace
and register `refresh-all-campaign-analytics` as the HTTP entry point. The TypeScript handler
identifier stays `refreshAllCampaignAnalytics`. The workspace follows the Nx, Biome, Vitest
and standalone buildpack flow of `process-instagram-comments`. Split the handler and analytics, the task API client,
the social API calls and environment-specific Firebase initialization into typed modules under
that folder. Carry equivalent tests into the workspace and remove the superseded JavaScript
files and their entries in the shared legacy harness.

Add a deploy action and workflows for quality checks, a compiled cold-start probe using a
local CORS preflight, and a buildpack preview. Dev and staging deploy to `refresh-all-campaign-analytics-dev` and
`refresh-all-campaign-analytics-staging` on their corresponding base updates. Production is an approved promotion to the
existing `refreshAllCampaignAnalytics` name, preserving its dashboard URL and Scheduler target.
The workflows have no Scheduler commands. Use the hosting project and region variables and
matching Firebase key, task API settings and Bitly secret for each environment. Record the
operator gates, timing check and rollback instructions in the README. The current server
endpoint and dev timing gates still apply.

### Milestone 3, remove the two legacy functions

In the cutover window, while every schedule is paused, a person deletes the deployed
`updateCampaignCreatorSocials` and `processInstagramComments` and their scheduler jobs in every
project milestone 1 found them in. The folders `functions/updateCampaignCreatorSocials` and
`functions/processInstagramComments` are deleted from the repository in a change that merges the
same day, with their rows in the README. After it, a search of `functions/` for the records' paths
finds nothing.

They are removed in the window and not before it, because both are treated as live: until the
server switches stores, what they write is still read.

### Milestone 4, the cutover night

From milestone 1's table write two lists for the server plan's runbook: the scheduler jobs to pause
in its step 17, by project and name, and the ones to switch back on in its step 20. The second list
is the first without the two jobs milestone 3 deletes. Pausing and resuming are done by a person. A
deploy never changes a scheduler job's state, which the README states and the workflows enforce.

## Concrete Steps

All commands run from the worktree root unless a directory is given.

Milestone 1, by a person with access, once per hosting project. The variables are the ones the
README's *Inspect and deploy* section uses.

    gcloud functions list --project="$SOCIAL_PROJECT" --format='table(name,state,updateTime)'
    gcloud scheduler jobs list --project="$SOCIAL_PROJECT" --location="$SOCIAL_SCHEDULER_LOCATION" \
      --format='table(name,schedule,timeZone,httpTarget.uri,state,lastAttemptTime)'

The checks for milestone 2. The root scripts cover the modern functions:

    npm run check:ci
    npm run typecheck
    npm run test:ci
    npm run build

The root scripts include the modern analytics workspace. For legacy functions still covered by
the shared harness:

    node --experimental-strip-types --test __tests__/legacySocialFunctions.test.ts

The search that milestones 2 and 3 are measured by:

    grep -rnE "influencer_campaigns|influencer_tasks|brand_tasks|creator_tasks|\`tasks/" functions \
      --include='*.js' --include='*.ts' --exclude-dir=node_modules --exclude-dir=dist

and, for the blast's scan:

    grep -rn 'ref("users")' functions/creator-outreach --include='*.ts' \
      --exclude-dir=node_modules --exclude-dir=dist

For pre-deploy checks, run the local handlers with the server, Firebase and social APIs mocked.
Once the task endpoints are available, the operator can benchmark analytics in a local
or dedicated dev-targeted instance with verified dev-only settings, using a large campaign.
Time the campaign GET and scheduled batch shapes, record the post count and write count,
and compare the slowest run with the deployed timeout before approving rollout.
The existing dev-hosted legacy function targets production and is excluded.

## Validation and Acceptance

Milestone 1 is accepted when the table has a row for each of the five functions in each project.

Milestone 2 is accepted in three steps. Hosted checks are operator work. First, the search above finds the records' paths only in
the two folders milestone 3 removes, and in tests, and the search for the blast's scan finds
nothing. Second, before the staging server runs on
Postgres: a run for one dev campaign reports the same `postsProcessed` as the same run on the
previous revision and leaves the same values stored, and new unit tests pass that fail on the
previous revision. They cover a list that spans two pages, an unknown campaign answering 404, a
server that cannot be reached leaving nothing stored, and for the blast: recipients taken from two pages of
the server's answer, no email sent when the server cannot be reached, a result that goes to
the server and to no Firebase path, and a blast in which one send is refused, which stores a
result with one failed email and answers 200. Third, after the staging server runs on Postgres: a
campaign created on staging
after the load, with one submitted post, gets its totals from a call to the analytics function with
its id, where the previous revision answers 404.

Milestone 3 is accepted when `gcloud functions list` shows neither function in any project, the
search above finds nothing outside tests, and the root checks pass.

Milestone 4 is accepted when both lists are in the server plan's runbook.

## Idempotence and Recovery

A comments run replaces the stored comments for a post. Each analytics run appends performance
and history and merges realtime totals. Retrying an analytics run can add another entry. A blast
whose result write failed may already have sent invitations. Confirm delivery before a repeat. Going back from milestone 2 is a
redeploy of the previous revision, which reads and writes Firebase directly again; that is safe at
any time before the cutover and wrong after it, when the previous revision would see only frozen
records. If the cutover itself is rolled back, the functions need no rollback: the previous server
release serves the same endpoints from Firebase. Milestone 3's deletions are not undone by a
rollback either; if one is needed, the two functions are redeployed from the commit before their
folders were removed. If the server's secret is rotated, the functions answer with an error and
store nothing until theirs is updated.

## Artifacts and Notes

Revision 11 handoff verification on 2026-12-09. Both compiled post clients accepted the
confirmed post envelope using a local fetch double. The probe covered two pages, an
empty campaign and an unknown campaign returning 404. The four functions workspace
gates succeeded with Nx reusing their matching outputs. The runtime source and lockfile
are identical to the naming commit. Hosted endpoint verification remains pending.

The naming change is commit `a792709` in draft PR 39. All four local gates passed
(`npm run check:ci` 1.856 s, `npm run typecheck` 3.157 s, `npm run test:ci` 3.573 s,
`npm run build` 4.154 s), with 288 tests in 23 files. Standalone install and build took
5.152 s. The compiled localhost CORS preflight returned 204 in 1.970 s with the registered
target `refresh-all-campaign-analytics`. Deployment doubles verify the exact existing
production name and both new nonproduction names with the renamed source and entry point.
The root lock diff changes only the workspace path. Both analytics GitHub runs passed
quality, cold-start smoke and the buildpack preview on `a792709`. All deployment jobs
were skipped on the feature branch and draft PR.

The analytics modernization is commit `d156e72` in draft PR 39. On Node 22.22.0 and npm 10.9.4,
the five-workspace checks passed on 2026-12-09. `npm run check:ci` took 2.180 s,
`npm run typecheck` 5.886 s, `npm run test:ci` 6.189 s and `npm run build` 4.832 s.
Vitest passed 287 tests in 23 files, including 43 analytics tests. The remaining seven cases
in the shared legacy harness passed. Standalone `npm ci` installed 386 packages in 5 s and
`npm run gcp-build` passed in 1.878 s. The compiled local preflight returned HTTP 204 in
1.692 s with a synthetic Firebase key. The deployment action tests used a gcloud stub. Both GitHub runs for the draft passed quality,
cold start and the Google Node 22 buildpack preview. The analytics previews took 1m03s and
1m05s. GitHub skipped all deploy jobs on the feature branch and draft PR.
The integrated review rechecked older performance metadata, omitted nullable post fields
and the production traffic promotion and rollback paths.

The first complete milestone 2 adapter is commit `29bbf30` on draft pull request 39. On 2026-12-09,
Node 22.22.0 and npm 10.9.4 with the worktree's independent install, the modern workspace
checks against local doubles exited 0. The commands and measured durations were
`npm run check:ci` 3.237 s, `npm run typecheck` 3.880 s, `npm run test:ci` 3.733 s
(244 tests in 18 files), and `npm run build` 6.741 s. Both legacy syntax checks exited 0.
The legacy node test command covered 13 tests in 0.360 s with both
`__tests__/legacySocialFunctions.test.ts` and
`functions/refreshAllCampaignAnalytics/__tests__/utils.test.ts`. Workflow YAML and shell
syntax plus 12 synthetic guard and serialization cases passed. The PR's quality,
cold-start smoke and build-preview jobs passed. Deployment jobs were skipped.

A combined technical review checked both implementation streams. The fixes on this branch
restored URL inference when a legacy Instagram post has a null platform and clarified
recovery when invitations were sent before a failed result write. Both were rechecked locally.
Hosted function checks and an elapsed-time measurement on dev-only data remain operator work.

The trace of 2026-12-07 at `23de82e`, counting the files in each function folder (tests excluded)
that name one of the paths in `Context and Orientation`:

    creator-outreach 2    process-instagram-comments 2    processInstagramComments 1
    refreshAllCampaignAnalytics 2    updateCampaignCreatorSocials 1
    getBalancedUsers 0    loadUsers 0    refreshTokens 0    updateInstagramDemographics 0
    refresh-instagram-rates 0    refresh-tiktok-rates 0

At `2788a2f` the count for `creator-outreach` is 1: `lib/scanner.ts` no longer names a path, and
`function-handler.ts` still writes the blast's result.

Milestone 1, the list of 2026-12-09. Every function is hosted in the project `crafted-dev-v1`,
region `us-central1`, all second generation. `crafted-v1` hosts one function, `loadUsers`, and no
scheduler job; `crafted-staging-v1` has the Cloud Functions API switched off. The functions that
touch the records that move, the job that calls each, and when each was last called:

    function                             data it targets    scheduler job, schedule, state                 last call
    process-instagram-comments-prod      prod (NODE_ENV)    process-instagram-comments-prod, daily 06:00   daily
                                                            America/New_York, ENABLED
    process-instagram-comments-staging   staging            process-instagram-comments-staging, same,      daily
                                                            ENABLED
    process-instagram-comments-dev       dev                process-instagram-comments-dev, same, ENABLED  daily
    refreshAllCampaignAnalytics          production, by     refreshAllCamapaignAnalytics (the job's own    2026-12-09
                                         its PRODEV module  spelling), daily 10:00 America/New_York,
                                                            ENABLED; the brand dashboard also calls it
    creator-outreach-prod                prod (NODE_ENV)    none; called by the server                     2026-12-08
    creator-outreach-staging, -dev       staging, dev       none; called by the server                     not checked
    processInstagramComments (legacy)    production         none                                           2026-11-11
    updateCampaignCreatorSocials         -                  not deployed in any project                    -

Other jobs in the same project, which do not touch these records: `refresh-instagram-rates-prod`
and `refresh-tiktok-rates-prod` (monthly, ENABLED; their dev and staging twins are PAUSED),
`updateInstagramDemographics` (daily 05:00) and `RefreshTikTokTokens` (daily 08:00). One job calls
no function: `processTrafficClicks`, daily 23:59 America/New_York, posts to the production
server's `/api/campaigns/influencer/processTrafficClicks`; it is the server plan's to pause.
Deployed and not called in the last 30 days: `studioOutreach`, `getBalancedUsers`,
`loadusers-prod`. "Last call" is the newest request in the hosting project's request logs within
30 days, read as a timestamp only.

For the cutover night, pause `process-instagram-comments-prod`,
`refreshAllCamapaignAnalytics` and `processTrafficClicks` in step 17. Restore the paused writers in
step 20 when the server runbook permits it. All three jobs are in `crafted-dev-v1`, `us-central1`. For the staging rehearsal: `process-instagram-comments-staging`.

Check evidence for the first part of milestone 2 (pull request 39, branch
`feature/outreach-server-recipients`, head `e94c565`, base `dev` at `2788a2f`), 2026-12-08, Node
22.22.0, Nx 22.7.7, on a worktree with its own `npm ci`. From the root: `npm run check:ci` exit 0
in 3.4 s; `npm run typecheck` exit 0 in 3.6 s; `npm run test:ci` exit 0 in 3.9 s, with
`creator-outreach` at 5 test files and 70 tests; `npm run build` exit 0 in 7.0 s. The commit
hooks ran lint-staged, the tests of all four workspaces (228 tests) and commitlint. The pull
request's workflow passed `quality`, `cold-start-smoke` and `build-preview`; the deploy jobs do
not run on a pull request. The compiled function boots without the two new settings. Three
deliberate breaks were each caught by a test and restored: no trim and lower-case on the email,
`Promise.all` in place of `Promise.allSettled`, and no guard against a repeated cursor.

What the build settled that this plan had left open. `SERVER_API_URL` is a GitHub Environment
variable and `TASK_INTERNAL_SECRET` an Environment secret. The three deploy jobs stop when either
is missing, so a function that would fail every blast is never shipped; until both are set in an
environment its deploy job fails. The Sentry event for refused sends also carries the product,
the brand id and the task or campaign id, and no address. The function's 200 answer lists the
recipients in the server's shape. A page whose rate is not a number is rejected whole, and each
request to the server times out after 30 seconds with no retry.

## Interfaces and Dependencies

The functions implement C3/C4 from the linked authority. The post-list clients already read
the server-confirmed `rows` and `next_cursor` fields and follow the existing 404 behavior.
The seven task endpoints are being built. The recipients endpoint is merged into
`master-dev` and still needs dev deployment verification.

At the end of milestone 2 these exist in this repository:

    functions/process-instagram-comments/lib/taskClient.ts
      export const listAmplifyPosts = (options: { campaignId?: string }): Promise<AmplifyPostRow[]>
      export const storeInstagramComments = (post: PostRef, comments: unknown[]): Promise<void>

    functions/creator-outreach/lib/taskClient.ts
      export const listBlastRecipients = (request: OutreachRequest): Promise<BlastRecipient[]>
      export const storeBlastResult = (request: OutreachRequest, result: BlastResults): Promise<void>

and `functions/creator-outreach/lib/scanner.ts` no longer exists. In `lib/email.ts`,
`extractResults` takes the settled sends and returns the same `BlastResults`:

    export const extractResults = (
        settled: PromiseSettledResult<[SendGridResponse, unknown]>[],
    ): BlastResults

Each modern function is its own package, so the small client is written in each and not shared.

## The cross-repo contract

[Authoritative contract](https://github.com/Crafted-Corp/crafted_web_api/blob/master-dev/.agent/exec-plans/campaigns-rtdb-to-supabase.md#the-cross-repo-contract).
This plan follows C3, C4 and C6 and the server owner's 2026-12-09 decisions for revision 11.
At `e90e036c` the server document still shows revision 10.

## Non-Goals

The functions are not given a database connection or a Supabase key. The two functions scheduled for removal keep their existing packaging until that work. What a function computes does not
change, and none of that logic moves to the server, with two exceptions by Gustavo's rulings:
the blast's scan and matching of creators moves to the server, and the blast counts each send's
result on its own. Sending in groups is not added. The token, demographics and rate functions are not
touched, and their reads under `users` stay direct. The blast's reads of the brand's name and
email and of the admin prices stay direct too. The public,
unauthenticated call the browser makes to the analytics function is left as it is; hardening it is
a separate piece of work, and this plan does not make it worse. No function is invoked against
production to learn what it does.

## Revision note 1 — 2026-12-07, Gustavo

First version, written with the server plan's revision note 3, when the move's scope was widened
from the server to every reader and writer of the records.

## Revision note 2 — 2026-12-07, Gustavo

Rewritten for two rulings from Gustavo. Every read and write of these records goes through the
server, where the first version sent only the work list through it and left the writes on
Firebase: milestone 2 now covers the writes and the three re-reads of earlier performance, the
milestone that trimmed the extra copies is gone (the server does that), and `Interfaces and
Dependencies` lists six write endpoints. Every function is treated as running in production:
milestone 1 no longer asks what runs and only collects schedule names, and the two legacy functions
are removed in the window by a milestone of their own. `Surprises & Discoveries` gains what the
Studio blast's test really means and that the analytics function does not wait for its writes.

## Revision note 3 — 2026-12-08, Gustavo

Brought up to date with `dev` at `2788a2f` and with two answers from Gustavo. A fix merged that
day removed the Studio blast's test for the creator's task copy, so `creator-outreach` no longer
reads anything that moves: milestone 2 for that function is now only storing the blast's result
through the server, the read endpoint for Studio creators is gone from `Interfaces and
Dependencies`, and the open decision about the test is closed. The removal of the two legacy
functions was confirmed and moved from the blocking decisions to the settled ones. `Progress`,
`Surprises & Discoveries`, `Outcomes & Retrospective`, `Context and Orientation`, `Validation and
Acceptance` and `Artifacts and Notes` follow. The contract this plan relies on is at revision 3.

## Revision note 4 — 2026-12-08, Gustavo

Scope added by Gustavo: the creator blast's scan of creators moves to the server, because a
creator's profile is kept in the server's database first and the function was reading the
Firebase copy. Milestone 2 for `creator-outreach` now replaces `scanCreators` with a call for
recipients and deletes `lib/scanner.ts`. `Purpose`, `Progress`, `Surprises & Discoveries` (one
observation, which also records that the function's region rule is stricter than the server's),
the `Decision Log` (one settled decision, one open one signed in the server plan), `Outcomes &
Retrospective`, `Context and Orientation`, `Concrete Steps`, `Validation and Acceptance`,
`Interfaces and Dependencies` and `Non-Goals` follow. The contract this plan relies on is at
revision 4.

## Revision note 5 — 2026-12-08, Gustavo

The contract this plan relies on is at revision 5, which changed one sentence of C4 about where
the server reads a blast's recipients from. The endpoint this function calls is the same, so only
`Progress` and the revision cited were updated. A fast-follow will move creator social accounts
to the server's database; when it does, the server stops reading Firebase for a blast and this
function is not touched.

## Revision note 6 — 2026-12-08, Gustavo

Gustavo ruled that the blast keeps this function's exact region comparison, carried into the
server unchanged. The open decision in the `Decision Log` became a settled one, and milestone 2
says the comparison moves as written. The fast-follow that moves creator social accounts is
ticket 391 in the team's tracker. The contract did not change.

## Revision note 7 — 2026-12-08, Gustavo

Two rulings from Gustavo, recorded in the server plan's contract at revision 8. The blast's
recipients are asked for at `/api/internal/outreach/recipients`, where earlier revisions had
`blast-recipients` under `/api/internal/tasks/`; the header and the secret are the same. And a
blast sends one invitation per email address: `listBlastRecipients` keeps the first recipient it
was given for an address, compared trimmed and in lower case. `Decision Log`, milestone 2,
`Interfaces and Dependencies`, the cited revision and `Progress` changed. A third ruling changes
nothing here: a creator who is also a brand or admin account is invited like any other.

Later the same night Gustavo added one change to this function that is not about where records
live: the blast counts each send's result on its own, where one refused email fails the whole
blast today. It is in `Surprises & Discoveries`, the `Decision Log`, milestone 2, `Validation and
Acceptance`, `Interfaces and Dependencies` and `Non-Goals`. Sending in groups of 100 was discussed
and not added.

## Revision note 8 — 2026-12-08, Gustavo

A wording correction under `Blocking decisions`, following the server plan's revision note 13: the
creator in question is one whose Firebase record was deleted, by a direct call or by hand. No
screen offers that delete. Nothing else changed.

## Revision note 9 — 2026-12-08, Gustavo

Gustavo started the implementation of one part of this plan. Milestone 2 for `creator-outreach`
is now done in two parts: the first needs only the server's recipients endpoint and is being
built on a branch of its own, and the second, the result stored through the server, waits for the
server's task endpoints. The authorization state, `Blocking decisions`, milestone 2, the cited
contract revision (9, which pins the request's types and changes no rule) and `Progress` changed.

## Revision note 10 — 2026-12-08, Gustavo

The first part of milestone 2 for `creator-outreach` is built and open as draft pull request 39.
`Progress` records it and adds the operator step that has to happen before it merges.
`Artifacts and Notes` has the check evidence and the choices the build settled: which setting is
a variable and which a secret, the deploy jobs' guard, what the Sentry event carries. Nothing
else changed.

## Revision note 11 — 2026-12-09, Gustavo

Milestone 1 is done. Gustavo set up `gcloud` access, and the deployed functions and scheduler jobs
of the three Crafted projects were listed, read-only. `Artifacts and Notes` has the table and the
two lists milestone 4 asks for; `Surprises & Discoveries` has what the listing changed: one of
the two functions to remove is not deployed anywhere and the other has had no caller since
2026-11-11, a function named `studioOutreach` is deployed that this repository does not hold, and
every environment's functions and jobs live in the dev project. `Progress` marks milestone 1 and
the lists of milestone 4.

## Revision note 12 — 2026-12-09, Codex

Updated authorization, progress, the cutover schedule list and the contract citation. Contract revision 10 changes no function call.

## Revision note 13 — 2026-12-09, Codex

Recorded the C3 zero-post analytics parity gap in Surprises & Discoveries. The dashboard
response can be preserved under revision 10. Reinstating the old zero writes needs a
server agreement on what to return for a campaign that has tasks but no submitted posts.

## Revision note 14 — 2026-12-09, Codex

Recorded the implementation and verification of the three functions on draft PR 39. Progress,
the recovery instructions and the remaining operator gates now reflect the awaited writes and
pre-rehearsal rollout. The authority link points directly to the server plan's contract section.

## Revision note 15 — 2026-12-09, Codex

Gustavo authorized modernizing campaign analytics and setting up its CI/CD. The follow-up
milestone on draft PR 39 covers the standalone TypeScript build and the environment workflows.
The production entry point and existing Scheduler job are kept for their current callers.

## Revision note 16 — 2026-12-09, Codex

Reconciled the live plan with the validated Node 22 and TypeScript modernization on draft PR 39.
Recorded packaging and cold-start evidence, the measured legacy aggregation behavior and the
remaining environment, endpoint and timing gates. The README records the operator promotion and
recovery steps.

## Revision note 17 — 2026-12-09, Codex

Gustavo approved the repository's kebab-case naming for the analytics source folder and entry
point. The proposed dev and staging names use that spelling with their environment suffixes.
The existing production name stays in place for the dashboard and Scheduler. Local check and
standalone build evidence is in Artifacts and Notes.

## Revision note 18 — 2026-12-09, Codex

Recorded the confirmed posts page and the decision to skip writes for an existing zero-post
campaign. Updated the rollout status for recipients PR 567 and the seven task endpoints.
The plan's follow-up goes on PR 39 after plan PR 38 merged.
