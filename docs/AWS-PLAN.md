# Baby Streams on AWS: porting analysis and architecture plan

Draft for RFC 0001 (CS 1660 / 2060 final project). Written 2026-11-03 from a full read of spec v0.93, both handoffs, and the code in `baby-streams__30_.zip`.

This version of Baby Streams is designed only for the cloud. The local (laptop) version is a separate codebase, developed elsewhere, and nothing here has to keep it working. The architecture diagram is `baby-streams-architecture.mermaid`. Section 19 maps every RFC section to the part of this document that answers it.

---

## 1. What I found

I read the spec's as-built record (§0), the situation and constraints (§1–6), security and operations (§16–18), Parts 22 and 23, the appendices and the decision log, then the code: `server.js`, `lib/db.js`, `lib/history.js`, `lib/rooms.js`, `lib/auth.js`, `lib/signing.js`, `lib/app.js`'s routes, `lib/realtime.js`'s events, the LLM, Whisper, Piper, job-queue, upload, subtitle-store and prepare modules, the compose files, the Dockerfile and `.env.example`.

**The shape of the system today.** One Node 24 process does everything: 95 HTTP routes (`lib/app.js`), 74 Socket.io events (`lib/realtime.js`), 28 background timers, and many ffmpeg child processes. State lives in three places: memory (rooms, presence, the play engine, the job queue), one SQLite file (`data/baby-streams.db`), and dozens of folders under `data/` and `videos/`. Around it run Jellyfin (GPU transcoding of the Downloads folder), LibreTranslate, and optionally Ollama (Qwen2.5-7B) and speaches (Whisper) on the laptop's RTX 4060. A Cloudflare quick tunnel is the only way in. About 13,400 lines of server code, 13,700 lines of browser code, 43 unit test files and 76 browser suites.

**Six findings that drive the whole plan.**

1. **The app already contains the course's "LLM SaaS" core.** Chat translation (D-174), subtitle translation (D-104), lyric translation (D-182) and the Daily Question's translation all go through one 130-line file, `lib/subtitles/llm.js`, which already has a chat-first priority gate. That file is the seam where a FastAPI proxy and a vLLM sidecar plug in. This is the single best argument that this project fits the assignment rather than being bent to it.

2. **Most of the newer state is already key–value.** Music, Play, Explore and Learn all store their data through `getMeta`/`setMeta` keys like `playlog:<room>`, `places:<room>` and `learn…:<room>:<role>:cards`. That maps directly to DynamoDB items. The catch is that these reads are synchronous and backed by an in-memory cache, and a few values are too big for one DynamoDB item (section 7.1).

3. **The "smooth copy" pipeline already produces what MediaConvert produces.** `lib/prepare.js` turns a title into an adaptive HLS package (two H.264 levels with aligned keyframes, AAC audio renditions, 4 s fMP4 segments, `master.m3u8`), and the player already plays these packages. In the cloud, that same package shape comes out of MediaConvert into S3 and is served by CloudFront. The player barely changes.

4. **Fargate has no GPUs.** AWS still doesn't support GPU tasks on Fargate (it now offers up to 32 vCPU per task, but CPU only). That forces three decisions: vLLM runs on its CPU backend with a small model (Qwen2.5-7B on CPU is too slow for chat); video conversion moves to MediaConvert instead of NVENC; and Whisper and Piper are replaced by Amazon Transcribe and Amazon Polly behind the existing interfaces.

5. **API Gateway can't carry the realtime path, and shouldn't carry the video.** Socket.io needs a long-lived WebSocket to one process, which a REST API can't proxy. Video segments are better served from S3 through CloudFront than as per-request API calls. So CloudFront has to split traffic by path. `/api/*` goes to API Gateway (with Cognito); `/socket.io/*` and `/live/*` go straight to an internal load balancer; `/media/*` goes to S3. As of May 2026, CloudFront VPC origins support WebSockets, so that load balancer can be internal with no public subnets at all.

6. **Some features don't belong in a cloud deployment.** YouTube through yt-dlp is the clearest case: YouTube blocks datacenter IP ranges aggressively, and downloading breaks its terms, which the host accepted only for private use. Also out: Jellyfin over the Downloads folder (there is no Downloads folder in the cloud), the million-station radio checker, OBS ingest, and Karaoke (built on YouTube). These are removed from the cloud codebase (section 3).

**The approach in one sentence:** fork the code into a cloud-native edition that keeps the parts worth keeping (the sync engine, rooms, chat, subtitles, games, Learn), deletes everything that only makes sense on a laptop, replaces storage, identity, media, jobs and AI with AWS services directly (no laptop fallbacks, no deployment switch), adds a FastAPI + vLLM service, and is entirely defined in Terraform.

---

## 2. Reframing the product for the class

The spec is explicit that Baby Streams is "two people, not a platform": no public sign-up, 100% free, nothing leaves the host's laptop. The assignment asks for an LLM-powered SaaS on AWS. These conflict, so the RFC should say plainly that this is a **cloud-native edition** with its own design goals. It shares its origins with the laptop version but not its constraints.

**Proposed framing: "Baby Streams Cloud", a hosted watch-together space for long-distance pairs.** An owner signs up (Cognito) and gets a private *space*: one permanent room, a library of their own uploads, and an invite link for exactly one partner. Inside the room the pair watch in tight sync, chat with automatic English ↔ Chinese translation, add AI-translated subtitles, and use the games and language tools. The tenant is the pair. That keeps "two people per room" intact while making the system multi-tenant, which is what makes Cognito, per-tenant metering and a load test meaningful.

How each original constraint is handled:

| Original constraint (§1.3, §1.6, §4) | In the cloud version | Why that's acceptable |
|---|---|---|
| 100% free; free tiers capped in code (G10, §4.8) | Costs money. The same "meter and hard stop" principle becomes per-tenant token quotas in DynamoDB, plus scale-to-zero for the expensive tier | The metering is the course's DynamoDB requirement, so the principle survives in a new form |
| Reachable from mainland China, one origin, nothing from blocked hosts (§1.3.2, §4.7, §6) | One CloudFront domain for everything the browser loads. The guest's page never calls Cognito, AWS APIs or third parties directly | `*.cloudfront.net` over HTTPS is generally reachable from China but slower than in-country CDNs (no mainland PoPs without an ICP licence). This is a stated risk, with a fallback (section 20) |
| Nothing leaves the host's laptop; chat never stored (D-07) | Data lives in the owner's AWS account. Chat stays relay-only: the LLM service logs token counts, never text | D-07 is kept literally. The privacy statement changes from "your laptop" to "your space" |
| Two people, no public sign-up (§1.1, §1.6) | Self sign-up for owners; each room still holds exactly two seats | The room model is unchanged. Only "who can own a room" widens |
| GPU on the laptop (§1.2) | No GPU in Fargate. CPU vLLM, MediaConvert, Transcribe, Polly | Section 1, finding 4 |
| Scripts as the main interface (D-13) | Terraform plus GitHub Actions | The laptop scripts are deleted |

---

## 3. Scope: what goes to the cloud

The app is far too large to port in full before finals week, so the cloud version takes a vertical slice that demonstrates every course component and removes the rest from the codebase. Deleting rather than switching off keeps the image small, removes code paths nobody tests, and shrinks the attack surface.

| Area | Cloud version | Notes |
|---|---|---|
| Rooms, sync engine, presence, chat, reactions, typing, Seen, voice messages, photos | **Keep** (port storage) | The heart of the product. Sync code is untouched |
| Cinema with the owner's own videos | **Replace the source**: S3 upload → MediaConvert HLS → CloudFront | Replaces Jellyfin and the Downloads folder |
| Pasted HLS/MP4 links (the relay) | **Keep** | Same SSRF rules. Egress through NAT |
| Subtitles: upload, timing, dual, styling, OpenCC, OpenSubtitles | **Keep** (cues move to S3) | OpenSubtitles key in Secrets Manager |
| Subtitle translation (LLM) | **Port to a job**: SQS → worker → LLM service | The best load and autoscaling demo |
| Subtitles from speech | **Replace** Whisper with Amazon Transcribe | Transcribe can output WebVTT directly |
| Chat translation | **Port**: core → LLM service, Amazon Translate as the fallback | Replaces LibreTranslate |
| "Explain this line" (new, small) | **Add**: a streamed LLM endpoint through API Gateway | Gives the RFC a clean user-facing LLM request (section 6) |
| Play (all games) | **Keep** | Pure server logic; results to DynamoDB |
| Learn | **Keep**, with Polly for the voice; speaking cards are a stretch goal | Piper is replaced by Polly |
| Explore | **Removed** | Out of scope: the cloud version focuses on Cinema, Play and Learn |
| Screen sharing | **Keep, optional** | ffmpeg on the core task (CPU libx264); the direct WebRTC path needs TURN |
| Calls (WebRTC) | **Keep** | Signalling unchanged; TURN credentials in Secrets Manager |
| Music, internet radio, Karaoke, YouTube, OBS ingest, local music folder | **Removed** | YouTube blocks datacenter IPs and forbids downloading; the radio checker is a background crawler; Karaoke depends on YouTube |
| Jellyfin, intro detection over a library | **Removed** (intro detection can return later as a worker job) | No library folder in the cloud |
| Status page | **Reduce**: per-space status plus links into CloudWatch | Most cards describe laptop concerns |

