# Baby Streams Cloud: specification

What this edition is, as built. The proposal is RFC 0001 (`docs/rfc-0001.docx`); the design reasoning is in `docs/AWS-PLAN.md`; the work list and its state are in `docs/CLOUD-PORT.md`. The laptop version it was forked from is documented in `docs/laptop/` (history; decision numbers like D-118 in the code refer to it).

## 1. What it is

A private watch-together space for two people far apart, built for a couple in the US and in mainland China: one owner and one partner per space, in English and Chinese. The owner signs up, uploads videos, and sends one link. The partner opens it in an ordinary phone browser (often from WeChat) and is in the same room, on the same frame.

Each owner's space is private: their room, their library, their AI use. Nothing of one owner's is visible to another (§6).

## 2. Modes

A room has three modes, switched from the pill in its top bar (the host switches; the guest asks):

- **Cinema.** Watch together in sync (within about 0.15 s). The owner's uploads, pasted HLS or MP4 stream links (passed through the space so they play from China), and the host's screen share. Continue watching, a shared watchlist, hidden titles, a planned time.
- **Play.** Games for two, on the server: Would You Rather, Draw & Guess, How Well Do You Know Me, the Daily Question, Gomoku, Connect Four, Reversi, chess, Chinese chess.
- **Learn.** Each other's language: flashcards from your own chats and words, spaced repetition (FSRS), tones for Chinese, the server's voice (Amazon Polly). Speaking cards need a quick speech recognizer and are off (a stretch goal).

Not in this edition (they were in the laptop version): Music, Karaoke, Explore and Play's Explore Duel, internet radio, YouTube, OBS streaming.

## 3. In every mode

- **Chat**, translated between English and Chinese by our own model (FastAPI + vLLM), Amazon Translate when the model can't; reactions, typing, "seen", photos, voice messages (their words written out by Amazon Transcribe and translated).
- **Calls**: voice and video (WebRTC; TURN credentials from Secrets Manager).
- **Subtitles**: upload (SRT, VTT, ASS; bilingual files split), timing, two at once, styling, OpenSubtitles search; translated by our own model as a background job (the track grows while you watch); made from the speech by Amazon Transcribe (uploads only).
- **Explain this line**: paused on a subtitle, the model explains it in the reader's language (the guest in Chinese, the host in English), streamed.
- **Chat is never stored or logged** (D-07). The AI service logs token counts, never text.

## 4. The interface

One identity across the pages: the airmail world of a long-distance couple.

- **The start page** (light): paper `#F2F4F8`, ink `#22213A`, airmail blue `#24479B` for actions, airmail red `#C33C3C` and blue in the envelope's stripes, lamp yellow `#E9A93A` only for "on now". The partner's link is an airmail envelope whose postmark shows both clocks ("9:14 pm here, 10:14 am in Beijing"). Signed out: "A room for two, wherever you both are", and sign in or create an account.
- **The room** (dark, a cinema at night): night indigo `#16152A`, the lamp yellow as its one accent, the two people in soft airmail red (host) and blue (guest).
- Type: an old-style serif for headings (with Chinese serif fallbacks), the system sans for text (with PingFang and Microsoft YaHei). No web fonts, CDNs or third-party scripts: every page loads from mainland China as it does anywhere.

## 5. Owners and partners

- **Owners** have accounts (Amazon Cognito): sign up with an email and password, confirm with an emailed code, sign in; "sign out everywhere". The browser talks only to this site; the server talks to Cognito. An owner's tenant id is their Cognito `sub`.
- **Partners** have no account: the invite link (`player.html?room=…&role=guest&token=…`) carries a 192-bit token. The owner can replace it; the old one stops working. A guest's bookmarked link never changes otherwise.
- Each owner gets one permanent room on first sign-in, and may make separate one-off rooms (forgotten two days after they empty).

## 6. Privacy between owners

Every room, upload, link, subtitle track and job records its owner. A room plays only its owner's titles; a request for another owner's anything is answered as if it didn't exist (404). Checked by `tests/api.test.js` ("tenants: one owner can reach nothing of another's").

## 7. Media

- **Uploads** go from the owner's browser straight to S3 in 16 MB parts (up to 160 GB), resumable; the server never carries the bytes. S3's own list of parts completes it.
- **Videos that play as they are** (an MP4 with H.264 and AAC, or WebM, checked by the browser before uploading) aren't converted: they're stored where they play and are ready the moment the upload finishes.
- **Conversion**, for everything else (AWS): S3's event → EventBridge → Step Functions: probe (the worker, ffprobe; text subtitle tracks extracted) → MediaConvert (CMAF HLS: 1080p when the source has it, and 540p H.264; one AAC rendition per audio language; a poster) → registered → the room is told. Locally the worker converts with ffmpeg instead (one rendition).
- **Playback**: CloudFront serves `/media/<owner>/…` from S3, opened by signed cookies (6 hours) that the player asks for on joining. Pasted links and screen shares go through the core service with its own signed tokens.
- Voice messages and photos are kept (no automatic deleting), readable only by the room's two people.

## 8. Background jobs

Kept in DynamoDB, sent through SQS (a high queue for what a room is watching now, a low one for the rest), done by the worker service: subtitle translation, Transcribe, voice transcripts, the pipeline's probe, and locally the conversion. The worker reports to the core service, which keeps the job and makes the tracks. Owners see, cancel and retry their own jobs on the status page.

## 9. The AI

The llm-proxy (FastAPI) in front of vLLM (a small Qwen model on CPU; Fargate has no GPU): chat first, then explanations, then subtitle batches; at most a few requests per owner at once; structured output so a subtitle batch comes back with exactly as many lines as it went in. Each owner has a monthly token quota in DynamoDB (`bs-usage`), reserved before each call and settled after; over quota, the answer is 429 and Amazon Translate takes over. "This month's AI" on the start page shows the use.

## 10. Where it runs

- **AWS** (RFC 0001): CloudFront, S3, API Gateway with Cognito and a Lambda authorizer, ECS on Fargate (core, llm, worker), ECR, DynamoDB, an internal ALB, SQS, Step Functions, MediaConvert, Transcribe, Polly, Translate, Lambda, Secrets Manager, CloudWatch. Defined in Terraform; deployed by GitHub Actions.
- **Locally**: `docker compose up --build` runs the same images against stand-ins (DynamoDB Local, RustFS for S3, ElasticMQ for SQS, a mock model, and in-process stubs for Cognito, Polly, Translate and Transcribe). See the README.

## 11. Tests

`npm test` (the Node unit and API tests, against in-memory fakes of every AWS service); `python3 -m unittest discover -s tests -t .` in `llm-proxy/`. The AWS wrappers' contract tests also run against the local stack with `AWS_CONTRACT=1`.
