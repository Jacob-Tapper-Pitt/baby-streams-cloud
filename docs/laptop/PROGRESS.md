# Implementation progress

Companion to `docs/SPEC.md`. Updated at the end of every work session so the
next one starts exactly where this one stopped. Newest session first.

## Current phase: 5 — Our room and the library (core built; first real run on the host)

### Phase 5 status

| Item (spec 13, 7.7) | Status | Notes |
|---|---|---|
| SQLite storage, migration from `rooms.json` / `check-reports.json` (5.4) | ✅ Done | `lib/db.js`; EXCLUSIVE + WAL for the Windows-drive mount; nightly `VACUUM INTO` backups, 14 kept. Links and subtitles still files (D-44) |
| Host sign-in sessions, lockout, device list (13.1) | ✅ Done | `lib/auth.js`; start page lists devices with Sign out |
| Our room: permanent, never swept, guest-link reset (13.2) | ✅ Done | Links in `data/our-room.txt`, printed by `start.sh` |
| Rooms with nothing playing; title cache so library rooms wait instead of "removed" (D-41) | ✅ Done | |
| In-room Library tab, Continue watching (13.3, 13.5) | ✅ Done | Guest sees titles watched together unless allowed to browse |
| Watchlist and typed requests, reorder, badge (13.4) | ✅ Done | |
| History, resume, finished at 92% (13.5) | ✅ Done | |
| Shows grouped from file names; next-episode countdown and autoplay (13.5, D-46, D-50) | ✅ Done | |
| Start page rebuilt around sign-in and Our room (14.1) | ✅ Done | |
| Framework-free HTTP; harness runs the real routes (D-42) | ✅ Done | Express removed |
| Title pages, Hide (13.3) | ✅ Done | Hide is enforced by the server |
| Recently added / Movies / Shows rows (13.3) | ✅ Done | Sections in the room's Library tab (0.16) |
| Display colors (13.2) | ⬜ Later | Names work |
| Uploads (7.7) | ⬜ Next | |
| "Continue within 1 s after closing both apps" test (13.7) | ⬜ Next | |

### Phase 4 status

| Item (spec 7.4) | Status | Notes |
|---|---|---|
| Compose: `jellyfin` (12.x), internal only, Downloads read-only, cache on a Linux volume | ✅ Done | `docker-compose.library.yml`; turned on by `LIBRARY_DIR` (`./enable-library.sh`) |
| GPU for Jellyfin, incl. WSL2 library mount | ✅ Done | `docker-compose.library.gpu*.yml`, added automatically by `scripts/compose-files.sh` |
| Automatic first-run setup (wizard, admin, key, NVENC, library) | ✅ Done | Idempotent; retries while Jellyfin boots |
| Catalog, unfinished-download filtering, posters, scans | ✅ Done | Partial extensions + files changed in the last 2 min hidden; scan every 15 min and on demand |
| Per-viewer streams, guest bitrate ceiling, session cleanup | ✅ Done | Remux when compatible; idle streams stopped after 60 s |
| Signed relay for Jellyfin's playlists | ✅ Done | Keys stripped; only Jellyfin's own URLs |
| Embedded text subtitles → subtitle system | ✅ Done | On first watch |
| Catalog behind the host password | ✅ Done | D-38 |
| Own adaptive quality for transcodes (7.8) | ✅ Done | Ladder L1–L4 under the guest ceiling; peak-hour start; badge + Settings choice; reload at the current spot (seamless switching still to do) |
| Image-subtitle burn-in (PGS) | ⬜ Later | |
| Seamless switching (8.8) | ⬜ Later | |

### Phase 3 status

| Item (spec section) | Status | Notes |
|---|---|---|
| Subtitles: ingest, storage, timing, dual, styling, rendering, UI (9) | ✅ Done | |
| Protected fetcher, streaming mode (7.5, 16.1) | ✅ Done | `safeOpen` / `safeFetch`; `allowPrivate` only for tests |
| Pasted links: probe, store, relay with per-URL signatures, playlist rewriting, byte ranges, segment cache (7.5) | ✅ Done | `lib/providers/links.js`; AES-128 keys relayed; DRM and empty playlists refused |
| Start page "Add a link", links in the library (7.5) | ✅ Done | Referer / User-Agent under Advanced |
| Player HLS engine: hls.js ⇄ native, error recovery (7.3) | ✅ Built, ⏳ verify on host | hls.js can't decode H.264 in the sandbox's Chromium; relay chain tested in-browser |
| Stats overlay (8.12.4) | ✅ Done | `i` key or Settings → Show playback stats |
| Live-link sync (8.10) | ✅ Done | Wall-clock timeline; exact with date stamps (tested via a shared start date); edge fallback ≈ one segment |
| Paste a new link (7.5) | ✅ Done | Start page Replace button; host's player offers it when a stream fails; everyone reloads in place |
| Stream's own subtitle tracks (9.3) | ✅ Done | WebVTT renditions imported, aligned by X-TIMESTAMP-MAP |
| Direct (non-relay) delivery mode (7.5) | ⬜ Later | Relay is the safe default for China |
| Traditional → Simplified; ASS styling with JASSUB (9) | ⬜ Later | Need packages at image build |

### Test status (end of the 2026-10-24 session)