**What gets deleted from the fork.**

- **Laptop operations:** `setup.sh`, `start.sh`, `stop.sh`, `update.sh`, `destroy.sh`, `reset-library.sh`, `enable-ai.sh`, `enable-library.sh`, `limit-wsl-memory.sh`, `check-network.sh`, `add-video.sh` and `scripts/add-video.js`, the `Caddyfile`, and every `docker-compose*.yml` (replaced by one `docker-compose.yml` for local development of the cloud stack, section 15).
- **Front-door code:** the quick-tunnel log reader and address discovery in `lib/addresses.js` (replaced by a fixed `PUBLIC_ORIGIN`), `writeOurRoomLinks` and `data/our-room.txt`.
- **Removed features:** `lib/providers/jellyfin.js`, `lib/explore/`, `lib/youtube/`, `lib/radio/`, `lib/music*.js`, `lib/karaoke-takes.js`, `lib/vocal-*.js`, `lib/viz-*.js`, the OBS path in `lib/live/screenshare.js`, and their routes, socket events, pages and tests.
- **Replaced by AWS services:** `lib/db.js` and SQLite (DynamoDB), `lib/auth.js`'s passwords and sessions (Cognito), `lib/uploads.js` (S3 multipart), `lib/prepare.js` (MediaConvert), `lib/jobs.js` (SQS), `lib/subtitles/whisper.js` (Transcribe), `lib/learn/tts.js` (Polly), LibreTranslate (Amazon Translate), `MediaSigner` for library media (CloudFront signed cookies), the nightly backups (point-in-time recovery).
- **Laptop-only Dockerfile parts:** the NVENC ffmpeg build (a standard ffmpeg is enough for screen sharing and audio extraction on CPU), yt-dlp, git, and the CJK fonts used for burning subtitles.

---

## 4. Where the course's reference stack fits

