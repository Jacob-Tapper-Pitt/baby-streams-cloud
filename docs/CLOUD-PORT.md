# Cloud port: plan and progress

What to build is defined by RFC 0001 and the AWS plan (`docs/AWS-PLAN.md`). This file is the work list. In a new session: read this, then continue from the first unchecked item. The sandbox resets between sessions, so the repository is saved as `baby-streams-cloud.zip` at the end of every session.

## Order of work

1. **Port the code to 100%** (phases A–H). No AWS account needed; everything runs against local stand-ins.
2. **Build the AWS infrastructure** in Terraform (`infra/`).
3. **Deploy through GitHub Actions**: a push to `main` deploys; a manual workflow tears everything down.
4. **Test on real devices and fix.**

## Ground rules

- Cloud only: no laptop mode, no deployment switch, no fallbacks to laptop services. Removed features are deleted, not disabled.
- Modes: **Cinema, Play, Learn**. Removed: Music, Karaoke, Explore (and Explore Duel in Play), internet radio, YouTube, Jellyfin, OBS, local music, intro detection, smooth copies (replaced by MediaConvert).
- Every AWS call goes through `lib/aws/` (one small wrapper per service), so the logic is tested with in-memory fakes (`tests/fixtures/fakeaws/`). The real SDK runs in production, in CI and in the local compose stack. (The build sandbox has no network, so the SDK can't be installed there.)
- Keep existing method names where callers are many, so replacements don't ripple.
- `npm test` stays green after every step. The llm-proxy (Python) is tested with the standard library's `unittest`.
- Chat text is never stored or logged (D-07). The llm-proxy logs token counts only.
- No background clean-up of media (professor's review): voice clips and photos are kept.

## Changed by the AWS free plan (session 11)

AWS's list for new accounts (docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html): **MediaConvert** isn't available without "advanced" account features; **Transcribe** and **Translate** are paid-plan only. So, as built:
- The worker converts uploads with ffmpeg (`lib/media/convert.js`: up to 720p H.264, fMP4 HLS, every audio language as a rendition, text subtitles extracted, a poster), in AWS (Step Functions: Parse → Convert on the worker with a task token → Register) and locally (`localconvert`). MediaConvert, the Build step and the separate Probe step are gone.
- `TRANSLATE_ENABLED=1` / `TRANSCRIBE_ENABLED=1` switch Amazon Translate (the backup translator) and Amazon Transcribe (subtitles from speech, voice-message words) on, for a paid-plan account. Off: our own model translates alone; subtitles from speech are off.
- The RFC's services table needs: MediaConvert → "ECS worker (ffmpeg)"; Transcribe/Translate as optional.

## Phase A: fork and strip

- [x] A1. Laptop operations deleted: `*.sh`, `Caddyfile`, every `docker-compose*.yml`, `scripts/add-video.js`, `scripts/compose-files.sh`, `scripts/lib/`, `music/`, `videos/`, `data/`.
- [x] A2. Removed modules deleted, with their tests and fixtures: `lib/explore/`, `lib/radio/`, `lib/youtube/`, `lib/music*.js`, `lib/karaoke-takes.js`, `lib/vocal-*.js`, `lib/viz-*.js`, `lib/providers/jellyfin.js`, `lib/intro-detect*.js`, `lib/prepare.js`, `lib/addresses.js`, `lib/play/games/duel.js`.
- [x] A3. Their code removed from `realtime.js`, `app.js`, `rooms.js` (modes: cinema, play, learn), `status.js`.
- [x] A3b. `library.js` rewritten for the cloud: uploads (`lib/catalog.js`, ids `up-…`), links, screen shares; series from file names, per owner. (Part of D3 done early.)
- [x] A4. New `server.js` wiring without the removed features (still on the old storage until phase B); `lib/origin.js` replaces `addresses.js` (a fixed `PUBLIC_ORIGIN`).
- [x] A5. Tests updated: fixtures from `MemoryCatalog`; removed: the local-file video route, Jellyfin transcoding (MediaConvert's ladder replaces it), intro detection, the old uploads, the Whisper service test (Transcribe replaces it, E5). 165/165 pass.
- [x] A6. Browser: the dropped modes' scripts deleted (music, music-audio, karaoke, karaoke-score, explore, explore-places, explore-trips, map-view, play-duel, radio-sync) and removed from `player.html`; `modes.js` lists cinema, play, learn. (`pitch.js` stays: Learn's tones use it.)
- [x] A6b. The watch page: the Music/Karaoke/Explore mode tabs, their stages and panels, the Music bar, Play's Explore Duel, the library's YouTube source and OBS streaming removed (markup, `player.js`/`play.js` code, 441 CSS rules); a static check finds no script asking for a missing element.
- [x] A6c. The interface redone for the cloud: one palette (`base.css` tokens: night indigo, lamp yellow, airmail red and blue); the start page rebuilt around the airmail invite (both clocks on its postmark), upload states in the library; light pages map the shared tokens to paper.
- [x] A6d. Documents: `docs/SPEC.md` (this edition), `README.md`, `docs/AWS-PLAN.md`, `docs/rfc-0001.docx`; the laptop version's in `docs/laptop/` (history).
- [x] A7. `npm test` green (165/165); the server boots.
- Leftovers for later phases: `MusicLog`'s music methods (B4 renames it `RoomKV` and drops them); the Translation, Jobs and Resources status cards' laptop wording (E); `/api/check/start`'s sample title per tenant (C3).

## Phase B: storage on DynamoDB and S3

- [x] B1. `lib/aws/` (config, dynamo, s3, services: sqs, secrets, cognito, polly, translate, transcribe, metrics; index). The SDK loads on first use. Tenant id = the owner's Cognito `sub`. Was: `dynamo.js`, `s3.js` (incl. presigned GET/PUT and multipart), `sqs.js`, `secrets.js`, `cognito.js`, `polly.js`, `translate.js`, `transcribe.js`, `metrics.js` (CloudWatch EMF log lines). Config from environment only.
- [x] B2. In-memory fakes with the same interface (`tests/fixtures/fakeaws/`); `tests/aws-contract.test.js` runs the same checks on the fakes (and on the local stack with `AWS_CONTRACT=1`, H2). AWS SDK v3 packages and `aws-jwt-verify` added to `package.json`.
- [x] B3. `lib/store/app-table.js`: the `bs-app` table mirrored in memory. Start-up loads every partition listed in the `INDEX` partition (no scans); reads are synchronous; writes are coalesced (250 ms), batched, retried with backoff, flushed on SIGTERM; values over 300 KB are split into chunks (only changed chunks rewritten). The server listens only after loading. Core is the only writer except the pipeline's register step, which then asks core to `reload(pk)`. Tests: `tests/app-table.test.js`.
- [x] B4. Ported to the table: `RoomStore` (`ROOM#<id>/META`; sweeping a temporary room deletes its partition), `History` (`HIST#`), `Watchlist` (`WL#`), `HiddenTitles` and `Plans` (key–value), `ReportStore` (`REPORT#…`, newest 10), `TitleCache` (`TITLECACHE`), the sign-in sessions until Cognito (`AUTH/SESSION#`), and the key–value store (`MusicLog` → `RoomKV`, music methods removed; `KV#<name>[#role]`). Learn's decks and Play's gallery use the chunked values (several items when big) rather than one item per card; the RFC's data model line should say "split across several items".
- [x] B5a. `lib/store/blobs.js` (media-bucket files written in the background, flushed on SIGTERM). `SubtitleStore`: metadata at `TITLE#<videoId>/SUB#<trackId>` (sync `list`, `find`), cues in `subs/<videoId>/<trackId>.json` (+ `.orig` for ASS), read with `await get(trackId)`, most recent 60 tracks kept in memory.
- [x] B5b. `LinkStore` on the table (`LINKS/<id>`; C3 scopes it per owner). `VoiceStore`: files in `voice/<room>/` and `photos/<room>/`, entries at `ROOM#<id>/VOICE#…|PHOTO#…`, served through core with ranges; no automatic deleting (professor's review). Learn's TTS cache moves with Polly (E5). Phase B done.
- [x] B6. `lib/db.js` and SQLite deleted (B5 still to do: subtitles, links, voice and photos to S3).

## Phase C: identity and tenancy

- [x] C1. Cognito sign-in through core: `/api/auth/signup`, `confirm`, `login` (ID, access and refresh tokens), `refresh`, `logout` (global sign-out), `me`; Cognito's errors mapped to 400/401/403/409/429. `lib/auth.js` (passwords, sessions, lockout) deleted; Cognito does lockout.
- [x] C2. `lib/identity.js`: the owner from API Gateway's `X-BS-Tenant`/`X-BS-Email` (only with `X-BS-Origin-Verify` = `ORIGIN_VERIFY_SECRET`), else a Bearer ID token checked here (aws-jwt-verify with the pool's keys fetched at start; dev tokens from `lib/jwt-dev.js` with `AUTH_DEV_SECRET` locally and in tests). Synchronous checks.
- [x] C3. `lib/tenants.js`: tenant id = the owner's Cognito `sub`; `TENANT#<sub>/PROFILE`; the permanent room made on first sign-in (`rooms.ensurePermanent(tenantId)`). Rooms carry `tenantId`; links too; `library.tenantOf(id)`. A room plays only its owner's titles (`describeFor` in realtime, `ownedTitle`/`ownedRoom`/`subtitleActor` in app); another owner's title looks unknown (404). Status page per owner.
- [x] C4. `lambda/authorizer/` (REQUEST authorizer): a Cognito ID token or a room's host/guest token (reads `ROOM#<id>/META`); allows the whole API for that caller, context `{ tenantId, email, role, roomId }` for the X-BS-* headers. For routes an owner *or* a room member may call; owner-only routes use API Gateway's Cognito authorizer; public ones none. Its token check is tested against core's.
- [x] C5. Cross-tenant test (`tests/api.test.js`, "tenants: one owner can reach nothing of another’s"): titles, rooms, room creation, subtitles (owner, room host token, media token), links, status. Phase C done.

## Phase D: media

- [x] D1. `lib/uploads.js`: S3 multipart from the browser (16 MB parts, up to 160 GB), part URLs in batches of 100, resume from `ListParts`, complete (the title becomes `processing`; S3's event starts the pipeline), abort. Routes `/api/uploads…` (owner only). The bucket's CORS must expose `ETag` (infra).
- [x] D2. `pipeline/state-machine.asl.json` (Terraform templatefile): Parse → Probe (SQS + waitForTaskToken: the worker runs ffprobe through a presigned URL, `lib/media/probe-job.js`, and extracts text subtitles to `uploads/<t>/<id>/subtitles/`) → Build → MediaConvert `createJob.sync` → Register; any failure → Failed (title marked failed). `lambda/pipeline/` (parse, build, register, fail): CMAF HLS at `media/<t>/<id>/master.m3u8` — 1080p (if the source has it) and 540p H.264, GOP 2 s, 4 s segments, one AAC rendition per audio track with its language, a poster (`poster.0000001.jpg`). Register writes `TITLE#<id>/META` and calls core's internal route. `lib/aws` has `sfn` (task success/failure). The EventBridge rule must match only `uploads/*/*/source.*`.
- [x] D3. `lib/store/catalog-table.js`: `TITLE#<id>/META` (+ `UPLOAD` while uploading); `refresh(id)` after the pipeline writes. `POST /internal/titles/:id/changed` (secret `INTERNAL_SECRET`): refresh, import the probe's embedded text subtitles once, tell the owner's rooms.
- [x] D4. `lib/cdn-cookies.js` + `POST /api/rooms/:id/media-access` (a room's members or its owner): custom-policy cookies for `<origin>/media/<the room's owner>/*`, 6 h, `Path=/media/<tenant>/`, HttpOnly, Secure. `CF_KEY_PAIR_ID`, `CF_PRIVATE_KEY`. The player renews them (F3).
- [x] D5. Pasted links (the relay) and screen sharing kept, with the app's own HMAC media tokens. Local stack: `MEDIA_LOCAL=1` makes core serve `/media/*` from RustFS after the same cookie check CloudFront does. Phase D done.

## Phase E: jobs and AI

- [x] E1. `lib/jobs.js` (`Jobs`): `TITLE#<key>/JOB#<id>`; queue `high` (priority ≤ 2) or `low`; de-duplicated per kind/title (and track>target); cancel (the worker hears it at its next report), retry, log, `wait`, `list(tenantId)` in the status card's shape, `forTitle`. No GPU pause/resume (route removed).
- [x] E2. `worker.js` + `lib/worker/handlers.js`: `translate` (batches of 30 to the llm-proxy with context; Amazon Translate per line for a batch it can't do; each batch reported, so the track grows), `transcribe` (Amazon Transcribe on the upload's original → VTT; started once, checked every 15 s, SQS visibility extended), `voice` (a voice clip's words), `probe` (the pipeline's; answered to Step Functions). Reports go to core's `POST /internal/jobs/:id` (secret), which makes/updates the tracks, queues Chinese after a transcription, and tells the room. Whisper removed.
- [x] E3. `llm-proxy/` (FastAPI, Python 3.12): `/healthz`, `/internal/translate` (subtitles, lyrics, text; vLLM structured output asks for exactly N lines), `/internal/chat` (core's chat translator), `/api/v1/llm/explain` (SSE; the first words before the 200, so 429/503 are real statuses), `/api/v1/usage`. `app/` logic is framework-free and tested with `unittest` (`python3 -m unittest discover -s tests -t .` in `llm-proxy/`): scheduler (chat first, per-owner cap, deadlines), quota (reserve with a condition on `remaining`, settle with the refund, release on failure; month and day items; `GSI1PK` for the operator's list), service (with a fake vLLM), metrics (EMF; no text). Dockerfile, requirements.
- [x] E4. `lib/subtitles/llm.js`: a client of the llm-proxy (`LLM_URL`, `X-BS-Internal`), same interface; the owner's `tenantId` passed from chat (the room's) and subtitle translation (the title's). A 429/503 is null: Amazon Translate steps in.
- [x] E5a. Amazon Translate is the basic translator (`deps.translator`, one call per line, four at a time for subtitle batches); LibreTranslate gone. Learn's voice is Polly (`lib/learn/tts.js`: Zhiyu, Joanna; each phrase once at `tts/<lang>/<sha1>.mp3`; `/api/learn/say` sends it with ranges).
- [x] E5b. Transcribe for subtitles from speech (uploads; a pasted link can't be read by Transcribe) and for voice messages. Learn's speaking cards (`/api/learn/speak`) stay off: they'd need a quick transcriber (Transcribe streaming), a stretch goal.
- [x] E6. Status cards for the cloud: Translation and subtitles (the LLM service's health, Amazon Translate, OpenSubtitles, Transcribe), Jobs (the owner's; cancel, retry, log), Rooms (no password lines), Resources (this task; the rest on the CloudWatch dashboard). Phase E done.

## Phase F: browser

- [x] F1. `public/js/auth.js` (`BSAuth`: Cognito tokens in localStorage `bs.auth`, `fetch` with refresh, login/signup/confirm/sign out everywhere). Start page: email + password, "Create an account", the emailed code; "Signed-in devices" is "Sign out everywhere". The watch and status pages use it too; `X-Host-Session` gone.
- [x] F2. `public/js/uploads.js`: S3 multipart from the browser (16 MB parts, 3 at a time, part URLs in batches of 20, ETags from S3, retries; resume from S3's parts by name + size; subtitle files matched by name to the new title). The CSP's `connect-src` must allow the bucket's address (CloudFront's response headers policy; locally RustFS's).
- [x] F3. The player plays an upload from its `hls` path (`/media/<owner>/<id>/master.m3u8`), after `POST /api/rooms/:id/media-access` (asked on joining and every 5 h; before loading if they're close to expiring). The old Jellyfin, smooth-copy, YouTube, radio and local-music URL branches are gone from `variantUrl`.
- [x] F4. `public/js/explain.js`: while paused on a subtitle, an "Explain" chip; `POST /api/v1/llm/explain` with the room's tokens; the SSE answer shown as it comes; guest in Chinese, host in English; 429 → "used its AI for the month". `subtitles.js` has `currentLine()`. Locally (`LOCAL_GATEWAY=1`) core forwards `/api/v1/llm/explain` and `/api/v1/usage` to the llm-proxy with `X-BS-Tenant` (API Gateway's job in AWS).
- [x] F5. The start page's "This month's AI" panel (`GET /api/v1/usage`): used of quota, a bar, by feature.
- [x] F6. `scripts/build-web.js`: `public/` + hls.js → `dist/web/`, `sw.js` stamped with a hash of the files (for `aws s3 sync`).

## Phase G: local stack

- [x] G1. `docker-compose.yml`: core, worker, llm-proxy, llm-mock (default; `--profile vllm` for vLLM on the CPU), DynamoDB Local, RustFS (CORS exposes ETag; MinIO’s community images were withdrawn in 2025), ElasticMQ, init. `LOCAL_STUBS=1` (`lib/aws/local-stubs.js`): Cognito in memory (the sign-up code in core's log), Translate echoes, Polly/Transcribe unavailable. `MEDIA_LOCAL=1` (a signing key made at start), `LOCAL_GATEWAY=1`. Not local: the upload pipeline (uploads stay "processing").
- [x] G2. `scripts/local/init.sh` (the aws-cli container): bs-app (+ LSI byTime), bs-usage (+ GSI byMonth), bs-media with CORS, the two queues.
- [x] G3. `Dockerfile` (core and worker; Debian ffmpeg; no yt-dlp, NVENC, fonts), `llm-proxy/Dockerfile`, `llm-proxy/mock_vllm.py`. Not yet built here (no Docker in the sandbox): the first `docker compose up --build` is on your machine or in CI.
- [x] G4. The local pipeline (`LOCAL_PIPELINE=1`): finishing an upload queues `localconvert`; the worker converts with ffmpeg (720p H.264 + AAC, fMP4 HLS, a poster) into `media/<t>/<id>/`; core registers it with `lib/media/register.js` (the Lambda's, kept identical by a test). Uploads complete from S3's own part list, so the browser needn't read ETags (no CORS expose rule). The worker exits at once when idle; every container has `init: true`.

## Phase H: tests and CI

- [ ] H0. The browser suites (`tests/e2e/browser/`, Python Playwright): the 29 for removed features deleted. Still to do: rebuild `tests/e2e/harness-server.js` on the in-memory AWS (AppTable, MemoryCatalog with a test HLS title, fake Cognito) and rework the suites whose feature changed: `upload_e2e` (S3 multipart), `transcribe_e2e` (Transcribe jobs), `learn_voice_e2e` (Polly), `library_e2e` and `audio_tracks_e2e` (uploads' HLS renditions). They need Socket.io and Chromium, so they run on a developer's machine or in CI, not in this sandbox.
- [ ] H1. Unit tests for every new module against the fakes.
- [x] H2. (In ci.yml: `AWS_CONTRACT=1` against DynamoDB Local, RustFS and ElasticMQ.)
- [x] H3. `.github/workflows/ci.yml`: Node tests (with ffmpeg), the llm-proxy's tests, the AWS wrappers' contract tests against the stand-ins (H2), both images built.

## After the port

- [x] Terraform (`infra/`), written, not yet applied: `bootstrap/` (state bucket with S3 lockfile, GitHub OIDC provider, deploy role trusting main and the `aws` environment); `modules/` network (2 AZs; no NAT unless `private_tasks`; S3/DynamoDB gateway endpoints), data (bs-app with byTime and TTL, bs-usage with byMonth, web and media buckets, CORS, EventBridge notifications, queues + DLQ), ecr, auth (Cognito pool + client), alb (internal; origin-verify header rules; /internal from the VPC), ecs (core ×1, worker 0..2 on the queues, llm 0..N on CPU; Service Connect; per-service roles; generated secrets in Secrets Manager), api (REST from OpenAPI; VPC link v2 with `integrationTarget`; Cognito and Lambda authorizers; X-BS-Tenant mapping), edge (CloudFront: S3 OAC, API Gateway, VPC origin for /socket.io /live /link, media key group, CSP), pipeline (EventBridge → Step Functions → worker convert → register Lambda), observability (alarms → SNS email, dashboard, budget); `envs/dev/` wires them.
- [x] `.github/workflows/deploy.yml` (push to main: ECR first, images, apply, the site to S3, invalidation), `destroy.yml` (manual, type "destroy"), `scale.yml` (the AI service on/off, the worker's ceiling); CI validates the Terraform.
- [ ] First deploy, then device tests. Known risks to check on the first apply: the REST API's `integrationTarget` (the ALB's ARN vs its listener's); CloudFront VPC origin + WebSocket; Fargate tmpfs for vLLM's `/dev/shm`; the vLLM CPU image tag; response streaming for Explain (buffered for now).

## Session log

Newest first.

- Session 16: the pipeline's Lambdas left the VPC (their network interfaces made a teardown wait up to 40 minutes): register/fail only write bs-app; core looks every 15 s at titles still converting (`checkConverting`) and imports their subtitles, tells the rooms. A conversion's progress is kept in core's memory, never written to the title (a write could have overwritten the pipeline's "ready").
- Session 15: uploads that play as they are (the browser plays the file, and an MP4 is H.264 with AAC/MP3, no HEVC/AC-3) are stored under media/<t>/<id>/source.<ext> and ready when the upload completes: no conversion (the pipeline only watches uploads/); others are converted with a percentage (ffmpeg -progress → the worker → POST /internal/titles/:id/progress → the library). The destroy workflow stops running conversions first (a running execution kept the state machine DELETING). The start page no longer takes the AI service's 503 (switched off) for a restart (it flickered).
- Session 14: the watch page's frame came back (the A6b CSS cleanup had read comments as selectors and deleted `.player-page`'s sizing rule; redone from the original with comments ignored: the room fills the screen again on phones); the owner's tree artwork (public/img/plum-tree.*: cut out, recolored, swaying); a real red envelope (flap, 福 clasp, gold double rule, 祥云 corners, embossed pattern); settings rows for removed features hidden (scripts still read them); the start page retries while core restarts; deploy waits for core to be stable before the smoke test.
- Session 13 (first deploy done): fixed the host's Open our room link (it used the ALB's Host; now the public origin); restored 623 lines of player.js the A6b YouTube cut had taken by mistake (controls, fullscreen, theater, library and watchlist lists, up next, app height on phones, invite text: the watch page crashed with `setTheater is not defined`); the QR popup's styles; the interface redone again to the host's brief: dark night plum, a flat animated plum blossom tree (public/js/blossom.js) with falling petals, the invite as a red envelope with a square seal showing both clocks; phones no longer scroll sideways.
- Session 12: pre-deploy review: `integrationTarget` is the ALB listener (AWS's docs); the worker keeps its SQS message hidden while converting; `/api/translate` was open to anyone (it spends an owner's AI): now a room's members or its owner, metered to the owner; screen-share chunks go CloudFront → ALB (skipping API Gateway); `scripts/smoke.js` ends each deploy; 29 dead browser suites deleted (182 Node + 10 Python tests).
- Session 11: the AWS free plan's limits (no MediaConvert/Transcribe/Translate) → the worker converts in AWS too (multi-audio HLS, subtitles extracted), Translate/Transcribe behind switches; Terraform (all modules, bootstrap) and the deploy/destroy/scale workflows written (182 Node + 10 Python tests). Next: the first deploy (the host runs bootstrap, sets 3 repository variables), then fixes; H0.
- Session 10: the start page redesigned, the watch page cleaned (A6b–A6d), G4 (local conversion), uploads without ETags, CI (H2–H3); 183 Node + 10 Python tests. Next: H0 (the browser harness), then Terraform (`infra/`) and the deploy/destroy/scale-down workflows.
- Session 9: the first `docker compose up` on the host's machine: minio/minio no longer exists → RustFS; the CSP allows the local storage (`CSP_CONNECT_EXTRA`); in AWS, CloudFront's response headers policy must list the bucket's address in `connect-src`.
- Session 8: phase F done (F1–F6); phase G mostly (G1–G3; 181 Node + 10 Python tests). Next: G4 (local conversion), A6b (the removed modes' dead code), H0 (the browser harness), H2–H3 (CI), then Terraform.
- Session 7: phase E done (E1, E2, E5b, E6; 179 Node + 10 Python tests). Next: phase F (browser).
- Session 6: E3, E4, E5a done (182 Node + 10 Python tests).
- Session 5: phase D done (183 tests).
- Session 4: phase C done (173 tests). Next: phase D (uploads, the pipeline, the catalog on DynamoDB, CloudFront cookies). The account: a normal AWS account on the Free plan (credits; don't join an Organization; check the Free plan's service list before Terraform).
- Session 3: phase B done (B3–B6; 175 tests).
- Session 2: replayed session 1's edits; phase A done (A6b deferred to F); B1–B2 done. Next: B3 (the bs-app table with the write-through cache).
- Session 1: fork, plan, strip; not saved (tool limit hit before packaging).