| Suite | Result |
|---|---|
| `npm test` (unit, contract, HTTP app, real `server.js` boot + restart, quality, follow controller, holds, socket visibility, status) | 89/89 (8 clean runs, 2 under load; the one-off failure is most likely the server-boot test's 5 s budget, now 15 s with a free port) |
| Browser: Wait for each other (`hold_e2e.py 80 40`) | 4/4 three runs (made deterministic: the jump always goes past what the guest has downloaded) |
| Browser: sync 150 ± 100 / 300 ± 250 | 14/14 / 14/14 |
| Browser: features, start page, Our room, status page | 11/11, 19/19, 24/24 (three runs), 8/8 |
| Browser: screen sharing (`E2E_HLS_STUB=1 share_e2e.py`) | 10/10 |
| `tests/screenshare.test.js` (real ffmpeg) | 3/3, three runs |
| Browser: Phase 1, subtitles, links, live, library | 12/12, 15/15, 12/12, 4/4, 5/5 |
| Browser: library starting after a restart (`E2E_LIBRARY_OFFLINE=1`) | 3/3 (reaches the HLS engine; the sandbox has no hls.js) |
| Browser: chat, voice and photos (`E2E_VOICE_GRACE_MS=500`, fake microphone) | 15/15 (four runs); after the host skips back the guest is 0.04-0.07 s off |
| Browser: quality (`E2E_HLS_STUB=1`, an hls.js stand-in) | 10/10 (incl. the held picture) — after switching to 480p the guest was 0.05 s from the host |

### Known issues

1. On a very bad link, the first play of a session starts up to ~0.5 s apart and converges within a few seconds (synchronized start needs a prior play on the page).
2. On a very bad link, right after the *host* reloads, the guest can be ~0.6 s off for a moment.
3. Live streams without date stamps are synced to within about one segment.
4. HLS playback through hls.js and iPhone's native HLS is built but not yet run on real devices.
5. Jellyfin itself, its NVENC transcoding inside WSL2, and the merged Compose configuration have only run against a fake; the first real run is on the host.
6. `node:sqlite` on Docker Desktop's Windows-drive mount is untested on the real machine. If the log says the database couldn't open or is locked, move `DATA_DIR` to a Linux volume (and report it).
7. The socket.io package itself has never run here (stand-ins only); the first real check is your first `./start.sh`.



### For the host to verify on the real machine

1. `./start.sh` rebuilds the image (no Express any more). It should end by printing your start page, Our room and the guest link. If the app doesn't answer, run `docker compose logs app | tail -40`.
2. Open `http://localhost:3000` and sign in. The Our room card shows the guest link. Send it with **Copy for WeChat**.
3. Pick a title, choose **Watch in our room**, and press play once your guest is in. Check that the guest follows.
4. Restart (`./stop.sh && ./start.sh`). The guest link stays the same unless the quick tunnel's address changed. A library title shows "Getting the library ready…", then plays.
5. Ask the guest to type a request under 接下来 (Up next). It should appear on your watchlist.
6. Still open from before: hls.js and iPhone HLS on real devices, Jellyfin's NVENC inside WSL2, and the guest's `/check` report.

### How to rerun the browser tests

`tests/e2e/browser/run.sh <script>.py [latencyMs] [jitterMs]` — scripts: `smoke.py`, `sync_e2e.py` (try `150 100` and `300 250`), `features_e2e.py` (`80 40`), `home_e2e.py`, `ourroom_e2e.py`, `phase1_e2e.py` (`150 100`), `subtitles_e2e.py`, `links_e2e.py`, `live_e2e.py`, `library_e2e.py`, `theater.py`; and `E2E_LIBRARY_OFFLINE=1 … pending_e2e.py`. Fixtures are generated by `make-fixtures.sh` on first run.

## Next session — plan

**Start with `docs/HANDOFF.md`** (state, next steps, the sandbox's lessons).

M6, part 2: word-timed lyrics (QQ Music, Kugou), readings (pinyin, jyutping, romaji, Korean romanisation), translation per viewer (Chinese lyrics into English with the chat translator, by line, cached). Then M7 (karaoke core).

## Session log

### 2026-10-30 (eighty-eighth session)

- A link's subtitles from speech failed ("Invalid data"): read through the relay now, disguised segments cleaned (D-205).

### 2026-10-29 (eighty-seventh session)

- Learn L3–L4 (D-203, D-204); the whole suite swept (75 browser suites), its findings fixed. Unit 236/236; layout 18/18.

### 2026-10-28 (eighty-sixth session)

- Learn L2 (D-202). Unit 229/229; Learn's voice 8/8.

### 2026-10-28 (eighty-fifth session)

- Learn L1 (D-201). Unit 227/227; Learn 13/13.

### 2026-10-28 (eighty-fourth session)

- Trips, tours (D-199); Explore Duel (D-200). Explore complete. Unit 224/224.

### 2026-10-28 (eighty-third session)

- Explore E2–E3 (D-198). Unit 223/223; places 13/13.

### 2026-10-28 (eighty-second session)

- The build plan (23.11); Explore E1 (D-197). Unit 221/221; Explore 9/9.

### 2026-10-28 (eighty-first session)

- Chess and Chinese chess (D-196), perft-checked; more games proposed. Unit 218/218; 7/7.

### 2026-10-28 (eightieth session)

- Know Me, the Daily Question, Gomoku, Connect Four, Reversi, setting aside (D-195). Unit 213/213; 12/12.

### 2026-10-28 (seventy-ninth session)

- Draw & Guess and Draw together (D-194). Unit 206/206; drawing 14/14 ×4.

### 2026-10-28 (seventy-eighth session)

- Part 23 specified (D-192); Play's foundations and Would You Rather (D-193). Unit 204/204; Play 12/12.

### 2026-10-28 (seventy-seventh session)

- Duets (D-191). Unit 201/201; duets 5/5 ×3.

### 2026-10-28 (seventy-sixth session)

- Karaoke's key change (D-190). Unit 200/200; all 62 browser suites (the muted-guest timing check misses on this one-core machine, as the release before did).

### 2026-10-27 (seventy-fifth session)

- Lyrics that sync themselves; scoring and its show; the Hall of fame (D-189). Unit 199/199; scoring 6/6 (in tune: 100).

### 2026-10-27 (seventy-fourth session)

- Cinema's audio tracks (D-188); all 60 browser suites passing; a pattern sweep. Unit 197/197.

### 2026-10-27 (seventy-third session)

- The host's report (D-187): mechanics and Karaoke's controls. All suites passing.

### 2026-10-27 (seventy-second session)

- The host's report (D-186): the visualizer from server envelopes; radio's tuner and sync; Karaoke's stage (the music video, no lyrics, countdown, who sings), and three real bugs found on the way (the video's packaging clearing a karaoke track, lyrics from Music's queue in Karaoke, Karaoke's clock). All suites passing.

### 2026-10-27 (seventy-first session)

- Pinyin (D-185, from the host's Unihan file); Karaoke's speaker mode. Unit 196/196; speaker mode 7/7 (a real call).

### 2026-10-27 (seventieth session)

- Singing in Karaoke (D-184); the wording guard. Unit 195/195; karaoke singing 7/7.

### 2026-10-27 (sixty-ninth session)

- Lyrics part 2 (D-182), Karaoke part 1 (D-183). Unit 193/193; lyrics 9/9; karaoke 7/7; music, extras, races, modes, cats, YouTube, radio, Our room, features all passing.

### 2026-10-27 (sixty-eighth session)

- D-180 (album art, Radio off by default, the audio chain, translucency), D-181 (lyrics). Unit 190/190; lyrics 5/5; music_extra 8/8.

### 2026-10-27 (sixty-seventh session)

- M5, Internet radio (D-179). Unit 188/188; radio listening 6/6; radio builder 6/6; music 13/13; music_extra 7/7; Ours 6/6; music folder 7/7; modes 14/14. The boot test caught a start-up crash (fixed).

### 2026-10-27 (sixty-sixth session)

- Memory and CPU (D-178): Resources card, leaner defaults, `limit-wsl-memory.sh`. Unit 185/185; status 9/9.

### 2026-10-27 (sixty-fifth session)

- D-175–D-177. The previous session's held-back work released once its "regressions" turned out to be a full test disk and a test that bypassed the room's play.

### 2026-10-27 (sixty-fourth session)

- Chat translation rebuilt (D-174); the sleep timer confirmed working (its test fixed). Unit 182/182; chat translation 7/7 + 1/1; music_extra 7/7; chat 15/15; voice transcripts 2/2; chat focus 7/7; music 13/13.

### 2026-10-27 (sixty-third session)

- D-172 (two people at once), D-173 (the visualizer, levelling, sleep, dedications, Radio). music_extra 5/7 (sleep's pause on the host's page: known, next).

### 2026-10-27 (sixty-second session)

- Music's queue and screen (D-171). Unit 178/178; music 13/13; modes 14/14; Our room 25/25; sync 14/14; features 11/11; YouTube 22/22; chat 15/15; call 8/8; hold 4/4; audio settings 12/12.

### 2026-10-27 (sixty-first session)

- M4 begun (D-170): each mode's own title; audio-only YouTube packages. Unit 175/175; YouTube 22/22; modes 14/14; Our room 25/25; features 11/11.

### 2026-10-27 (sixtieth session)

- D-169: playlist rows; update.sh (backup, removals, versions); the `app_cache` volume. Unit 174/174; YouTube 22/22.

### 2026-10-27 (fifty-ninth session)

- YouTube kept compact (D-168). Unit 173/173; YouTube 21/21; prepare 9/9; status 8/8; Our room 25/25.

### 2026-10-27 (fifty-eighth session)

- D-167 (YouTube audio, autoplay, playlists). Unit 171/171; YouTube 21/21; audio tracks 5/5; links 12/12; Our room 25/25; features 11/11 and sync 14/14 (each once on a re-run, after a timing miss).

### 2026-10-27 (fifty-seventh session)

- The host's second report (D-165, D-166). Unit 170/170; YouTube 15/15; radio builder 6/6; status 8/8; Our room 25/25; features 11/11.

### 2026-10-27 (fifty-sixth session)

- The site's slowness (D-164): intro detection and the radio on worker threads; the responsiveness monitor. Unit 168/168.

Regression: status 8/8; radio builder 6/6; features 11/11; Our room 25/25; modes 14/14.

### 2026-10-27 (fifty-fifth session)

- The host's report after M3 (D-161–D-163): YouTube 403 and slow search; the radio archive; episode names; the Status card layout; the search box; the phone top bar; the screen-sharing note.

Regression: unit 166/166; YouTube 15/15; status 8/8; library 5/5; Our room 25/25; features 11/11; share 12/12; modes 14/14; sync 14/14; radio builder 6/6.

### 2026-10-27 (fifty-third and fifty-fourth sessions)

- M3, YouTube in Cinema (D-159): unit 4/4; `youtube_e2e.py` 15/15.
- Case-safe names on disk (D-160).

Regression: unit 162/162; subtitles 15/15; subtitle chain 6/6; links 12/12; subtitle removal 3/3; prepare 9/9; status 8/8; features 11/11; Our room 25/25; sync 14/14; skip 8/8.

### 2026-10-27 (fifty-second session)

- M2, the radio catalogue builder (D-158): `tests/radio.test.js` 8/8; `radio_builder_e2e.py` 6/6.

Regression: unit 158/158; status 8/8; modes 14/14; Our room 25/25; features 11/11; sync 14/14.

### 2026-10-27 (fifty-first session)

- M1 complete:
  - the cat cast (D-155): `cats_e2e.py` 6/6;
  - Audio settings (D-156) and lock-screen controls (D-157): `audiosettings_e2e.py` 12/12.

Regression: unit 150/150; modes 14/14; call 8/8; chat 15/15; features 11/11; Our room 25/25; sync 14/14; status 8/8.

### 2026-10-27 (fiftieth session)

- Part 22 specified and finalised with the host (0.48–0.54).
- M1 begun:
  - modes (D-154): `modes_e2e.py` 14/14, plus a unit test;
  - the colours-after-restart fix.

Regression: unit 150/150; features 11/11; Our room 25/25; colours 5/5; chat 15/15; sync 14/14; polish 9/9; chat focus 7/7; render 5/5.

### 2026-10-26 (forty-eighth and forty-ninth sessions)

- Short intros (D-144): intro detection 4/4.
- Job logs (D-145): unit test; transcription 7/7 with the Log.
- Full re-check, all 46 browser suites, each with its settings, all passing: smoke, home, hold, roomlink, library, audio, smooth, live, links, sync, sync mode, features, Phase 1, Our room, chat, chat focus, colours, polish, render, subtitles, subtitle removal, ASS, JASSUB, subtitle chain, OpenSubtitles, transcription, voice, call, quality, audio tracks, burn, skip, share (both modes), OBS, prepare, auto-prepare, title page, status, together, upload, expired links, resume, pending, theater.
- The harness skips the smooth-copy space check (the sandbox disk is nearly full).

Unit 149/149.

### 2026-10-26 (forty-seventh session)

- Title page (D-141): `titlepage_e2e.py` 5/5.
- Colours (D-142): `colours_e2e.py` 5/5.
- OBS (D-143): `obs_e2e.py` 5/5.

Regression: unit 146/146; share 16/16; features 11/11; Our room 25/25.

### 2026-10-26 (forty-sixth session)

- Auto-prepare tested end to end (D-139): `autoprep_e2e.py` 4/4. Switching it on acts at once.
- The screen share's backup rests (D-140): `share_e2e.py` 16/16, and 12/12 without WebRTC.
- Jobs card wording.

Regression: unit 146/146; call 8/8; status 8/8; features 11/11; Our room 25/25; sync 14/14; prepare 9/9.

### 2026-10-26 (forty-fifth session)

- Smooth copies (D-138): the packager checked by hand (two levels with aligned 4.0 s segments, audio renditions with languages, decodes); `prepare_e2e.py` 9/9, a real ffmpeg package through to Remove.
- Automatic next-episode preparation (D-139): reviewed, not yet tested end to end.

Regression: unit 146/146; quality 14/14; audio tracks 5/5; burn 4/4; skip 8/8; sync 14/14 (×2, after one miss); features 11/11; Our room 25/25; render 5/5; polish 9/9.

### 2026-10-26 (forty-third and forty-fourth sessions)

- JASSUB (D-135): `jassub_e2e.py` 6/6. Three root causes found by instrumenting: the font's family name, lazy font loading, and the test pattern fooling pixel checks.
- Job controls (D-136): unit test.
- Uploads (D-137): API test, `upload_e2e.py` 6/6 (including a dropped piece).

Regression: unit 146/146; home 19/19; status 8/8; features 11/11; Our room 25/25; transcribe 6/6; voice 2/2.

### 2026-10-25 (forty-second session)

- AI chat translation (D-132): unit test.
- Voice transcripts (D-133): `voice_tx_e2e.py` 2/2, after fixing two arrival-order races and a helper that was out of scope.
- Expired links (D-134): `link_expire_e2e.py` 3/3, both resuming at 122.9 s.
- The harness now prints job failures.

Regression: unit 144/144; chat 15/15; links 12/12; features 11/11; Our room 25/25; transcribe 6/6; burn 4/4; render 5/5.

### 2026-10-25 (forty-first session)

- Picture subtitles burned in per viewer (D-130): a unit test against the fake Jellyfin, whose listing now includes a PGS stream; `burn_e2e.py` 4/4.
- Styled ASS (D-131): `ass_e2e.py` 6/6 (placement, colours, positioned line, clearing the controls, own-look off), checked by screenshot.

Regression: unit 143/143; subtitles 15/15; removal 3/3; features 11/11; Our room 25/25; render 5/5; audio tracks 5/5; quality 14/14; subtitle chain 6/6.

### 2026-10-25 (fortieth session)

- Resume after the background (D-129): `resume_e2e.py` 4/4. The previous version fails it (stuck on episode 1 for 20 s), which proves the test reproduces the bug. Note: the harness's socket stand-in lives at `/fake-ws`.

Regression: unit 142/142; sync 14/14; sync mode 11/11; hold 4/4; features 11/11; Our room 25/25; call 8/8; render 5/5; Phase 1 12/12; quality 14/14; share 13/13; pending 3/3.

### 2026-10-25 (thirty-ninth session)

- Chat focus on phones (D-127): `chatfocus_e2e.py` 7/7 (instant; with a simulated 420 px keyboard the box is at its edge; typing moves nothing; sending keeps focus; the Android Back case).
- Ducking only with your own mic on (D-128): `call_e2e.py` 8/8.
- Two older tests gained a keyboard-closing step before tapping, as a person would.

Regression: unit 142/142; chat 15/15; features 11/11; Our room 25/25; polish 9/9; render 5/5; Phase 1 12/12; roomlink 14/14; subtitles 15/15; home 19/19; removal 3/3; theater ok.

### 2026-10-25 (thirty-eighth session)

- Player layout rebuilt (D-125), checked by screenshots on a phone and on laptops (1366 and 1100 px wide), at rest, in a video call, in Library, and with the strip collapsed.
- Removed subtitles clear at once (D-126): `subs_remove_e2e.py` 3/3, using the real remove button.
- Note: `pending_e2e.py` needs `E2E_LIBRARY_OFFLINE=1` (3/3).

Regression: unit 142/142; features 11/11; Our room 25/25; polish 9/9; call 6/6; render 5/5; theater ok; Phase 1 12/12; roomlink 14/14; subtitles 15/15; chat 15/15; home 19/19; sync 14/14; hold 4/4; links 12/12; status 8/8; skip 8/8; share 13/13; library 5/5.

### 2026-10-25 (thirty-seventh session)

Seven reports, handled as D-119 to D-124 (spec Part 0, "Changes in 0.37").

New tests:
- unit: word-timed cues, and a made-up loop dropped;
- `skip_e2e.py` 8/8: timeline marks, and Next episode starting for both;
- the quality test now expects a first start at 1080p with no switch.

Regression: unit 142/142; chat 15/15; features 11/11; Our room 25/25; render 5/5; sync 14/14; subtitles 15/15; polish 9/9; home 19/19; Phase 1 12/12; roomlink 14/14; sync mode 11/11; quality 14/14; share 13/13; call 6/6; transcribe 6/6.

### 2026-10-24 (thirty-sixth session)

Reported:
- freezes without picking Smooth (stats: no speed changes, but 10 jumps a minute and still 0.52 s behind);
- a request to transcribe the playing episode first, then the next.

Fixes:
- Jump-miss tolerance (D-117). Unit test: jumps landing 0.52 s short stop after at most 2 (was 10 a minute).
- Transcription in pieces from the playing position, growing subtitles, the next episode in advance, priorities (D-118): `transcribe_e2e.py` 6/6 (growth 4 → 8 lines; Episode 2 queued after Episode 1).

Tests: unit 141/141; sync mode 11/11; sync 14/14; subtitles 15/15; features 11/11; OpenSubtitles 4/4; subtitle chain 6/6.

### 2026-10-24 (thirty-fifth session)

- Reported: `enable-ai.sh` stuck at "Waiting for the ollama service".
- Cause: the AI containers weren't on the app's `internal` network, so the app couldn't resolve them. That's also why AI translation and speech had failed.
- Fixed (D-116). The new `tests/compose.test.js` fails on the previous file and passes now.
- `enable-ai.sh` now reports "can't find it" after about 30 s.

Unit 138/138.

### 2026-10-24 (thirty-fourth session)

Reported:
- freezes back (stats: 24 hitches after speed changes, 8 freezes a minute, 7 from sync);
- "only with Automatic";
- AI speech and subtitles failing (status: both services not answering, jobs "fetch failed").

Fixes:
- No speed changes on hitching devices (D-114): `follow.test.js` new case; `syncmode_e2e.py` 11/11 (learns smooth, then no speed changes, remembered).
- Waiting, diagnosis, WSL2 GPU bridge and `enable-ai.sh` checks (D-115): a unit test with a slow, then a missing, speech service.

Tests: unit 136/136; transcribe 4/4; sync 14/14; features 11/11; render 5/5; call 6/6; status 8/8; quality 14/14.

### 2026-10-24 (thirty-third session)

- Fixed the intermittent storage test: it used the real clock, so a millisecond under load made a position 5.001. It now uses a fixed clock; 3 clean runs.
- Own intro and credits detection (D-112): `intro-detect.test.js` 2/2 on synthetic episodes with the intro at 10 s, 45 s and 0 s (found within 1.5 s); a route test.
- Direct screen share over WebRTC with the HLS fallback (D-113): `share_e2e.py` 13/13 (direct) and 12/12 (`SHARE_NO_RTC=1`).

Regression: unit 134/134; call 6/6; features 11/11 (one load miss, then clean twice); Our room 25/25; render 5/5; sync 14/14.

### 2026-10-24 (thirty-second session)

- Seamless switches by warming (D-109): server unit test; the quality test checks warm then commit.
- Skip intro, credits and recap, auto-skip, and picture-in-picture (D-110): `skip_e2e.py` 5/5.
- Talk while watching (D-111): `call_e2e.py` 6/6 (a real WebRTC call). The test now checks the camera picture's real size: the film's CSS had made it 0 px tall.
- Permissions-Policy now allows the camera.

Regression: unit 131/131; features 11/11; Our room 25/25; sync 14/14; render 5/5; chat 15/15; polish 9/9; Phase 1 12/12; roomlink 14/14; subtitles 15/15; theater ok.

### 2026-10-24 (thirty-first session)

- Subtitles from speech (D-106): `whisper.test.js` 3/3 (real ffmpeg extraction); `transcribe_e2e.py` 4/4, including the guest's automatic chain to Chinese.
- Plan a time, Watched together and artwork (D-107): `together_e2e.py` 4/4 (New York ↔ Shanghai).
- Traditional → Simplified (D-108): unit test with a stand-in, plus a convert button.

Regression: unit 129/129 (twice); status 8/8; Our room 25/25; home 19/19; subtitles 15/15; features 11/11; transcribe 4/4.

### 2026-10-24 (thirtieth session)

- OpenSubtitles: the hash and the documented API, tested against a fake (D-103).
- Automatic Chinese for the guest, waiting for the file's own subtitles first (D-103).
- Optional AI translation with Ollama and Qwen2.5-7B, with a per-batch fallback (D-104).
- The permanent address dropped (D-105).
- Fixed `reset-library.sh`, which didn't load `.env` and the compose file list, so it never really stopped Jellyfin.

Tests: unit 125/125; OpenSubtitles 4/4 (with and without AI); subtitle chain 6/6 (basic) and 7/7 (AI); subtitles 15/15; status 8/8; features 11/11; Our room 25/25; links 12/12; sync 14/14; roomlink 14/14; home 19/19.

### 2026-10-24 (twenty-ninth session)

- The host confirmed no more freezes.
- Wrote spec Part 0, the system as built, checked against the code.
- Added per-person audio and subtitle choice with the host's exact rules (D-100): `lang-prefs.test.js` 9 cases, `audio_tracks_e2e.py` 5/5.
- Subtitles for any title and with links, and Netflix style (D-101); machine-translated Chinese (D-102): `subs_auto_e2e.py` 6/6.
- Planned the full subtitle strategy (spec 9.10).

Regression: unit 122/122; subtitles 15/15; links 12/12; features 11/11; Our room 25/25; roomlink 14/14; home 19/19; library 5/5; sync 14/14; Phase 1 12/12; render 5/5; quality 13/13.

### 2026-10-24 (twenty-eighth session)

- Reported: freezes rising from 2 to 7 a minute, now 4 at segment edges.
- Diagnosis: copied (remuxed) streams have keyframe-irregular segments against a playlist written in advance with even lengths, and buffers too large for a phone.
- Fixes (D-99): always convert on the GPU; phone-sized buffers; each freeze attributed to its cause in the stats; startup not counted.

Tests: unit 113/113; render 5/5; library 5/5; features 11/11; sync 14/14; Our room 25/25; quality 13/13.

### 2026-10-24 (twenty-seventh session)

- The host confirmed gentle sync works well.
- Polished it for many browsers (D-98):
  - detection by kind, tested with real user-agent strings;
  - learning from hitches, tested with a simulated hitching browser;
  - a fallback for engines that ignore speed changes;
  - 3% steps without pitch preservation;
  - a Sync style setting for the guest;
  - the reason shown in the stats.

Tests: unit 113/113; syncmode 9/9; sync 14/14; features 11/11; render 5/5; Our room 25/25; Phase 1 12/12; links 12/12; roomlink 14/14; quality 13/13.

### 2026-10-24 (twenty-sixth session)

- The freeze detector found it: on the host's iPhone, 12 freezes a minute, none at segment edges, alongside 16 speed changes and 4 sync jumps. The sync engine's corrections cause the freezes on Safari.
- Added gentle sync for Safari and touch devices (D-97).
- Unit tests: ±120 ms noise causes no changes in gentle mode while precise mode reacts; a 0.4 s gap gets one correction; one odd reading is ignored.
- The sandbox doesn't reproduce the host's noise (0 corrections in both modes), so the real check is the host's stats.

Tests: unit 109/109; sync 14/14 (precise); features 11/11; Our room 25/25; render 5/5; Phase 1 12/12; roomlink 14/14; links 12/12; quality 13/13; hold 4/4.

### 2026-10-24 (twenty-fifth session)

- Reported: a freeze every 4–5 s whatever the quality or buffer. That's the rhythm of Jellyfin's segment boundaries.
- Switched hls.js clients to fragmented-MP4 segments, every segment keyframe-aligned (D-96).
- Added a freeze detector that ignores page busyness, verified with a deliberate 600 ms block.
- If freezes continue, the stats show whether they fall on segment edges (a stream problem) or not (decoder or display).

Tests: unit 106/106; render 5/5; library 5/5; features 11/11; sync 14/14; Our room 25/25; quality 13/13.

### 2026-10-24 (twenty-fourth session)

- Reported: a bit of stutter on the guest with plenty of buffer.
- Measured, not guessed: the page made 379 changes a second over the playing video (the timeline, every frame); 4 animations ran all the time (an invisible spinner and cover sparkle over the video, two glowing dots); several overlays used backdrop blur.
- Now 16 changes a second, 0 animations, 0 blur (D-95), with the new permanent `render_e2e.py` (4/4).
- Stats now include sync jumps.
- Remaining inherent cause: a 24 fps film on a 60 Hz phone screen (3:2 cadence), the same in every player.

Regression: unit 106/106; features 11/11; sync 14/14; polish 9/9; Phase 1 12/12; Our room 25/25; roomlink 14/14; subtitles 15/15; chat 15/15.

### 2026-10-24 (twenty-third session)

Reported:
- the quality badge always said 720p;
- screen share slow, delayed and soft (a whole screen better than a tab).

Fixes: D-93 (1080p at 9 Mbps so Jellyfin really outputs 1080p; live badge; asked vs playing in stats), D-94 (screen share capture, encoding and delay).

Screen share verdict: keep it as the fallback for what can't be a file or a link. Real-time quality needs WebRTC (spec 20.0 idea 9).

Tests: unit 106/106; share 11/11; quality 13/13; features 11/11; roomlink 14/14.

### 2026-10-24 (twenty-second session)

The host's stats and debug report showed:
- 1080p missing because the compose default for the guest ceiling was 4.5 Mbps (D-89);
- screen sharing failing because the latest ffmpeg rejected an input option, in the self-test too (D-90);
- translation models "not loaded", likely a `zh-Hans` code (D-91);
- scans missing titles and posters (D-92).

The host reports much less stuttering since D-86/D-88.

Tests: unit 106/106 (including a simulated stricter ffmpeg and a newer LibreTranslate); quality 13/13; share 11/11; roomlink 14/14; features 11/11.

### 2026-10-24 (twenty-first session)

Reported:
- the badge said 720p while a 1080p film played;
- jitter and small skips on the phone;
- screen share falling back to the film.

Fixes: D-86, D-87, D-88.

Tests: unit 104/104; share 11/11; quality 12/12; features 11/11; sync 14/14; Our room 25/25; roomlink 14/14; status 8/8; links 12/12.

### 2026-10-24 (twentieth session): audit

- Found and fixed: the service worker served the previous version's code after updates (D-84).
- Capped the per-title duration and history throttle maps.
- Added a Chat translation card to the status page.
- Checked: updates keep the tunnel (and the guest link).
- Wrote the risk register, the ideas list and the working plan (spec 20.0).

### 2026-10-24 (nineteenth session)

- Reported: the mute icon showed muted at the start while sound played. Videos now always start with sound; mute lasts for the visit only; a browser-forced muted start ends on the first interaction; the icon follows the player (D-83).
- New `audio_e2e.py` 3/3. Regression: unit 101/101, features 11/11, chat 15/15, share 11/11, Phase 1 12/12 on rerun (sync-start check is load-sensitive).

### 2026-10-24 (eighteenth session)

Reported, with the guest's stats (iPhone Safari, native HLS):
- freezes every few seconds;
- no 1080p option, and Auto starting at 480p;
- screen share leaving the guest on the previous film;
- a request for Stop and previous/next episode controls.

The stats ruled out sync: gap 0.000, 0 speed changes, 0 stalls.

Fixes:
- segment cuts per engine, throttling off, iOS 17.1+ on hls.js (D-79);
- real output size and width-aware ladder, China-only evening rule (D-80);
- screen share: guest connecting state and watchdog, host feedback, 2 s segments (D-81). The server path was verified on the real server.js;
- room controls by the title, and stale-event guard (D-82).

Unit 101/101; roomlink 14/14; Our room 25/25; features 11/11; share 11/11; quality 11/11; sync 14/14.

### 2026-10-24 (seventeenth session)

Reported:
- a removed HLS link stays in Continue watching;
- after replacing the folder, Jellyfin is "starting" forever;
- the add-to-home-screen offers make no sense on a changing address;
- no Scan in the room;
- screen share needs something playing first.

All fixed (D-75–D-78). New tests:
- the login-failure case in `jellyfin.test.js`;
- link removal in `api.test.js`;
- cover share and in-room scan in `roomlink_e2e.py` (9/9).

Also fixed: an intermittent case where the host stayed on the old title after an automatic episode change (D-78). Our room 25/25 three times.

### 2026-10-24 (sixteenth session)

Reported:
- screen share: the guest sees "Can't join";
- is 30 fps enough for a movie?
- add HLS links from inside the room.

Done:
- Screen share stream checked with Chrome-like H.264 input: a middle segment decodes on its own, starting on a keyframe. Fixes: master playlist with codecs, longer segment retention, guest reconnects instead of failing, stray-error guard, ffmpeg start-failure handler (D-72).
- Variable frame rate up to 60 fps, and three presets (D-71).
- In-room Add a link (D-74).
- Library tab sections.
- Settle after reloads (D-73).

New tests: `roomlink_e2e.py` 6/6; `share_e2e.py` 11/11.

Couldn't verify: real hls.js playing the screen share (no H.264 in the sandbox). First check on the host's machine.

Sync suite at load average 5 on one core: 12/14 here and 11/14 for the previous version, so it's environmental (14/14 earlier the same session).

### 2026-10-24 (fifteenth session)

Reported:
- in full screen on a laptop the controls never hide;
- chat shows a time pill under every message.

Done:
- Controls: only keyboard focus keeps them up (D-67). Tested in real full screen.
- Chat grouping (D-68).
- Settings redesign, and the guest-control switch moved into it (D-69).
- Invite sheet and start page QR codes. The QR encoder is verified with WeChat's engine across a 92-case sweep (D-70).
- New `polish_e2e.py` (9/9), `qr.test.js` (4/4).

Note: the sandbox has one CPU core and ran at load 6. Phase 1's synchronized-start check passes or fails from run to run on both this and last session's code (0.03-0.11 s or 0.5-0.6 s), so it's environmental.

### 2026-10-24 (fourteenth session): the host's first real test

Reported:
- small freezes every few seconds despite plenty of buffer, and shaky sync;
- three episodes of one show listed as three different films;
- the guest could only choose up to "720p+" for a 1080p file;
- the settings button and menu look odd;
- a QR code for the guest link was wanted.

Done:
- Jellyfin segments start on keyframes; hls.js steps over small gaps (D-64).
- Shows are recognised from anime-style names and season folders, in natural order, without Jellyfin's wrong matches; one entry per show in both libraries (D-65).
- Quality menu: 360p, 480p, 720p and 1080p up to the source, with Auto (D-66).
- Sync v4 was built, then withdrawn after measurement (D-63). The guest's stats now show speed changes and stalls per minute.
- New `smooth_e2e.py`: counts speed changes, jumps and stalls over a minute.

Not done:
- the QR code;
- the settings redesign;
- a sync verdict from real devices (ask the host to copy the guest's stats during a freeze).

### 2026-10-24 (thirteenth session)

- The "autoplay-next regression" was a race in the test: after Watch together now it jumped before the new episode had loaded. The test now waits for the new episode. The app was fine (24/24 three times).
- Found while adding photos: after the host skipped back, the guest was 0.2-0.3 s ahead in half the runs. Fixed (D-61): a report at the moment the host's jump lands, and every host jump while playing is a brief stall. Now 0.04-0.07 s every run; the sync suites pass on both networks.
- Chat photos (12.1). Held picture during quality and version switches (8.8, D-62).
- Fixed: the sharing bar appeared only after the server replied.

### 2026-10-24 (twelfth session)

- Screen sharing over HTTPS: capture, chunked ingest, ffmpeg live HLS (NVENC or libx264), the host's local preview, the guest at the live edge, recovery, Stop back to the film, and a status line.
- Found by the new tests: `nobuffer` dropped the first keyframe; the default analysis delayed the first picture by 5 s.
- Regression found: next-episode autoplay (see the plan).

### 2026-10-24 (eleventh session)

- Hunted last session's one-off unit failure: 8 clean runs, 2 under load. Hardened the server-boot test (free port, 15 s budget).
- Full browser rerun after Wait for each other: all green. The hold test was nondeterministic (the guest sometimes already had the video) and is now deterministic.
- Title pages and Hide from guest, with a server-side visibility test.
- Status page (18.3): seven cards, live guest state, Jellyfin's real GPU use, masked problems, Copy debug report.

### 2026-10-24 (tenth session)

- Wait for each other (8.12.1): server holds, host local pause, Don't wait, synchronized release (D-56 found by the browser test).
- Chat: moment links, replies, Seen. Voice messages: hold to record on phones, click on desktop, room-scoped storage that empties itself, ducking.
- Found by the new chat test and fixed:
  - the guest ran 0.11–0.26 s ahead for over 5 s after the host skipped back (the host now reports right after its own jump, D-54);
  - a cheap jump led by a guessed cost lands off target (one immediate correction, D-53).

### 2026-10-24 (ninth session)

- Delivered the Phase 5 package (verified from a clean extract).
- Adaptive quality for library streams (7.8): controller, server ceiling, player wiring, badge, Settings, stats; hls.js stand-in for browser tests.
- Found by the tests and fixed: the throughput estimate was slow to see a drop right after a spike (D-52).

### 2026-10-24 (sixth to eighth sessions, new conversation)

- Read the full spec and code; verified the Phase 4 package (46/46 tests).
- Phase 5 core: database, sign-in, Our room, empty rooms, title cache, in-room library, watchlist, history, show grouping, autoplay next, new start page.
- HTTP layer rewritten framework-free. The harness now runs the real routes; before, it ran a copy.
- `start.sh` prints the links; setup defaults to the quick tunnel; log caps; health check; README rewritten; spec 0.8.
- Found and fixed along the way:
  - library rooms showed "video removed" after every restart;
  - a guest with nothing playing showed as "loading";
  - a leftover synchronized-start timer could fire after the title was stopped;
  - broken posters showed a broken-image icon;
  - the WeChat invite named the Xiaomi browser;
  - the CSP allowed framing by the same site.

### 2026-10-23 (fifth session)

- Phase 4: Jellyfin 12 connector (header-only auth), automatic setup, catalog with unfinished-download filtering, per-viewer streams, signed relay, posters, embedded subtitles, scans; Compose files and `enable-library.sh`.
- Privacy: the catalog now requires the host password (it lists the Downloads folder).

### 2026-10-23 (fourth session)

- Live-stream sync on a wall-clock timeline; LIVE display; rewind-window clamping.
- Paste a new link (start page and the host's player) with in-place reload for everyone.
- A stream's own subtitle tracks imported automatically.
- Fixed before shipping: a call to a nonexistent function in the reload path; a live-test mock that didn't represent real streams.

### 2026-10-23 (third session)

- Guest's phone is a Huawei: HarmonyOS NEXT / 2–4 detection (OpenHarmony first), `/check` reports ArkWeb and HarmonyOS version, spec 15.5 rewritten.
- Stats overlay.
- Pasted HLS/MP4 links end to end: probe, signed relay, playlist rewriting, cache, start-page UI, HLS engine in the player.
- Fixed along the way: empty HLS playlists mislabeled live; test-runner stale-harness cleanup now by PID (pattern matching killed the shell).

### 2026-10-23 (second session)

- Built the subtitle system (above).
- Bugs found by tests and fixed: literal-IP bypass of the fetcher's private-address check (security); oversized responses reported as success; buffered seeks overshooting; the guest running ahead after a host seek into undownloaded video (now a stall + synchronized resume); first-play autoplay retries poisoning the seek-cost estimate; synchronized start inheriting the previous pause's imprecision.
- Test runner now tracks the harness by PID (an interrupted run used to leave it holding the port).

### 2026-10-23

- Spec 0.2 → 0.3 (names editable, quick tunnel stays primary, SQLite and engine moved).
- Implemented the Phase 1 items above, with tests.
- Bugs found and fixed by the new tests before shipping: install guide interrupted quick pauses; synchronized-start lead ignored the host→server leg; check-page warning dots collided with a box style; Chinese banner said "WeChat" instead of 微信.