| Course component | Its role in Baby Streams Cloud |
|---|---|
| Static chat frontend on S3/CloudFront | `public/` is already a static multi-page app with no build step. It goes to an S3 bucket behind CloudFront. The two things the server did at serve time (stamping `sw.js`'s version, serving hls.js from `node_modules`) become CI steps |
| API Gateway with Cognito | A REST API for `/api/*`: a Cognito authorizer for owner routes, a Lambda room-token authorizer for partner routes, usage plans for throttling, and response streaming for the LLM |
| Fargate backend: FastAPI proxy + vLLM sidecar | The new **llm service**: FastAPI (auth context, quotas, chat-first priority, JSON checks, metering, metrics) in front of vLLM on `localhost:8000` in the same task |
| (not in the template) | The **core service** (the Node app, rebuilt on DynamoDB and S3) and a **worker service** (SQS jobs). Both on Fargate too |
| DynamoDB for usage metering | `bs-usage`: per-tenant monthly and daily token counters with atomic quota reservation. A second table, `bs-app`, replaces SQLite |
| Terraform | Everything except the state bucket's bootstrap |
| Docker Compose for local parity | One `docker-compose.yml`: core, worker, llm-proxy, vllm-cpu, DynamoDB Local, MinIO, ElasticMQ |
| Deliverables: deployment, load test, video | Section 16 (load test) and the demo plan in section 19 |

---

## 5. Target architecture

See the diagram. In words:

**Edge.** One CloudFront distribution is the only address the browser ever uses, preserving the spec's one-origin rule. Its behaviors, most specific first:

| Path | Origin | Caching | Notes |
|---|---|---|---|
| `/api/v1/llm/*` | API Gateway | Off | Streaming responses |
| `/api/*` | API Gateway | Off | Forward `Authorization`, `X-Room-Id`, `X-Token`, `X-Role` |
| `/socket.io/*` | VPC origin → internal ALB | Off | WebSocket, all query strings forwarded |
| `/live/*` | VPC origin → internal ALB | Off | Screen-share HLS written by the core task |
| `/media/*` | S3 media bucket (OAC) | Segments on, playlists short | CloudFront signed cookies scoped to `/media/<tenant>/*` |
| `/*` | S3 web bucket (OAC) | HTML no-cache, versioned assets long | Response headers policy carries the CSP and security headers from `lib/http/kit.js` |

Turn HTTP/3 off on the distribution, as §6.7 asks for Cloudflare zones: QUIC is often throttled in China.

**API.** API Gateway REST API, regional endpoint, private integration to the internal ALB (supported since November 2025). The Cognito authorizer protects owner routes. A Lambda REQUEST authorizer protects partner routes: it reads the room item from DynamoDB, compares the token hash in constant time, and returns `{tenantId, roomId, role}`, cached for 5 minutes per identity source. API Gateway passes the identity to the backend as headers (`X-BS-Tenant`, `X-BS-Room`, `X-BS-Role`), overwriting anything the client sent. It also adds a shared secret header that the ALB listener requires, so nothing can reach the services without going through the gateway or CloudFront.

**Compute: one ECS cluster on Fargate, three services in private subnets.**

- **core** (Node 24, the existing app): Socket.io, the sync engine, chat, games, Learn, the REST routes, the screen-share ffmpeg. **Exactly one task.** Rooms, presence, the play engine and their timers live in memory, and the sync loop needs one authoritative process per room (section 7.9). It scales vertically. Live screen-share segments are written to the task's ephemeral storage, as today.
- **llm** (FastAPI + vLLM sidecar in one task definition): autoscaled from 0 to N on CPU utilisation, which tracks load well for CPU inference.
- **worker** (Node, reusing `lib/`): consumes SQS jobs (subtitle translation in batches, Transcribe jobs, optional intro detection). Autoscaled from 0 to N on queue depth.

Services find each other with **ECS Service Connect** (core → llm, worker → llm, worker → core for progress events). Internal LLM calls carry the tenant id, so metering covers every call no matter where it came from.

**Data.** DynamoDB (`bs-app` for application state, `bs-usage` for metering), S3 (web, media), SQS (jobs with a dead-letter queue), Secrets Manager (signing keys, the CloudFront private key, API keys, TURN credentials).

**Media pipeline.** The owner's browser uploads straight to S3 using presigned multipart URLs. The upload's `ObjectCreated` event goes through EventBridge to a Step Functions state machine: a probe (Lambda) → a MediaConvert job (HLS ladder matching `prepare.js`'s levels) → register the title in DynamoDB → notify the core service so open rooms see it. Transcribe runs as a later optional step for titles with no subtitles.

**Managed AI behind existing interfaces.** Amazon Translate replaces LibreTranslate as the always-available fallback. Amazon Polly (the Zhiyu voice for Mandarin, a neural English voice) replaces Piper. Amazon Transcribe replaces Whisper for subtitles from speech.

**Egress.** One NAT gateway for outbound calls (first model-weight pull, OpenSubtitles, Cloudflare TURN), plus free gateway endpoints for S3 and DynamoDB so the heavy traffic avoids NAT charges. Nothing listens on the internet except CloudFront and API Gateway.

**Observability.** CloudWatch: one dashboard, alarms, and custom metrics emitted as Embedded Metric Format log lines (tokens per second, time to first token, queue wait, quota rejections, and the guest's sync gap, which the app already measures).

---

## 6. Requests end to end

### 6.1 The RFC walkthrough: "Explain this line" (one request, numbered as in the diagram)

The owner, who is learning Mandarin, taps a Chinese subtitle line and chooses **Explain**.

1. The browser sends `POST /api/v1/llm/explain` with `Authorization: Bearer <Cognito ID token>` and `{ roomId, titleKey, line, context: [two previous lines], target: "en" }` to the CloudFront domain.
2. CloudFront matches `/api/v1/llm/*` and forwards to API Gateway, with caching off and the `Authorization` header passed through.
3. API Gateway's Cognito authorizer validates the JWT against the user pool's keys (signature, expiry, audience). The usage plan applies the tenant's rate limit (for example 5 requests/s, burst 10). A failure here returns 401 or 429 without touching the backend.
4. API Gateway sends the request over the VPC link to the internal ALB, adding `X-BS-Tenant` (from the token's `custom:tenant` claim) and the origin-verify header. The ALB rule for `/api/v1/llm/*` routes it to the llm target group.
5. FastAPI in an llm task receives it, validates the body (400 on a bad shape), and checks that the tenant owns or belongs to `roomId` (403 otherwise).
6. FastAPI reserves an estimated token budget in `bs-usage` with one conditional `UpdateItem` on `TENANT#<t> / MONTH#2026-11` (section 8.3). If the tenant has run out, it returns 429 `quota_exceeded`.
7. FastAPI queues the request at the "interactive" priority (behind chat, ahead of subtitle batches) and calls vLLM at `localhost:8000/v1/chat/completions` with `stream: true` and `stream_options.include_usage`. Tokens stream back as Server-Sent Events through the ALB, API Gateway (response streaming) and CloudFront to the browser, which renders them as they arrive.
8. When the stream ends, FastAPI settles the reservation with the real token count, adds to the daily per-feature counter, and writes one EMF log line (tokens, time to first token, duration, tenant, feature). CloudWatch turns that into metrics. No prompt or answer text is logged.

### 6.2 Chat translation (the path that matters most to the two users)

1. The guest types 你吃饭了吗？ The page emits `chat` over its Socket.io connection (WebSocket through CloudFront's VPC origin to the core task).
2. The core task checks the seat and the rate limit (12 per 10 s), assigns an id, and relays the original to both people immediately, exactly as today.
3. `detectLang` says `zh`. `ChatTranslator.translate` calls the llm service through Service Connect (`POST /internal/translate`, mode `chat`, priority 0, tenant id) with the last six messages as context.
4. The llm service meters and calls vLLM as above. FastAPI applies the existing `check()` rules (right language, sane length, no chatter) and retries once at temperature 0.
5. If the model fails or times out (15 s), core falls back to Amazon Translate.
6. Core emits the translation to the room. The text was never written to disk, DynamoDB or logs (D-07).

### 6.3 Upload to playback (the pipeline)

1. The owner drops a file on **Add videos**. Core starts a multipart upload and returns presigned part URLs. The browser uploads 8 MB parts directly to S3 and can resume after a dropped connection (`ListParts`), which preserves today's "carry on where it stopped" behaviour.
2. On completion, S3 emits `Object Created` → EventBridge → Step Functions: probe (duration, tracks, languages) → MediaConvert (1080p/540p H.264, AAC renditions, 4 s segments, keyframes every 2 s) → write the title into `bs-app` → call core's internal "library changed" route.
3. Open rooms refresh their library. When the owner plays the title, core issues CloudFront signed cookies for `/media/<tenant>/*` (6 hours, as in spec §16.3), and both players load `master.m3u8` from CloudFront.

---

## 7. Refactoring plan

**Approach: replace in place.** Each laptop-era dependency is rewritten directly against its AWS service; there is no second implementation to keep alive. `server.js` already wires every store and client by hand, so each replacement is one module plus its wiring. Keep each module's existing method names where the callers are many (the key–value stores, `SubtitleStore`, the LLM client), so the replacement doesn't ripple through `realtime.js` and `app.js`.

| Piece | Today | Cloud version | Size |
|---|---|---|---|
| Key–value and tables (`Database`, `MusicLog`, `History`, `Watchlist`, `HiddenTitles`, `Plans`, `SegmentStore`, `Learn`) | SQLite + in-memory cache | DynamoDB, write-through cache, hydrate per room (7.1) | L |
| Blobs (subtitles, voice, photos, drawing strokes, TTS cache) | Folders under `data/` and `videos/` | S3, with `/tmp` staging where ffmpeg needs a file (7.2) | M |
| Media URLs (`MediaSigner`, `/api/prep/…`, poster and art routes) | HMAC `?t=` tokens checked by the app | CloudFront signed cookies or URLs (7.3) | M |
| Owner identity (`HostAuth`) | Password + session tokens in SQLite | Cognito via a login proxy; JWT verification (7.4) | M |
| Partner identity (room tokens) | Checked in `rooms.js` | Same logic, also in the Lambda authorizer | S |
| Tenancy (`rooms.ensurePermanent`, library, title keys) | One owner, one permanent room | A permanent room per tenant; tenant-scoped keys (7.5) | L |
| LLM (`lib/subtitles/llm.js`) | Ollama's `/api/chat` | OpenAI-compatible client to the llm service (7.6) | S |
| Basic translation (`basicTranslate`) | LibreTranslate | Amazon Translate | S |
| Speech to text (`makeTranscriber`) | speaches (Whisper) | Amazon Transcribe (batch with VTT output) | M |
| Voice (`learn/tts.js`) | Piper, downloaded on first use | Amazon Polly, cached in S3 | S |
| Jobs (`JobQueue`) | In memory, one at a time (GPU) | SQS + worker service (7.7) | M |
| Uploads (`uploads.js`) | 8 MB PUTs to the library folder | S3 multipart with presigned parts | M |
| Library provider (`library.js`, `providers/jellyfin.js`) | Jellyfin | "S3 library": titles from DynamoDB, packages from MediaConvert | M |
| Addresses (`addresses.js`, quick-tunnel log reading) | Read from cloudflared's log | A fixed `PUBLIC_ORIGIN` (the CloudFront domain) | S |
| Housekeeping timers | `setInterval` in-process | Mostly removed; DynamoDB TTL for short-lived items (7.8) | S |
| Status page (`status.js`) | Laptop cards | Space status plus CloudWatch links | S |

Sizes are for one person: S ≈ up to a day, M ≈ 2–4 days, L ≈ a week or more.

### 7.1 State: SQLite and the key–value cache to DynamoDB

Every `_get` in `MusicLog`, `Learn` and `Daily` is synchronous, and callers rely on that (for example `musicLog._get(\`playlog:${room.id}\`, [])` inside a socket handler). Making them all `async` would touch hundreds of call sites in code with no type checker.

**Recommended: a write-through cache with per-room hydration.**

- When a room becomes active (its first `join`), core loads the room's items with one `Query` on `PK = ROOM#<id>` and fills the existing in-memory maps. The `join` handler already awaits things, so this costs one round trip (single-digit milliseconds inside the region).
- Reads stay synchronous from memory. Writes update memory, then queue a `PutItem`/`UpdateItem`, coalescing repeated writes to the same key within ~250 ms. A failed write is retried and logged as a "Recent problem".
- On `SIGTERM` (ECS stops a task with a 30 s grace period), the existing `shutdown()` flushes the queue before exiting.
- This is safe because there is exactly one core task, so it is the only writer.

**Values that break DynamoDB's 400 KB item limit** must be split before porting:

- Learn's deck (`…:cards`, up to 5,000 cards) → one item per card, `SK = CARD#<role>#<cardId>`.
- The Draw & Guess gallery (`drawings:<room>`, 200 drawings with all strokes) → one item per drawing, with strokes in S3 when large.
- Learn's review log (up to 3,000 entries) is fine as one item, but should get a size guard.
- Music's play counts (up to 1,000 entries) would have been close to the limit, but Music is removed.

The original SQL tables (`rooms`, `history`, `watchlist`, `titles`, `device_reports`) map to items in the same table (section 9.1). Sessions disappear (Cognito). Nightly `VACUUM INTO` backups become DynamoDB point-in-time recovery.

### 7.2 Files to S3

About 25 modules touch the filesystem. They fall into three groups:

- **Small documents** (subtitle tracks as JSON cues, `links.json`, `index.json` files): a `Blobs` interface with `get/put/delete/list`. `SubtitleStore` is the biggest user and needs the most care. Its `rev` mechanism for re-fetching tracks carries over unchanged.
- **Files that ffmpeg reads or writes** (audio extraction, screen share, photo resizing, karaoke takes): stage in `/tmp` on the task's ephemeral storage (Fargate allows up to 200 GiB), run ffmpeg, upload the result. ffmpeg can also read S3 objects directly through a presigned HTTPS URL.
- **Chat media** (voice, photos): written to S3 under `voice/<room>/` and `photos/<room>/` and kept. The laptop version's automatic deleting (2 minutes after the room empties, and at every start) is removed, because a background clean-up process is out of scope for the class project (professor's review). Only the 2 people in the room can send or open them, because core checks the login or invite link on every request.

### 7.3 Media delivery and signing

Today `MediaSigner` issues `roomId.role.expiresAt.mac` tokens and the app checks them on every segment. In the cloud, segments come from S3 through CloudFront, so the app never sees those requests. CloudFront has to enforce access:

- **Signed cookies (primary).** `POST /api/v1/rooms/{id}/media-access` returns `Set-Cookie` for `CloudFront-Policy`, `CloudFront-Signature` and `CloudFront-Key-Pair-Id`, with a custom policy for `https://<dist>/media/<tenant>/*`, valid 6 hours and renewed over the socket as today. The cookies work for every player, including Apple's native HLS, which can't add query strings to segment requests. The private key lives in Secrets Manager; Terraform registers the public key in a CloudFront key group.
- **Signed query strings (option for hls.js).** The same custom policy, appended to each request with hls.js's `xhrSetup`. This keeps the spec's "headers, not cookies" design (§6.4) if you later add a second address.
- Pasted links and screen sharing keep the app's own HMAC signing, because the core task still serves them.

### 7.4 Identity

- **Owners: Cognito, without the Hosted UI.** Keep the start page's password box and point `POST /api/auth/login` at Cognito's `InitiateAuth` (`USER_PASSWORD_AUTH` on an app client without a secret). Core returns the tokens. This means the browser never talks to `amazoncognito.com` or `cognito-idp` directly, the CSP stays `default-src 'self'`, and the sign-in UI barely changes. Add `signup` and `confirm` routes, and refresh through `REFRESH_TOKEN_AUTH`. "Signed-in devices" becomes Cognito's `GlobalSignOut`. The 5-wrong-passwords lockout is replaced by Cognito's own protection plus API Gateway throttling.
- **Partners: room tokens, unchanged.** The guest link keeps its exact form (`player.html?room=…&role=guest&token=…`), which D-43 says must never break. The Lambda authorizer validates it for REST routes; core keeps validating it on socket `join`. The 5 remembered replaced tokens still work, because the authorizer reads them from the same room item.
- **Trusting the gateway.** In AWS mode, `lib/app.js` reads the caller from `X-BS-*` headers instead of re-checking passwords. It accepts them only when the origin-verify secret header matches, and the ALB rejects requests without it. As defence in depth, core can also verify the Cognito JWT itself with `aws-jwt-verify` (cheap, keys cached).
- **Client IPs.** `clientIp()` in `lib/http/kit.js` trusts `CF-Connecting-IP` and the first `X-Forwarded-For` hop. Behind CloudFront and an ALB, the first hop is client-controlled, so use CloudFront's `CloudFront-Viewer-Address` header instead.

### 7.5 Tenancy: the biggest correctness change

The code assumes one owner. `rooms.ensurePermanent()` creates one permanent room for the whole server, the library is global, and title keys (`jf-…`, `link-…`) are unique per server, not per owner. In the cloud:

- A tenant record (`TENANT#<id>`) is created at sign-up, along with that tenant's permanent room. `rooms.permanent()` becomes `rooms.permanentFor(tenantId)`. `/api/home`, `/api/our-room/reset-guest` and `writeOurRoomLinks` take the tenant from the request.
- Every room carries its `tenantId`. Every library, title, subtitle, upload and S3 key is scoped by tenant (`TENANT#t/TITLE#k`, `media/<tenant>/…`).
- `realtime.js`'s `library` handler lists the room's tenant's titles only.
- Add **cross-tenant tests**: owner A's token against room B, a guest of room A asking for title B, a CloudFront cookie for tenant A fetching tenant B's segment. Each must fail with 403 or 404. These tests are the answer to the RFC's "what stops user A from reading user B's data".

### 7.6 The LLM seam

- **One OpenAI-compatible client.** Rewrite `lib/subtitles/llm.js` against `/v1/chat/completions` instead of Ollama's `/api/chat`. vLLM speaks this API natively. Keep the interface (`chat`, `translate`, `translateList`, `translateText`, `ready`) so `chat-translate.js` and the routes don't change.
- **Structured output fixes a real weakness.** The subtitle translator asks for "exactly one line per input" and falls back when the model miscounts, which small models do more often. vLLM's structured outputs can enforce a JSON schema on the answer. If the pinned version's grammar backend honours array length (`minItems = maxItems = N`), the count is guaranteed by decoding rather than hoped for; if not, a schema with N named fields (`l1`…`lN`) does the same. That matters more once the model is a 1.5B instead of a 7B.
- **Move the prompts behind the service.** Put the three prompt builders (chat, subtitles, lyrics) and `check()` behind task endpoints in FastAPI (`/internal/translate` with a `mode`). Core then sends text and context, not prompts. This keeps the prompts, the checks and the metering in one place.
- **The priority gate moves too.** The existing gate (chat first, one request at a time, because one GPU) becomes a FastAPI priority queue with a concurrency limit that matches vLLM's batch size.

### 7.7 Jobs: the in-memory queue to SQS

`JobQueue` was built around one GPU: one job at a time, a pause on out-of-memory. In the cloud:

- Long jobs (translate a title's subtitles, transcribe a title, detect intros) become SQS messages `{kind, tenantId, titleKey, trackId, priority, requestedBy}`. Use two queues, high (what's playing now) and low (the next episode), to keep the D-118 priority behaviour, plus a dead-letter queue after 3 attempts.
- The worker service runs the same code that `app.js` runs today (for example the batch loop in `/api/titles/:key/subtitles/translate`), moved into `lib/jobs/handlers/`. Progress goes to core over Service Connect (`POST /internal/job-progress`), so the "track grows as it goes" behaviour (D-118) still reaches open rooms.
- Job status for the Jobs card and title pages is stored as `TITLE#k / JOB#id` items in `bs-app`.
- Duplicate protection (the same title never twice) becomes a conditional `PutItem` on the job item.

### 7.8 The 28 background timers

| Timer | In the cloud |
|---|---|
| Room sweep, presence pruning, sync backstop broadcast (10 s), hold checks (500 ms), play-engine deadlines | Stay in core (one task) |
| Nightly SQLite backup | Removed (DynamoDB point-in-time recovery) |
| Voice and photo deletion | Removed: files are kept (out of scope per the professor's review) |
| Jellyfin refresh and scan, library rescan (15 s), radio checks, yt-dlp update and self-test, YouTube cleanup, local music scan | Off (features off) or event-driven (MediaConvert completion) |
| `writeOurRoomLinks` every 5 s | Removed; links are computed on request from `PUBLIC_ORIGIN` |

### 7.9 Why the core service stays a single task

This is a deliberate limit, and the RFC should state it as a non-goal with a reason. Each room's playback state, presence and game state live in one process. The sync protocol (spec §8, D-01) relies on one authority ordering every control with `seq`. Server-side timers drive holds, synchronized starts and game clocks. Running two tasks would need room affinity (every socket of a room on the same task) plus shared state, for example with ElastiCache and the Socket.io Redis adapter plus a room-ownership lease. That is a project of its own.

One task is ample for this product: a room is two sockets sending a report every 2 seconds. The load test (section 16) should measure how many simulated rooms one task holds, which turns the limit into a number. The stateless tiers (llm, worker, API Gateway, Lambda, S3, DynamoDB) scale horizontally.

### 7.10 Browser changes

The browser code barely changes, because it already uses relative paths (`/api`, `/socket.io`, `/media`) on one origin.

- **Start page:** sign-up and confirmation screens; store Cognito tokens instead of `bs.hostSession`; send `Authorization: Bearer` instead of `X-Host-Session`; refresh on 401.
- **Uploads:** presigned multipart instead of `PUT /api/uploads/:id`. The owner's browser calls the bucket's own domain, so the start page's CSP gets one `connect-src` entry for it. The guest's pages don't change.
- **Media:** call `media-access` before loading a title, so the cookies are set.
- **Service worker:** CI writes the version into `sw.js` at deploy time (today the server does it on each request, D-84).
- **The address book:** one address (the CloudFront domain), plus the optional fallback in section 20.

### 7.11 Configuration and secrets

`HOST_PASSWORD`, `TUNNEL_MODE`, `DOMAIN`, the quick-tunnel, Jellyfin, YouTube, radio and GPU settings are deleted. The settings are: `PUBLIC_ORIGIN`, `TABLE_APP`, `TABLE_USAGE`, `BUCKET_MEDIA`, `QUEUE_JOBS_HIGH`, `QUEUE_JOBS_LOW`, `LLM_URL`, `COGNITO_POOL_ID`, `COGNITO_CLIENT_ID`, `CF_KEY_PAIR_ID`.

Secrets come from Secrets Manager through the task definition's `secrets` block, so they arrive as environment variables and never appear in the image, the repo or Terraform state values: the room-token and link-relay HMAC key (today `media-signing.key`), the CloudFront private key, the origin-verify header value, the OpenSubtitles key and login, Cloudflare TURN credentials, and a Hugging Face token if the model needs one.

### 7.12 Tests

- The unit suite (`npm test`) keeps its tests for logic that doesn't touch storage: the sync engine and its simulation, subtitle parsing and timing, the game rules, FSRS, pinyin, the link relay's SSRF rules, chat translation's checks. Tests for removed features are deleted with them.
- The storage tests are rewritten as **integration tests** against DynamoDB Local, MinIO and ElasticMQ, which CI starts from the same `docker-compose.yml` used for development.
- New **FastAPI tests** (pytest) with a fake vLLM: quotas, 429, priority order, streaming, schema enforcement.
- The cross-tenant tests from 7.5.
- The browser suites keep running locally. One or two (smoke, chat) can run in CI against the compose stack if time allows.
- Keep the boot test that starts the real `server.js` (it caught D-179), now against the compose stack.

---

## 8. The LLM service

### 8.1 Endpoints

| Endpoint | Who calls it | Notes |
|---|---|---|
| `POST /internal/translate` (`mode`: `chat` / `subtitles` / `lyrics` / `text`) | core and worker, over Service Connect | Prompts and `check()` live here. Priority from the mode |
| `POST /api/v1/llm/explain` | Browsers, through API Gateway | Streamed (SSE). Explains a line: meaning, slang, pinyin, "add to Learn" suggestion |
| `GET /api/v1/usage` | Browsers, through API Gateway | The tenant's month: used, remaining, by feature, by day |
| `GET /healthz` | ALB health checks | Healthy only once vLLM has loaded the model |
| `GET /v1/models` | Internal | Model readiness, replacing `ready()`'s Ollama check |

### 8.2 Scheduling

FastAPI keeps a priority queue in front of vLLM: chat (0) → explain (1) → lyrics (2) → subtitle batches (3), first-come within a priority, with a per-tenant cap on in-flight requests so one tenant's whole-film translation can't starve another tenant's chat. The concurrency limit per task matches vLLM's `--max-num-seqs`. Chat requests carry a 15 s deadline; anything still queued past its deadline is dropped and the caller falls back to Amazon Translate. vLLM's own priority scheduling can be enabled as well if the pinned version supports it.

### 8.3 Metering and quotas (the DynamoDB part)

DynamoDB condition expressions can compare but can't do arithmetic, so the counter is a `remaining` number, not "used versus quota":

1. **Reserve.** `UpdateItem` on `TENANT#<t> / MONTH#2026-11`: `SET remaining = remaining - :est, reserved = reserved + :est`, condition `remaining >= :est`. The estimate is prompt tokens (from vLLM's `/tokenize`, or 1 token per 3 characters) plus `max_tokens`. If the item doesn't exist yet, create it with `attribute_not_exists(PK)` and the tenant's monthly quota, then retry. A failed condition means **429 `quota_exceeded`**.
2. **Call** vLLM. The response (or the final streamed chunk) carries the real `usage`.
3. **Settle.** `UpdateItem`: `SET remaining = remaining + :est - :actual, reserved = reserved - :est ADD used :actual, requests :one`. Also `ADD` to `TENANT#<t> / DAY#2026-11-03#<feature>`.
4. **On failure** (timeout, model error), release the reservation the same way with `actual = 0`.

This is atomic under concurrency, never lets a tenant go over quota by more than one request's estimate, and needs no locks. API Gateway's usage plans separately cap the *request rate*. DynamoDB caps the *tokens*.

### 8.4 Model and sizing

Start from **Qwen2.5-1.5B-Instruct** (the same family as today's 7B, so the prompts and the Chinese register carry over; Apache-2.0 licence). Benchmark 0.5B and 3B before committing, and check each model's licence. On CPU, the deciding numbers are chat latency at p95 and subtitle lines per minute. Measure them with the compose stack in week 2 and put the result in the RFC's risk section.

A reasonable starting task size is 8 vCPU / 16 GB (bf16 weights for 1.5B are about 3 GB; the rest is KV cache and headroom). Set `VLLM_CPU_KVCACHE_SPACE` explicitly. Compare x86 and Graviton: vLLM now publishes CPU builds for both, and Graviton Fargate is cheaper per vCPU.

**Model weights:** don't download them from Hugging Face on every cold start. Copy them once to S3 (`models/<name>/`), and have an init container in the task `aws s3 sync` them to a shared volume on ephemeral storage before vLLM starts (ECS container dependency `SUCCESS`). The S3 gateway endpoint makes that fast and free of NAT charges. Baking the weights into the image also works, at the cost of a large image and slower scale-out.

**Shared memory:** vLLM's docs run its CPU container with a large `/dev/shm`. Fargate doesn't let you set `--shm-size`, but it now supports tmpfs mounts. Verify this in week 1 with the exact image (section 20).

### 8.5 Autoscaling

- **llm:** target tracking on average CPU (CPU inference saturates CPU, so this signal is honest), min 0 or 1, max 3 or 4. A scheduled action sets the minimum to 0 at night. Scale-out takes minutes (task start plus model load), so the demo should warm one task first.
- **worker:** step scaling on `ApproximateNumberOfMessagesVisible` for the two queues, 0 to 3 tasks.

---

## 9. Data model

### 9.1 DynamoDB access patterns, then the tables

`bs-app` (single table; `PK`, `SK`; LSI `byTime` on `PK` + `ts`; TTL attribute `expiresAt`; on-demand capacity; point-in-time recovery on):

| # | Access pattern | Key design |
|---|---|---|
| A1 | Join a room by id (check token, load settings and playback) | `GetItem PK=ROOM#r, SK=META` |
| A2 | An owner's home: their rooms | `Query PK=TENANT#t, SK begins_with ROOM#` |
| A3 | Continue watching: a room's history, newest first | `Query` LSI `byTime`, `PK=ROOM#r`, descending, limit 20 (only `HIST#` items have `ts`) |
| A4 | Record progress (at most every 10 s while playing) | `UpdateItem PK=ROOM#r, SK=HIST#<titleKey>` |
| A5 | Watchlist in order | `Query PK=ROOM#r, SK begins_with WL#` (sorted in the app by its `sort` value, as today) |
| A6 | Hydrate a room's state (plan, hidden titles, game log, Daily Question, our words) | `Query PK=ROOM#r, SK begins_with KV#` |
| A7 | A learner's deck; review one card | `Query PK=ROOM#r, SK begins_with CARD#<role>#`; `UpdateItem` per card |
| A8 | The drawing gallery | `Query PK=ROOM#r, SK begins_with DRAW#` |
| A9 | A tenant's library | `Query PK=TENANT#t, SK begins_with TITLE#` |
| A10 | A title's details, subtitle tracks and jobs | `Query PK=TITLE#t#k` (`SK = META`, `SUB#<trackId>`, `JOB#<id>`) |
| A11 | The latest device check per role | `GetItem PK=ROOM#r, SK=REPORT#<role>` (with `expiresAt`) |

`bs-usage` (`PK`, `SK`; GSI `byMonth`):

| # | Access pattern | Key design |
|---|---|---|
| U1 | Reserve and settle tokens on every LLM call (hot path) | `UpdateItem PK=TENANT#t, SK=MONTH#2026-11` (conditional, section 8.3) |
| U2 | The tenant's usage page: this month | `GetItem` of the same item |
| U3 | The tenant's usage by day and feature | `Query PK=TENANT#t, SK begins_with DAY#2026-11` |
| U4 | Operator view: the top tenants this month | GSI `byMonth`: `GSI1PK = MONTH#2026-11`, `GSI1SK = used` (number), descending |

Who reads and writes: core reads and writes `bs-app`; the worker writes job and subtitle items; the Lambda authorizer reads `ROOM#…/META` only; the ingest Lambda writes `TITLE#` items; the llm service reads and writes `bs-usage` only.

### 9.2 S3

| Bucket / prefix | Contents | Access |
|---|---|---|
| `bs-web-<env>/` | `public/`, with hls.js copied into `vendor/hls/` | Private; CloudFront OAC only |
| `bs-media-<env>/uploads/<tenant>/<id>/` | Original uploads | Private; presigned multipart PUT by the owner; read by MediaConvert |
| `…/media/<tenant>/<titleKey>/` | HLS packages (`master.m3u8`, `v0/`, `v1/`, `a0/`…) | Private; CloudFront signed cookies scoped to the tenant prefix |
| `…/subs/<tenant>/<titleKey>/` | Subtitle cues (JSON) and originals | Private; served by core |
| `…/voice/<room>/`, `…/photos/<room>/` | Chat voice clips and photos | Private; only the 2 people in that room, through core, which checks their login or invite link |
| `…/tts/<lang>/<sha1>.mp3` | Polly phrases, made once | Private |
| `bs-models-<env>/` | vLLM weights | Private; llm task role read-only |

Block Public Access on every bucket; SSE-S3 encryption; versioning on the web bucket only.

---

## 10. API sketch

External, through API Gateway (all JSON, all under `/api/v1` except the legacy paths kept for the player):

| Method and path | Auth | What it does |
|---|---|---|
| `GET /health` | none | Liveness |
| `POST /auth/signup`, `/auth/confirm`, `/auth/login`, `/auth/refresh` | none (throttled) | Cognito through core |
| `GET /me` | Cognito | Tenant, permanent room, links |
| `POST /rooms/{id}/guest-link/reset` | Cognito (owner) | New guest token; old one answers `link_replaced` |
| `POST /rooms/{id}/media-access` | Cognito or room token | Sets CloudFront signed cookies |
| `POST /uploads` | Cognito | Starts a multipart upload; returns part URLs |
| `POST /uploads/{id}/complete` | Cognito | Completes it; the pipeline starts |
| `GET /titles`, `GET /titles/{key}` | Cognito or room token | Library and title pages (the guest sees what the room allows) |
| `POST /titles/{key}/subtitles/translate` | Cognito or room token | Queues a translation job; 202 with a job id |
| `POST /titles/{key}/subtitles/transcribe` | Cognito or room token | Queues a Transcribe job; 202 |
| `GET /jobs/{id}` | Cognito or room token | Job status |
| `POST /llm/explain` | Cognito or room token | Streamed explanation (SSE) |
| `GET /usage` | Cognito | Token usage for the month |
| `POST /voice`, `POST /photos`, `GET /voice/{id}`, `GET /photos/{id}` | room token | Chat media (3 MB / 2 MB caps, well under API Gateway's 10 MB) |
| The existing subtitle, link, Learn and Play routes | as today, mapped to an authorizer | Ported as they are |

Realtime: Socket.io on `/socket.io` (namespace `/ws`), with the same 74 events as Appendix A of the spec. Not through API Gateway.

**Error cases handled:** 400 invalid body or parameters; 401 missing or expired JWT or room token; 403 wrong tenant, not the owner, or a guest asking for an owner action; 404 unknown room, title or job (also used where 403 would reveal that something exists); 409 a job already running for that title, a duplicate sign-up, or a stale `seq`; 410 a replaced guest link (`link_replaced`, today's behaviour); 413 upload or voice clip too large; 429 API Gateway throttling or `quota_exceeded` from the llm service, with `Retry-After`; 503 the model still loading, with `Retry-After`.

---

## 11. Infrastructure as code

```text
infra/
  bootstrap/            state bucket (S3 backend with lockfile), created once with local state
  modules/
    network/            VPC, 2 AZs, private and public subnets, 1 NAT, S3 and DynamoDB endpoints
    ecr/                3 repositories + a pull-through cache rule for the vLLM image
    ecs-cluster/        cluster, Service Connect namespace, capacity providers
    ecs-service/        one module, used 3 times: task definition, service, roles, logs, autoscaling
    alb/                internal ALB, listener rules, target groups, origin-verify rule
    edge/               CloudFront (VPC origin, OAC, behaviors, key group, headers policy)
    auth/               Cognito user pool, app client, custom tenant attribute
    api/                API Gateway REST API, VPC link, authorizers, usage plans, stage
    data/               DynamoDB tables, S3 buckets, SQS queues and DLQ
    pipeline/           EventBridge rule, Step Functions, Lambdas, MediaConvert role
    observability/      dashboard, alarms, SNS topic for alarm email
    github-oidc/        the GitHub OIDC provider and deploy role
  envs/
    dev/                main.tf wiring the modules; dev.tfvars
```

- **One root module per environment.** Start with `envs/dev` only. Add `envs/demo` later if you want a stable stack for the recording.
- **State** lives in an S3 bucket with S3's native lockfile (`use_lockfile = true`) or a DynamoDB lock table, whichever the course uses. The template says this doesn't count as a service.
- **Not in Terraform, and why:** secret *values* (put with `aws secretsmanager put-secret-value`, so they never sit in state); the model weights' first upload to S3 (a script); Cognito test users for the load test (a script); the state bucket itself (the bootstrap module, applied once).
- **From a fresh clone to a deployed stack:** `cd infra/bootstrap && terraform apply` (once per account) → `scripts/put-secrets.sh` → `scripts/upload-model.sh` → `cd infra/envs/dev && terraform init && terraform apply` → push to `main` (CI builds and deploys the images and the static site) → `scripts/create-test-users.sh`.

---

## 12. CI/CD (GitHub Actions)

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | Every pull request and push | `npm test`; integration tests against DynamoDB Local, MinIO and ElasticMQ; `pytest` for the llm proxy; `terraform fmt -check`, `validate`, `tflint`; Docker builds (no push) |
| `plan.yml` | Pull requests touching `infra/` | `terraform plan` with a read-only OIDC role; posts the plan as a comment |
| `deploy.yml` | Push to `main` | OIDC login → build and push `core`, `llm-proxy`, `worker` to ECR tagged with the commit SHA → `terraform apply -var image_tag=<sha>` (new task definitions, rolling deploy with the circuit breaker and rollback on) → stamp `sw.js` and `aws s3 sync public/` → CloudFront invalidation of HTML and `sw.js` |
| `loadtest.yml` | Manual (`workflow_dispatch`) | Runs the load test (section 16) against dev and uploads the report |

**Authentication:** GitHub's OIDC provider and two IAM roles, a read-only plan role and a deploy role, each trusting only this repository (and only `refs/heads/main` for the deploy role). No access keys in repository secrets. **Automatic deploys:** `main` deploys to dev. If you add a demo environment, gate it with a GitHub environment that needs your approval.

---

## 13. Security

- **Authentication:** owners through Cognito (email verification, password policy, Cognito's own sign-in protection). Partners through the 192-bit room token in their link, which carries no AWS credentials and expires only when the owner replaces it.
- **Authorization:** every API request reaches the backend with a gateway-asserted tenant and role, and every key in DynamoDB and S3 is prefixed by tenant or room. The app checks room membership before every action, as today. CloudFront cookies are scoped to one tenant's prefix. The cross-tenant tests (7.5) prove it.
- **Network:** no public load balancer and no public tasks. The ALB accepts only CloudFront's VPC origin and the API Gateway VPC link, and requires the origin-verify header. Security groups allow core → llm on 8080 only, and llm's vLLM port is bound to localhost.
- **Secrets:** all in Secrets Manager, injected by ECS, rotated by hand. There is no `.env` file in the cloud. Logs keep today's masking (`Problems` masks token-like strings), and the llm service never logs prompts or answers.
- **IAM, one role per compute unit, scoped to ARNs:**

| Role | Allowed |
|---|---|
| core task | `bs-app` read/write (table and LSI ARNs); S3 media bucket prefixes it uses; `sqs:SendMessage` on the two job queues; `secretsmanager:GetSecretValue` on its secrets; `translate:TranslateText` and `polly:SynthesizeSpeech` (these can't usefully be scoped to resource ARNs, so `*` with a region condition); `cognito-idp` actions on the one user pool |
| llm task | `bs-usage` read/write; `s3:GetObject` and `ListBucket` on `bs-models/<model>/*`; `cloudwatch:PutMetricData` with a `cloudwatch:namespace` condition (or none, if metrics go through EMF logs) |
| worker task | SQS receive and delete on its queues; `bs-app` job and subtitle items; S3 `subs/` and `media/` read; `transcribe:StartTranscriptionJob` and `GetTranscriptionJob` |
| Lambda authorizer | `dynamodb:GetItem` on `bs-app` only |
| Ingest Lambdas and Step Functions | `mediaconvert:CreateJob`/`GetJob`; `iam:PassRole` for the MediaConvert role only; `bs-app` `PutItem`; `lambda:InvokeFunction` on their own functions |
| MediaConvert role | Read `uploads/`, write `media/` |
| Task execution role | ECR pull, CloudWatch Logs, the task's secrets |
| GitHub deploy role | ECR push to the 3 repositories; `ecs:RegisterTaskDefinition`/`UpdateService` on the 3 services; `iam:PassRole` for the task roles; `s3:PutObject`/`DeleteObject` on the web bucket; `cloudfront:CreateInvalidation` on the distribution; Terraform state bucket access |

---

## 14. Observability

- **Health:** `/api/health` on core, `/healthz` on llm (healthy only once the model is loaded); ALB health checks; ECS deployment circuit breaker.
- **Logs:** CloudWatch Logs per service, JSON lines, 14-day retention. The existing "Recent problems" capture keeps working inside core.
- **Custom metrics (EMF):** `LLM/Tokens`, `LLM/TTFT`, `LLM/QueueWait`, `LLM/Rejected429`, `LLM/Fallback` (Amazon Translate used); `Rooms/Active`, `Rooms/Sockets`; `Sync/GuestGapMs` (from the guest's existing status reports, which already carry drift); `Jobs/Duration`.
- **Dashboard:** API Gateway requests, 4xx, 5xx and latency; ALB target response time; ECS CPU and memory per service with task counts; the LLM metrics above; SQS depth and age of oldest message; DynamoDB throttles; Step Functions failures.
- **Alarms (to an SNS email topic):** API 5xx over 2% for 5 minutes; LLM p95 TTFT over 5 s; any messages in a dead-letter queue; Step Functions execution failed; core task count below 1; DynamoDB throttles.
- **The app's own Status page** stays as the per-space view (rooms, the guest's connection and sync gap, jobs, usage this month) with links into CloudWatch.

---

## 15. Local development parity

One `docker-compose.yml` replaces all of the laptop compose files. It runs the cloud stack on your machine, for development only:

- `core` and `worker`: the same images as production, pointed at the local stand-ins below by their endpoint settings (`AWS_ENDPOINT_URL_DYNAMODB` and the like, which the AWS SDK reads);
- `llm-proxy` (FastAPI) and `vllm` (CPU image with a small model, or a mock that returns canned completions for fast tests);
- `dynamodb-local`, `minio` (S3) and `elasticmq` (SQS), each with a one-shot init container that creates the tables, buckets and queues;
- A development JWT issuer instead of Cognito (a fixed key pair; core and FastAPI accept it only when `AUTH_DEV=1`).

That gives the same services, ports and code paths as AWS, and it's also what the integration tests run against in CI. MediaConvert, Transcribe and Polly have no local equivalents, so the compose file adds one small `aws-stubs` container that answers their API calls with canned results (a ready-made HLS clip, a short transcript, a silent audio clip). The application code is identical; only the endpoint differs.

---

## 16. Load test plan

**Tool:** k6 (JavaScript, scripted scenarios, built-in SSE handling) or Locust (Python, matches FastAPI). Either is fine. Pre-create 20 Cognito test tenants and log them in before the test starts.

**Scenario A, the LLM tier (the main one):** a mix of 80% chat translations (`/internal/translate` is internal, so drive the same code through a test-only external route or through `explain`) and 20% `explain` requests. Ramp from 1 to 40 virtual users over 10 minutes, hold for 5, ramp down. Measure p50 and p95 latency, time to first token, tokens per second per task, error rate, and the scale-out and scale-in events. Expected story: latency rises, CPU crosses the target, a second and third task start, latency recovers.

**Scenario B, quotas:** one tenant with a small quota hammers `explain` until it receives 429. Afterwards, `bs-usage`'s `used` equals the sum of tokens reported by the responses, with no tenant over quota. This proves the metering is correct under concurrency.

**Scenario C, the realtime tier (optional but cheap):** N simulated rooms, two Socket.io clients each, a `report` every 2 s and a `status` every 2 s, like real players. Increase N until the core task's event-loop lag (the app already measures responsiveness, D-164) passes 50 ms. The result is the capacity of one core task, which turns the single-task limit (7.9) into a number.

**Scenario D, the job tier (optional):** queue subtitle translation for 5 titles at once and watch the worker scale on queue depth.

Record the dashboard during each run; those graphs go in the demo video.

---

## 17. Keeping the bill small

The cost drivers, roughly, at us-east-1 on-demand prices (check the AWS Pricing Calculator before relying on these):

- **The llm task** is the biggest: 8 vCPU / 16 GB on Fargate x86 is about $0.40 an hour, so about $290 a month if left on. Scale it to zero outside working sessions (a Terraform variable plus a scheduled action). This one habit decides the bill.
- **The NAT gateway**, about $0.045 an hour plus data, roughly $33 a month. The S3 and DynamoDB gateway endpoints keep media and weights off it. Alternatives: a small NAT instance, or tearing the stack down between sessions.
- **The internal ALB**, about $0.0225 an hour plus capacity units, roughly $17 a month.
- **The core task** (0.5–1 vCPU, 1–2 GB) is a few cents an hour.
- **MediaConvert, Transcribe and Polly** are billed per minute or per character. A handful of short Creative Commons clips (for example the Blender open films, which also come with subtitles in many languages, ideal for showing translation) costs little.
- CloudFront, API Gateway, Lambda, SQS, DynamoDB on-demand, Secrets Manager and CloudWatch are small at demo scale.

Set an **AWS Budgets** alert at your limit on day one. `terraform destroy` after the recording is the cleanest way to stop all charges.

---

## 18. Milestones (about six weeks to finals)

The order puts a working cloud deployment first and improves it in place, so there is always something demoable.

| Week | Goal | Done when |
|---|---|---|
| 1 (Nov 3–9) | RFC submitted. Bootstrap, network, ECR, ECS cluster, GitHub OIDC. Fork and strip the laptop-only code (section 3); **the core service runs on Fargate** behind the internal ALB and CloudFront, with the static site on S3 (its SQLite file on the task's disk is a stopgap until week 3) | Two browsers join a room through the CloudFront domain and stay in sync |
| 2 | llm service: FastAPI + vLLM CPU in compose, model benchmark, deployed; the OpenAI-compatible client in core; `bs-usage` metering and 429; API Gateway + Cognito for `/api/v1/llm/*` and `/usage` | Chat is translated by vLLM in the cloud; usage counts move |
| 3 | DynamoDB and S3 storage (write-through cache), tenancy, Cognito sign-in proxy, the room-token authorizer, cross-tenant tests | A restart of the core task loses nothing; two tenants can't see each other |
| 4 | Media: presigned multipart upload, EventBridge → Step Functions → MediaConvert, signed cookies, the S3 library | An uploaded clip plays in sync on two devices |
| 5 | SQS worker (subtitle translation, Transcribe), Polly, Amazon Translate fallback, dashboard and alarms, the full deploy workflow | A whole film's subtitles translate in the background and appear live |
| 6 | Load tests and autoscaling tuning, IAM review, demo rehearsal and recording, write-up | Video recorded; load test report saved |

If time runs short, cut from the end of this list: Transcribe, then Polly, then the worker (run translation in core instead). Never cut the llm service, metering, API Gateway + Cognito, or Terraform, because those are the assignment.

---

## 19. The RFC, section by section

The template's rules: fill every section, delete the gray guidance, keep the headings, at least 9 services (IAM and CloudWatch Logs don't count on their own; CloudWatch counts with alarms, dashboards or custom metrics; the state backend doesn't count; ECR counts), include a diagram image, and list handled error codes.

| RFC section | What it needs | Where it comes from | Status |
|---|---|---|---|
| Header table | Status, repository, date | Already filled (repo `Jacob-Tapper-Pitt/BabyStreams`) | Done |
| Team | 2–4 members, owner areas | Only you are listed. The template says 2 to 4, so check with the professor that a solo team is fine (personal projects seem to be the exception) | **Confirm** |
| Summary | One paragraph | Section 2's framing (draft below) | Ready to draft |
| Motivation | Why the cloud | Below | Ready to draft |
| Goals | 3–6 demoable bullets | Below | Ready to draft |
| Non-goals | Scope protection | Section 3's "Off" rows, 7.9, plus: no GPU, single region, no payments, no AWS China region | Ready to draft |
| Architecture | Diagram + one numbered request | `baby-streams-architecture.mermaid` (export it as a PNG at mermaid.live to insert it) + 6.1 | Ready |
| AWS Services | ≥ 9 rows, role + why not the alternative | Below | Ready to draft |
| Data Model | Access patterns first, then keys; S3 layout | Section 9 | Ready |
| API | Method, path, auth, description; error cases | Section 10 | Ready |
| Infrastructure as Code | Layout, state, exceptions, fresh-clone steps | Section 11 | Ready |
| CI/CD | Triggers, OIDC, auto-deploys | Section 12 | Ready |
| Security | Authn, authz, IAM per role, secrets | Section 13 | Ready |
| Observability | Logs, metrics, alarms, health, dashboard | Section 14 | Ready |
| Demo Plan | Format, ~5 minute scenario, goal per step | Below | Ready to draft |
| Risks and Open Questions | What could sink it | Section 20 | Ready |
| Alternatives Considered | ≥ 1 rejected architecture | Section 20 | Ready |
| AI Usage | How AI contributed | Below | **Your call** |

### Drafts for the sections that need prose

**Summary.** Baby Streams is a private watch-together web app for long-distance pairs, especially pairs who read different languages. An owner signs up and gets a private space with a permanent room, then invites their partner with one link that opens in an ordinary phone browser, including from mainland China. In the room they watch the owner's uploaded videos in tight sync (within 0.15 s), chat with automatic English–Chinese translation, add AI-translated subtitles, ask the AI to explain a line, and play games and language exercises together. On AWS, a static frontend on S3 and CloudFront talks to an API Gateway protected by Cognito, a Fargate realtime service runs the rooms, and an LLM service (a FastAPI proxy with a vLLM sidecar) powers translation and explanations, with per-tenant token metering in DynamoDB.

**Motivation.** The existing version runs on the owner's laptop, which must stay on and awake, and reaches the partner in China through a free tunnel whose address changes on every restart (D-18). The laptop's single GPU is shared by video conversion, transcription and translation, so one long job blocks the others. The cloud fixes each of these: a stable address that doesn't depend on a laptop; LLM capacity that grows for bursts (translating a film's subtitles is thousands of lines at once) and shrinks to zero when idle; managed media conversion and storage for uploads; and multi-tenancy, so other pairs can have their own private space.

**Goals.**
- An owner signs up, gets a space and an invite link; owner and partner join the same room through one CloudFront address.
- An uploaded video is converted by a serverless pipeline (S3 → Step Functions → MediaConvert) and plays in sync on two devices, within 0.15 s, shown with the app's own stats overlay.
- Chat between English and Chinese, and a title's subtitles, are translated by our own model (FastAPI + vLLM on Fargate); "Explain this line" streams its answer.
- Every LLM call is metered per tenant in DynamoDB; a tenant over quota receives 429, and usage is visible.
- Under load, the LLM tier scales out and back in, with latency and tokens per second on a CloudWatch dashboard.
- A push to `main` builds, pushes to ECR and deploys through GitHub Actions with OIDC; all infrastructure is Terraform.

**AWS Services (a suggested set of 12; the first 10 are the critical path).**

| # | Service | Role in our system | Why this and not an alternative |
|---|---|---|---|
| 1 | Amazon CloudFront | The one address the browser uses: static site, media, API and WebSocket paths | The app requires one origin (China); CloudFront can route by path to S3, API Gateway and a private ALB, which an S3 website or API Gateway alone can't |
| 2 | Amazon S3 | Static site; uploads, HLS packages, subtitles, chat media | Durable, cheap, private behind CloudFront; replaces the laptop's `data/` and `videos/` folders. EFS was considered for files, but nothing needs a shared POSIX file system |
| 3 | Amazon API Gateway (REST) | The external API: Cognito and room-token authorizers, throttling, streamed LLM responses | A REST API rather than an HTTP API, because usage plans (per-tenant throttling) and response streaming exist only for REST APIs |
| 4 | Amazon Cognito | Owner accounts and JWTs | Managed sign-up, verification and tokens that API Gateway validates natively, instead of keeping today's hand-written password sessions |
| 5 | Amazon ECS on Fargate | Three services: core (rooms, sync, chat), llm (FastAPI + vLLM), worker (jobs) | Long-lived processes with timers and WebSockets, without managing servers; Lambda can't hold a room's state or a WebSocket |
| 6 | Amazon ECR | Images for core, llm-proxy and worker; a pull-through cache for vLLM | Private, in-region, pushed by CI with OIDC; avoids Docker Hub's rate limits on cold starts |
| 7 | Amazon DynamoDB | Token metering and quotas (`bs-usage`); application state (`bs-app`) | Atomic conditional counters for quotas; the app's newer state is already key–value; no always-on database instance like RDS |
| 8 | Elastic Load Balancing (ALB) | Internal entry to the services; WebSocket to core; health checks | Path routing to several services and WebSocket support; an NLB can't route by path |
| 9 | Amazon SQS | Background jobs (subtitle translation, transcription), with a dead-letter queue | Decouples long jobs from the realtime task and lets the worker scale on queue depth; replaces the in-memory queue that was lost on restart |
| 10 | Amazon CloudWatch | Dashboard, alarms and custom metrics (tokens/s, time to first token, sync gap) | Native to ECS, API Gateway and Lambda; counts because we use alarms, a dashboard and custom metrics |
| 11 | AWS Step Functions | The upload pipeline: probe → MediaConvert → register → notify | Visible, retryable steps for a long workflow, instead of chaining Lambdas by hand |
| 12 | AWS Elemental MediaConvert | Converts uploads into the HLS ladder the player already plays | No GPU on Fargate; converting a film on CPU in a task would take far longer |
| (13) | AWS Lambda | Room-token authorizer; the pipeline's probe and register steps | Small, event-driven pieces that don't belong in a long-running service |
| (14) | AWS Secrets Manager | Signing keys, the CloudFront private key, API keys | Injected into tasks by ECS; nothing in git or Terraform state |
| (15) | Amazon Translate / Polly / Transcribe | Fallback translator; Learn's voice; subtitles from speech | Managed, pay-per-use, no GPU needed; the laptop version's GPU models can't run on Fargate |

Listing 12 to 15 rows is fine (the template says "at least 9"), but promise only what you will build. Rows 11 and 12 are the first to cut if time is short. In that case, convert uploads in the worker with today's `prepare.js` on CPU.

**Demo plan (recorded video, about 5 minutes).**
1. (0:00) Sign up as an owner in any browser; the space and room appear. The partner opens the invite link on a phone. *Goal 1.*
2. (0:40) Upload a short Creative Commons film; show the Step Functions execution in the console; the title appears in the room. *Goal 2.*
3. (1:30) Play it; both screens in sync; open the stats overlay showing the gap. *Goal 2.*
4. (2:00) Chat in English and in Chinese; translations appear. Start "Translate subtitles to Chinese"; the track grows while the film plays. Tap a line → **Explain** streams in. *Goal 3.*
5. (3:00) Open the usage page and the `bs-usage` item in the DynamoDB console; push a test tenant over its quota and show the 429. *Goal 4.*
6. (3:40) Run the load test (sped up); the dashboard shows tasks going from 1 to 3 and back, with latency. *Goal 5.*
7. (4:30) Change a string, push to `main`, and show the workflow run and the ECS rolling deploy (sped up). *Goal 6.*

**AI usage.** The template asks you to say how AI contributed. This project was built with Claude over many sessions (the code, the spec and its tests), and this plan was drafted with Claude after a full read of the code and spec. State that plainly, along with what you decided and did yourself. It's your call how to word it.

---

## 20. Risks, open questions and alternatives

### Risks

1. **vLLM on Fargate CPU** is the biggest technical unknown: throughput with a 1.5B model, the shared-memory requirement (Fargate has no `--shm-size`; tmpfs mounts may cover it), and cold starts of several minutes while weights load. *Mitigation:* prove it in week 1–2 with the exact image; keep a warm task for the demo; Amazon Translate as the fallback so chat never waits for the model.
2. **Reaching China through CloudFront.** `*.cloudfront.net` over HTTPS is generally reachable but has no mainland edge locations, so it's slower and occasionally disrupted. In-country delivery needs an ICP licence, which is out of scope. *Mitigation:* test from the guest's phone early. Keep an optional second address: a `cloudflared` sidecar task that tunnels to the internal ALB, which the app's address-book design (§6.4) already anticipates.
3. **Scope.** The full app can't be ported in six weeks. *Mitigation:* the cloud scope in section 3, and the cut order in section 18.
4. **Cost.** An always-on llm task or a forgotten stack runs up a bill fast. *Mitigation:* scale to zero, AWS Budgets alerts, `terraform destroy` after recording.
5. **The account type.** If the course uses AWS Academy Learner Lab, some of this may be blocked (creating IAM roles and OIDC providers, Cognito, MediaConvert). This needs answering before anything is built.
6. **The single core task** caps concurrent rooms, and its restart drops connections (clients reconnect and restore paused, as today). *Mitigation:* measure capacity in the load test; state it as a non-goal.
7. **Content and privacy in a multi-tenant service.** Uploads are the owner's own content; there's no moderation. A Chinese user's data is processed in a US region. *Mitigation:* demo only with Creative Commons media; say so in the non-goals.

### Questions worth asking in review

- Is a one-person team acceptable for a personal project, given the template's "2 to 4 members"?
- Does the course's reference vLLM setup run on Fargate CPU with a particular image and model, and can we reuse its task definition?
- Is it acceptable that the realtime path uses CloudFront → ALB instead of API Gateway, since API Gateway can't carry Socket.io?
- Are Transcribe, Polly and Translate welcome as extra services, or does the course prefer that all AI go through vLLM?

### Alternatives considered (for the RFC)

1. **API Gateway WebSocket API + Lambda for realtime, instead of Socket.io on Fargate.** Rejected: the sync engine and the game engine run server-side timers (500 ms hold checks, 10 s backstop broadcasts, game clocks, synchronized starts) and keep each room's state in one ordered authority (D-01, D-63). Lambda is stateless and can't hold those timers, so every report (one every 2 s per person) would become a DynamoDB round trip, and the 1,290-line `realtime.js` would be rewritten.
2. **GPU inference (ECS on EC2 G instances, or SageMaker) instead of vLLM on Fargate CPU.** Better quality (the 7B model the app uses today) but an always-on GPU instance, GPU quota requests on a new account, and the course specifies Fargate. Kept as a future change: the llm service's backend URL is configuration.
3. **Jellyfin on an EC2 GPU instance for live transcoding, instead of MediaConvert.** Rejected: an always-on GPU server, and there's no Downloads folder in the cloud. The project's own experience is that prepared copies are the most reliable way to play in China (D-138).
4. **RDS PostgreSQL instead of DynamoDB for application state.** Closer to today's SQLite, but an always-on instance and connection management. The app's newer data is already key–value, and DynamoDB is required for metering anyway.
5. **Keep Cloudflare's tunnel as the only front door.** It's proven from China, but the course asks for S3/CloudFront, and the tunnel's address changes. Kept as the optional fallback address.

---

## 21. Decisions I need from you

1. **Which AWS account will you deploy into** (AWS Academy Learner Lab, a personal account, or a course-provided account), and what budget? This decides whether Cognito, OIDC roles and MediaConvert are even allowed. It's the one answer I need before turning this into the RFC.
2. **Multi-tenant (recommended) or single-tenant.** Single-tenant is less work (skip 7.5) but makes Cognito and metering feel thin.
3. **Will the real partner in China be in the demo?** If yes, test CloudFront from their phone in week 1.
4. **A custom domain or the default `*.cloudfront.net`.** A domain needs Route 53 and ACM and costs a little.
5. **Which course, 1660 or 2060**, since grading rigor differs.

Once these are settled, I can fill in `rfc-0001-project-proposal-template.docx` directly with these drafts and the diagram.
