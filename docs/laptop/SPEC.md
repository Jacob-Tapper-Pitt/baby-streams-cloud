# Baby Streams — Product & Technical Specification

| | |
|---|---|
| **Document status** | Living spec. Implementation status per item is tracked in `docs/PROGRESS.md` |
| **Spec version** | 0.93 (Part 23 complete; links' speech subtitles fixed) |
| **Product version described** | Current: 2.0 (delivered). Target: 3.0 |
| **Last updated** | 2026-10-23 |
| **Owner** | Host (project owner) |

## How to use this document

This is the single source of truth for what Baby Streams is, why it is built the way it is, and what it should become. It is meant to be read, argued with, and edited before code is written.

- **Sections 1–4** describe the situation, the goals, what exists today, and the facts we have learned. Treat them as background; update them whenever a fact changes.
- **Sections 5–18** are the target design. Each feature section has *Behavior* (what a user experiences), *Design* (how it works), and *Acceptance* (how we know it is done).
- **Section 19** is the test strategy, **section 20** the build order, and **section 21** the open questions and decision log. When a question is answered, move it into the decision log with the date.
- Requirement keywords: **MUST** means the release is not done without it; **SHOULD** means expected unless there is a recorded reason; **MAY** means optional.
- When this document and the code disagree, one of them is a bug. Fix whichever is wrong and note it in the change log (Appendix F).

---

## Contents

- [1. Situation and goals](#1-situation-and-goals)
  - [1.1 Who this is for](#11-who-this-is-for)
  - [1.2 The host's hardware and environment](#12-the-hosts-hardware-and-environment)
  - [1.3 Hard constraints](#13-hard-constraints)
  - [1.4 The problem with today's workflow](#14-the-problem-with-todays-workflow)
  - [1.5 Goals for 3.0](#15-goals-for-30)
  - [1.6 Non-goals](#16-non-goals)
- [2. What exists today (version 2.0)](#2-what-exists-today-version-20)
  - [2.1 Architecture](#21-architecture)
  - [2.2 Files](#22-files)
  - [2.3 Sync engine (2.0) — summary](#23-sync-engine-20--summary)
  - [2.4 Measured results for 2.0](#24-measured-results-for-20)
  - [2.5 User interface (2.0)](#25-user-interface-20)
  - [2.6 Hard-won facts from building 2.0](#26-hard-won-facts-from-building-20)
- [3. Research findings (as of 2026-10-23)](#3-research-findings-as-of-2026-10-23)
- [4. Design principles](#4-design-principles)
- [5. Target architecture (3.0)](#5-target-architecture-30)
  - [5.1 Components](#51-components)
  - [5.2 Services](#52-services)
  - [5.3 Trust boundaries](#53-trust-boundaries)
  - [5.4 Data storage](#54-data-storage)
  - [5.5 Configuration](#55-configuration)
- [6. Reachability from mainland China](#6-reachability-from-mainland-china)
  - [6.1 Behavior](#61-behavior)
  - [6.2 The address set](#62-the-address-set)
  - [6.3 The installed app shell](#63-the-installed-app-shell)
  - [6.4 Failover](#64-failover)
  - [6.5 Keeping the address book current](#65-keeping-the-address-book-current)
  - [6.6 Links](#66-links)
  - [6.7 Transport details](#67-transport-details)
  - [6.8 Cloudflare video posture](#68-cloudflare-video-posture)
  - [6.9 Never a proxy](#69-never-a-proxy)
  - [6.10 The diagnostics page (`/check`)](#610-the-diagnostics-page-check)
  - [6.11 Acceptance](#611-acceptance)
- [7. Media](#7-media)
  - [7.1 Concepts](#71-concepts)
  - [7.2 Tracks and personal choices](#72-tracks-and-personal-choices)
  - [7.3 Playback engines and the fallback ladder](#73-playback-engines-and-the-fallback-ladder)
  - [7.4 Library sources (Jellyfin)](#74-library-sources-jellyfin)
  - [7.5 Link sources (pasted HLS or MP4)](#75-link-sources-pasted-hls-or-mp4)
  - [7.6 Prepared sources (offline pipeline, kept and upgraded)](#76-prepared-sources-offline-pipeline-kept-and-upgraded)
  - [7.7 Uploads](#77-uploads)
  - [7.8 Adaptive quality](#78-adaptive-quality)
- [8. Synchronization](#8-synchronization)
  - [8.1 What the two people experience](#81-what-the-two-people-experience)
  - [8.2 Roles and permissions](#82-roles-and-permissions)
  - [8.3 Room playback state](#83-room-playback-state)
  - [8.4 Clock synchronization](#84-clock-synchronization)
  - [8.5 Protocol](#85-protocol)
  - [8.6 The guest's follow controller](#86-the-guests-follow-controller)
  - [8.7 The host engine](#87-the-host-engine)
  - [8.8 Switching tracks, quality, and sources](#88-switching-tracks-quality-and-sources)
  - [8.9 Joining, reloading, reconnecting, taking over](#89-joining-reloading-reconnecting-taking-over)
  - [8.10 Live sources (live links and screen share)](#810-live-sources-live-links-and-screen-share)
  - [8.11 Broadcast mode (optional fallback)](#811-broadcast-mode-optional-fallback)
  - [8.12 New sync behaviors in 3.0](#812-new-sync-behaviors-in-30)
  - [8.13 Invariants (must always hold; each has a test)](#813-invariants-must-always-hold-each-has-a-test)
  - [8.14 Tuning parameters](#814-tuning-parameters)
  - [8.15 Acceptance targets](#815-acceptance-targets)
- [9. Subtitles](#9-subtitles)
  - [9.1 Behavior](#91-behavior)
  - [9.2 Formats](#92-formats)
  - [9.3 Where subtitles come from](#93-where-subtitles-come-from)
  - [9.4 Ingest pipeline](#94-ingest-pipeline)
  - [9.5 Track identity and sharing](#95-track-identity-and-sharing)
  - [9.6 Timing](#96-timing)
  - [9.7 Dual subtitles](#97-dual-subtitles)
  - [9.8 Styling (per viewer, remembered)](#98-styling-per-viewer-remembered)
  - [9.9 Rendering](#99-rendering)
  - [9.10 Subtitle UI](#910-subtitle-ui)
  - [9.11 Acceptance](#911-acceptance)
- [10. Automatic subtitles](#10-automatic-subtitles)
  - [10.1 Behavior](#101-behavior)
  - [10.2 Transcription](#102-transcription)
  - [10.3 Translation](#103-translation)
  - [10.4 Jobs and GPU sharing](#104-jobs-and-gpu-sharing)
  - [10.5 Better chat translation](#105-better-chat-translation)
  - [10.6 Quality](#106-quality)
  - [10.7 Acceptance](#107-acceptance)
- [11. Screen sharing](#11-screen-sharing)
  - [11.1 Behavior](#111-behavior)
  - [11.2 Main path: firewall-safe, over HTTPS](#112-main-path-firewall-safe-over-https)
  - [11.3 Fast path (optional): WebRTC through Cloudflare Realtime](#113-fast-path-optional-webrtc-through-cloudflare-realtime)
  - [11.4 Streaming from OBS or other software](#114-streaming-from-obs-or-other-software)
  - [11.5 Acceptance](#115-acceptance)
- [12. Talking while watching](#12-talking-while-watching)
  - [12.1 Text chat](#121-text-chat)
  - [12.2 Voice messages](#122-voice-messages)
  - [12.3 Live voice (optional)](#123-live-voice-optional)
  - [12.4 Reactions](#124-reactions)
  - [12.5 Acceptance](#125-acceptance)
- [13. Rooms, library, watchlist, history](#13-rooms-library-watchlist-history)
  - [13.1 The host's sign-in](#131-the-hosts-sign-in)
  - [13.2 The permanent room ("Our room")](#132-the-permanent-room-our-room)
  - [13.3 Library](#133-library)
  - [13.4 Watchlist and requests](#134-watchlist-and-requests)
  - [13.5 History and continue watching](#135-history-and-continue-watching)
  - [13.6 Changing what's playing](#136-changing-whats-playing)
  - [13.7 Acceptance](#137-acceptance)
- [14. User interface](#14-user-interface)
  - [14.1 Pages](#141-pages)
  - [14.2 Watch page](#142-watch-page)
  - [14.3 States and messages](#143-states-and-messages)
  - [14.4 Controls and gestures](#144-controls-and-gestures)
  - [14.5 Visual design](#145-visual-design)
  - [14.6 Accessibility](#146-accessibility)
  - [14.7 Languages](#147-languages)
  - [14.8 Installing to the home screen](#148-installing-to-the-home-screen)
  - [14.9 Notifications](#149-notifications)
- [15. Devices and browsers](#15-devices-and-browsers)
  - [15.1 Support tiers](#151-support-tiers)
  - [15.2 Known quirks and how the app handles them](#152-known-quirks-and-how-the-app-handles-them)
  - [15.3 Detection](#153-detection)
  - [15.4 Verification](#154-verification)
  - [15.5 The guest's primary setup: Huawei phone, WeChat first](#155-the-guests-primary-setup-huawei-phone-wechat-first)
- [16. Security and privacy](#16-security-and-privacy)
  - [16.1 What we protect against](#161-what-we-protect-against)
  - [16.2 Content Security Policy](#162-content-security-policy)
  - [16.3 Signed media URLs](#163-signed-media-urls)
  - [16.4 Privacy](#164-privacy)
  - [16.5 Secrets](#165-secrets)
- [17. Performance budgets](#17-performance-budgets)
- [18. Operations](#18-operations)
  - [18.1 Starting and stopping](#181-starting-and-stopping)
  - [18.2 Setup wizard](#182-setup-wizard)
  - [18.3 Status page](#183-status-page)
  - [18.4 Logs](#184-logs)
  - [18.5 Backups](#185-backups)
  - [18.6 Updates](#186-updates)
  - [18.7 Housekeeping](#187-housekeeping)
  - [18.8 What happens when things fail](#188-what-happens-when-things-fail)
- [19. Testing strategy](#19-testing-strategy)
- [20. Roadmap](#20-roadmap)
- [21. Risks, open questions, decisions](#21-risks-open-questions-decisions)
- 22. Modes: Cinema, Music, Karaoke — and YouTube (specified 0.53, not yet built)
- 23. Modes: Play, Explore, Learn (specified 0.82; not yet built)
  - [21.1 Risks](#211-risks)
  - [21.2 Open questions](#212-open-questions)
  - [21.3 Decision log](#213-decision-log)
- [Appendix A — Protocol and API reference](#appendix-a--protocol-and-api-reference)
- [Appendix B — Configuration reference](#appendix-b--configuration-reference)
- [Appendix C — Target file layout](#appendix-c--target-file-layout)
- [Appendix D — Device test checklist](#appendix-d--device-test-checklist)
- [Appendix E — Notable problems already solved (for reference)](#appendix-e--notable-problems-already-solved-for-reference)
- [Appendix F — Change log](#appendix-f--change-log)
- [Appendix G — Glossary](#appendix-g--glossary)

---

## 0. The system as built (v0.93): exact current behaviour

#### 0.x Changes in 0.93: subtitles from speech for links that hosts guard (D-205)

- **Reported:**
  - a link (`cdn2.fastcloud.live`) played, but its subtitles from speech failed at once: "Error opening input files: Invalid data found when processing input";
  - so the Chinese made from them, and translations of those, failed too.
- **Why:**
  - the job gave ffmpeg the link's own address; the player reads it through the server's relay;
  - hosts like this refuse ffmpeg's own identity (`Lavf`) or a missing Referer, and disguise their segments (named `.jpg`, an image's header before the MPEG-TS);
  - a player hunts past the disguise; ffmpeg took the segment for a PNG (no audio stream).
- **Now:**
  - **The job reads a link through this server's own relay** (`localOrigin`, `http://127.0.0.1:PORT`), as the player does: the link's headers and identity, its playlists rewritten. Its token is the room's (or the first room's), fresh for each piece.
  - **ffmpeg and ffprobe, for an HLS address:** `-allowed_extensions ALL`, and `-extension_picky 0` where the build has it (7.1+, detected once).
  - **The relay takes a disguise off** (`tsOffset`): bytes before a stream whose sync bytes stand 188 apart three times are dropped; Content-Type `video/mp2t`, Content-Length adjusted. Not an ID3 start (TS audio's own), not fMP4, not anything else.
  - **`Range: bytes=0-` for a segment** (ffmpeg asks each so) is fetched and answered whole, so it can be cleaned; other ranges pass as before (an MP4 link's untouched).
- **Tests:**
  - `tests/links.test.js`: a host that refuses `Lavf` and a missing Referer, with `.jpg` segments behind a PNG header — the link's own address is refused, the relay's gives audio, its segment starts with a TS packet;
  - `transcribe_link_e2e.py` 3/3 (a link with its Referer; subtitles from speech; the job done);
  - links 12/12, live 4/4, transcription 7/7, link expiry 3/3; unit all.

#### 0.x Changes in 0.92: Learn L3–L4 (tones; corrections, a word a day, the language swap, weeks) and a sweep of everything

- **D-203, Mandarin tone feedback** (`public/js/tones.js`, in the page, on the recording):
  - **The contour:** the pitch every 10 ms (Karaoke's YIN), smoothed, octave slips folded back; the recording first brought to a standard level (not faint noise).
  - **Syllables:** voiced islands, merged at the smallest gaps or split at the energy's low point; a piece a long silence away (over 120 ms: a cough, a click) is dropped, not joined in.
  - **Each tone by its shape:**
    - a third falls first and is lowest in the middle, then rises; a second is lowest near its start;
    - a third mid-word may be low and level or falling;
    - the ends measured over their first and last 15 % (a quarter took in a third's fall, and it read as a second at a man's pitch).
  - **The tones expected** from the pinyin, as said (third-tone sandhi: nǐ hǎo is said ní hǎo); neutral tones aren't judged.
  - **On a speaking card (Chinese):** a strip, each syllable with the tone wanted and said and a chart (the ideal dashed, theirs solid); Hard suggested when the words are right and a tone isn't.
  - **Tone practice:** ten rounds from sets that differ only by tone (妈麻马骂, 八拔把爸, 汤糖躺烫, 诗十使是, 一姨椅意, 温文吻问, 飞肥匪费, 书熟鼠树, 猫毛好帽, 天甜舔店); hear one, pick its tone, say it (its chart); results kept by day.
  - **The raw microphone for tones** (no echo cancellation, noise suppression or gain: they bend the pitch, and suppression can take a steady voice away). Whisper hears either.
- **D-204, L4:**
  - **Corrections in chat:**
    - ✏️ on the other's message written in my language (they practise it): their text to edit, a note;
    - both pages show what went (struck) and what came (marked), by character for Chinese and by word for English, with the note;
    - the one corrected keeps it ("＋ Learn it": the corrected sentence, its translation as the meaning; cards up to 80 characters).
    - Relayed like the chat, not kept.
  - **A word a day for each other:** one a day by the sender's day (4 a.m. local); its meaning translated when left out; into the other's suggestions (🎁) with a note to them; a streak of days both sent.
  - **The language swap:**
    - 10, 15 or 20 minutes each half, Chinese or English first, for both; a bar above the chat with the time left;
    - a chime at the change; minutes kept for both learners' progress;
    - kept by the room (a reload, the same swap), its timer held by the realtime layer (not on the room);
    - the languages named in the reader's language.
  - **Progress over eight weeks** (Monday to Sunday), both learners: words known (a daily snapshot, carried through quiet weeks), reviews, tones' accuracy, swap minutes.
- **Found and fixed:**
  - **The chat's correction handler was registered before the page's socket existed:** both pages stopped starting. It's registered with the other chat events now.
  - **A comment inside a one-line object broke a module.** `tests/syntax.test.js` now compiles every script (the server's and the pages'; `vendor` aside).
  - **`.primary`, the page's column, matched every `.btn.primary`:**
    - primary buttons lost their minimum height (squashed in rows);
    - in theatre mode they lost their box; side-panel ones faded at mode changes.
    - Its six rules are `section.primary` now.
  - **Learn's stage grew over the chat on a phone** (its sections no longer squashed). It has a set height, with its content scrolling inside.
  - **On a phone, the side panel could be squeezed to nothing by a tall stage** (Play's shelf): the chat was gone. It keeps 250 px now.
    - Explore's and Learn's stages are 56 % of a phone's height, so the stage, presence and the chat with its box fit.
  - **Karaoke's "reserved" note** now comes from the server's answer (started, or reserved and how many ahead), not the page's own view, which lagged just after a song began.
- **Tests:**
  - `tests/tones.test.js` (made-up voices: each tone at 110 and 220 Hz; as people say them, with a wobble and noise; 你好 right and wrong; joined syllables; a click before; neutral and silence);
  - `tests/learn.test.js` (gifts, weeks, tone scores); `tests/syntax.test.js`;
  - `learn_l4_e2e.py` 13/13 (tone practice heard from a recording of a rising tone; a correction; the swap across a reload; gifts; weeks; Learn's stage above the chat);
  - `layout_e2e.py` 18/18 (each of the six modes: a phone's stage above the chat, never squeezed, taps landing in it, the box on screen; a laptop's side by side).
  - **The whole suite, all 75 browser suites, passed;** unit 236/236.
  - **Test lessons:**
    - Chrome won't read a fake capture file through a path with `..` (silence, no error);
    - a selector must name its container (other modes now have chips too);
    - a check should ask for what's designed (a key change waits while it loads, so keeping pace with the clock was the wrong ask);
    - notes that come with an answer are waited for.

#### 0.x Changes in 0.91: Learn L2 — the server's voice, listening, speaking, the chat's 🔊, songs' words

- **D-202:**
  - **The server's voice** (`lib/learn/tts.js`): Piper, offline neural speech, the same clear voice on every device (a phone's own may have no Chinese).
    - Piper and two voices (zh_CN huayan, en_US lessac; about 130 MB) are fetched once by the host's server into `data/learn/piper` when Learn is first opened (or `PIPER_BIN`, `PIPER_VOICE_ZH`, `PIPER_VOICE_EN`; `LEARN_VOICE=0` turns it off).
    - Each phrase is made once, kept as AAC (plays on every phone), one at a time; `/api/learn/say` serves it to the room.
    - Without it the page uses the device's voice.
  - **Listening cards:** 🔊 plays at once; four words to pick, Chinese ones with their pinyin. Recall cards show the pinyin too.
  - **Speaking cards** (when Whisper, `WHISPER_URL`, is there; "Speaking practice" on/off):
    - the word, its pinyin and meaning, 🔊; **hold to say it** (six seconds at most);
    - `/api/learn/speak` transcribes with the language and the word as Whisper's prompt (`transcribeText(file, { language, prompt })`; voice messages unchanged), then compares (`compareSpoken`):
      - Chinese: right by its characters, or its **pinyin without tones** (a homophone said right is right; tones are L3's);
      - English: by the word;
      - "close" if a sound or a letter off.
    - Not right: try again, **"I said it right"** (a beginner misheard), or Again. The recording isn't kept.
  - **The exercises are a ladder by review** (not by stability): new or just forgotten → recognise; then listen → recall → speak (or type without Whisper) → type, and round again.
    - **By stability, a word known well is weeks apart, and saying it came months in;** the browser test found it.
  - **🔊 on every chat message:** what it shows (the original or the translation), in its own language, in Learn's voice.
  - **A song sung in Karaoke:** its words suggested (🎤, the line as the example), once a song; Chinese ones to the one learning Chinese, English ones (by the dictionary) to the one learning English; eight at most.
  - **A start-up bug caught:** the Learn store was made before the history store it uses, and the real `server.js` didn't start (the boot test caught it; the harness had them in order).
- **Tests:** `tests/learn.test.js` (the voice: made once, cleaned, none without a voice and fetched, a broken one reported; spoken answers: characters, a homophone, a sound off is close, English, the ladder by review, no speaking without speech); `learn_voice_e2e.py` 8/8 (speaking offered; the server's voice served; a listening card with pinyin; said and heard right; misheard → try again or "I said it right"; the kinds over the weeks — a test-only clock on 127.0.0.1:4198 in the harness; the chat's 🔊; a sung song's words for the guest); unit 229/229 (the real server boots); Learn 13/13; chat 15/15; modes 14/14; karaoke flow 12/12; Play 12/12, 14/14; Explore 9/9; music 13/13.

#### 0.x Changes in 0.90: Learn L1 — learners, the course, their own words, FSRS sessions

- **D-201:**
  - **Learn, the sixth mode** (Alt+6): lavender; drifting letters and characters; the chat beside it.
    - On a narrow phone (≤420 px) the six icons are 34 px and the highlight's step follows (it had been left at 38 px, off the bar's end by the sixth).
  - **Learners:** each chooses what they learn (the other's language by default, from their own screen language) and new words a day (5, 10, 20).
  - **The starter course** (`lib/data/learn/starter.json`): 151 Chinese words for the host (with pinyin, meanings in English) and 149 English for the guest (meanings in Chinese), in beginner units (greetings, people, numbers, food, time, feelings, verbs, questions, describing, everyday, us).
    - **The neutral tone:** 谢谢 xiè xie, 朋友 péng you, 喜欢 xǐ huan and about 70 more everyday words now have their real readings (Karaoke's pinyin gains them too).
  - **Their own words, suggested** (to accept or skip; never one they have or skipped):
    - **every finished Draw & Guess word** (both languages already), for each learner;
    - **a new place's name**, when the dictionary knows it;
    - **chat messages**: Chinese split into words (CC-CEDICT, longest match first, two characters or more), English words looked up in reverse; five at most a message, the message kept as the example.
    - Chat suggestions are made as messages pass, since the chat itself isn't kept.
  - **CC-CEDICT** (`lib/learn/cedict.js`): fetched by the host's server on first use (`CEDICT_URL`, MDBG's by default), kept in `data/learn`, numbered pinyin turned into tone marks (ü included), traditional and simplified, English back to Chinese.
  - **FSRS-5** (`lib/learn/fsrs.js`, its published default weights): difficulty, stability, retrievability; due when recall would fall to 90 %; Again is back in 10 minutes; same-day reviews by FSRS-5's rule.
  - **A session** (`lib/learn/store.js`):
    - what's due (oldest first), then today's new words (their own accepted ones first, then the course in order), up to 30;
    - each card's exercise by how well it's known: **recognise** (new: the word, its reading, four meanings), **recall** (stability under 6 days: the meaning, four words), **type** (after: the meaning, typed — characters, or pinyin without tones);
    - three wrong choices from their deck and the course; the device's voice says the word (🔊, and on showing it);
    - right → Hard / Good / Easy; wrong → Again, and it comes back three cards later.
  - **Progress, both learners on both pages:** words known (R ≥ 90 %), to review, a 🔥 streak; the day's button says "All done for today" when it is.
- **Tests:** `tests/learn.test.js` (FSRS: intervals grow, Hard < Good < Easy, Again's 10 minutes and lapse, R about 90 % at the due date; the dictionary: the longest match, tone marks, traditional, English back, fetched once; a session: their word first, then the course in order, four different choices with the right one, toneless pinyin typed, the forgotten one back in ten minutes, reviews due days later, the streak); `learn_e2e.py` 13/13 (the other's language chosen; both learners; 你好 nǐ hǎo first; right → Good, wrong → Again and back; the end; the guest sees the host's progress; the day done; 今天 and 火锅 from a chat; accepted; the guest's English with Chinese meanings; the phone's mode bar; nothing sideways); unit 227/227; modes 14/14; chat 15/15; drawing 14/14; Explore 9/9, 13/13; duel 8/8; music 13/13; Play 12/12, 12/12; karaoke flow 12/12; home 19/19.

#### 0.x Changes in 0.89: Explore E4–E5 — trips, tours, Explore Duel (Explore complete)

- **D-199, trips and tours:**
  - **A trip:** a name, from and to; days with stops (one of our places, or the map's centre); notes; up to 30 per room.
    - **On the map:** numbered markers and a dashed line (`MapView.line`), with the stops' total distance.
    - **A checklist changed an item at a time** (`trip:check`: add, tick, remove), so two ticking at once don't overwrite each other.
    - **A countdown in the strip:** "⏳ 212 days until Shanghai", "🎉 … starts today!", "✈️ Day 3 of …"; tapping it opens the trip.
  - **A tour** ("show me your city"):
    - **Recording:** "＋ Add this view" keeps the map's view with an optional note and a voice clip (up to a minute, `/api/tours/clip`, kept in `data/tour-clips` with the tour, not a chat's).
    - **Playing for both:** the player steps through (after the clip ends, or 6.5 s), `tour:step` takes the other's map there with the note and the voice; only the player has ‹ › ; ■ stops it for both. Or played here alone.
    - Its recorder alone can change or delete it.
  - **The places drawer** has three tabs: Places, Trips, Tours.
  - **A break caught on the way:** the map's line layer was made after it was added to the page, and the viewer threw at start (Explore had no map).
- **D-200, Explore Duel** (in Play, "Where in the world?"):
  - **Pools:** the world (50 places with good photos), our two countries (32 cities in the US and China), our places.
  - **Before it starts**, the server finds six rounds: a Commons photo (or Mapillary's, with a token) near a pool's place, its own recorded position the answer; three at least.
  - **The rules** (`lib/play/games/duel.js`):
    - one guess each on a map (tap, then "Guess here"); 15 s for the other after the first;
    - points `5000·e^(−d/1500 km)` (5000 within 150 m);
    - the farther guess loses the difference from 5000 health, ×1.5, ×2… from round 4;
    - no guess is 0 points; over at no health or after the last round.
  - **The answer kept back:**
    - the photo comes by `/api/play/duel/photo/<game>/<round>` (never its address or file name, which can give it away), and a round ahead is refused;
    - the answer, the other's guess and the photo's credit are in a view only at the reveal.
  - **The reveal:** 🚩, both pins and lines, distances, points, the damage, the credit.
  - **The engine:** a game whose setup fails (too few photos) is refused with its reason. `MapView` has a tap (not a double tap).
- **Tests:** `tests/play-p3p4.test.js` (the duel: points, multipliers, too few photos refused, nothing of the answer in a view, 15 s after the first, the damage, no guesses no damage, ×1.5 at round 4, over at no health); `explore_trips_e2e.py` 8/8; `play_duel_e2e.py` 8/8; unit 224/224; Explore 9/9, 13/13, 8/8; Play 12/12, 12/12, 7/7, 13/13; modes 14/14; music 13/13; karaoke flow 12/12.

#### 0.x Changes in 0.88: Explore E2–E3 — our places, photos and guides

- **D-198:**
  - **Our places** (kept per room, up to 1000; shared live):
    - a type (home, been together, want to go, memory, food, other), a name, a date or a range, notes, up to 12 photos, who added it;
    - pins on both maps (an icon per type, in the adder's colour); a card (Photos & guide, Look here, Edit, Delete);
    - an editor; a long-press "📍 Add a place here" with the name suggested (Nominatim's reverse).
    - **Their photos** (`lib/explore/photos.js`): shrunk by ffmpeg to 1280 px and 320 px, kept in `data/place-photos`, served to the room by the media token; a deleted place's photos are removed.
  - **A search** (Nominatim, through the server, a second apart, kept 30 days), or **a pasted link** (`lib/explore/coords.js`):
    - **Amap and Tencent (GCJ-02) and Baidu (BD-09) are converted to WGS-84** (an iterated inverse, exact to the centimetre; GCJ-02 is about 500 m off at the Bund);
    - Google Maps (converted inside China); `lat, lon` and `geo:`.
    - A result flies there and offers "＋ Add as a place".
  - **The drawer:** places by type; a timeline slider; **"Play our story"** (dated places in date order, a card each, 5 s apart).
  - **Photos and a guide** (`lib/explore/guide.js`, through the server):
    - **Wikimedia Commons' photos by coordinates (no key)**, credited with title, author and licence;
    - **Mapillary's street photos when `MAPILLARY_TOKEN` is set**;
    - **Wikipedia's summary** of the nearest article in English and Chinese: each viewer's language, the other a tap away.
    - Outside images come only from known hosts (`IMAGE_HOSTS`: Wikimedia, Mapillary's CDN), cached in `data/map-images`; not an open proxy.
    - A long-press "🔎 What's here?" gives the same for any point.
  - **Two layout fixes:**
    - the stage never scrolls inside itself (`overflow: clip`, and a backstop): a focused button had scrolled it sideways on a phone;
    - **a general entrance animation** (`ui-in`): `music-card-in` moves an element left by half its width (it's for the centred Music card), and had been reused for sheets, Karaoke's take card, Would You Rather's tags and Know Me's answers, pulling them sideways while they appeared.
  - The guide takes the place card's spot while open, and the card comes back when it's closed.
- **Tests:** `tests/explore.test.js` (the conversions: GCJ-02's shift, the exact inverse, Amap and Baidu links on the real place, Google and plain text, outside China untouched, nonsense refused; Commons' photos credited, SVGs skipped, Mapillary only with a token, both languages' summaries); `explore_places_e2e.py` 13/13 (search → add; the editor with a photo shrunk to 320; on the other map; an Amap link on the real place; a long-press place named; the drawer and the story in date order; photos credited; the guide in each one's language; the phone's stage not scrolled; deleting from both); unit 223/223; Explore 9/9; Play 12/12, 12/12; karaoke singing 8/8, flow 12/12; modes 14/14; music 13/13, 8/8.

#### 0.x Changes in 0.87: Explore E1 — the map, looking together, homes

- **D-197:**
  - **Explore, a mode** (Alt+5): teal, drifting compass stars; the map fills the stage (taller than 16:9); the chat beside it.
  - **The map's tiles go through the host's server** (`lib/explore/tiles.js`):
    - fetched once from the tile source (OpenStreetMap's standard tiles by default, `MAP_TILE_URL`), identifying the app as its policy asks;
    - kept on disk (`MAP_TILES_DIR`, a cap of `MAP_TILES_GB`, 2 by default, oldest first, trimmed every 6 h);
    - at most four fetches at once, one per tile; served to members by the media token.
    - The guest's browser never reaches an outside map service.
  - **Not PMTiles or MapLibre (yet):** the build sandbox has no network to vendor MapLibre GL JS, and a vector renderer can't be written well from memory. So E1 uses raster tiles drawn by **its own small viewer** (`public/js/map-view.js`):
    - Web Mercator, a level at a time, scaled between; the last mostly loaded level kept underneath while the next loads, so a long jump isn't a blank map;
    - drag with momentum, pinch and wheel zoom around the fingers or pointer, double-tap, long-press;
    - markers, an outline, a ripple, flights; OpenStreetMap's attribution.
    - The trade-off: labels in the place's own language, not the viewer's. Vector tiles MAY replace raster later; the viewer's interface would stay.
  - **Looking together:**
    - **Follow me:** the leader's view goes ten times a second, and the follower's map glides frame by frame to the latest. Restarting a flight at every update crawled; a partial step stopped short.
    - The follower's own move pauses following ("Follow Host again").
    - **Side by side:** each one's view is outlined on the other's map, three times a second; "Go to Guest's view".
    - **Look here:** a long-press; a ripple and a flight on the other's map.
  - **Homes:** a long-press, then "This is my home". The city's name comes from Nominatim (`lib/explore/geo.js`: a second apart, as its policy asks, kept 30 days).
  - **The strip:** each one's city, **local time from the place's own UTC offset** (right even when they're not online), and **weather** (Open-Meteo, `lib/explore/weather.js`, no key, 30 minutes); the distance apart.
  - **One history store for both server parts** (the app and the realtime; it had been two): the gallery, scores, the Daily Question, place names.
- **Tests:** `tests/explore.test.js` (a tile fetched once and kept; one fetch for two at once; impossible tiles refused; trimmed oldest first; the weather cached 30 minutes with its offset; place names a second apart and kept); `explore_e2e.py` 9/9 (tiles on both; homes, their local times 12 h apart, weather, the distance; following; pausing; the outline; look here; tiles after a long flight; the phone fits); unit 221/221; modes 14/14; Play 12/12, 7/7, 14/14; music 13/13; karaoke scoring 6/6; Our room 25/25; home 19/19.

#### 0.x Changes in 0.86: chess and Chinese chess

- **D-196:**
  - **Chess** (`lib/play/rules/chess.js`), complete:
    - legal moves (castling, not out of, through or into check; en passant; promotion to a chosen piece);
    - check, checkmate, stalemate (a draw);
    - the 50-move rule, threefold repetition, insufficient material;
    - standard notation for the move list (disambiguation, +, #, O-O).
  - **Chinese chess** (`lib/play/rules/xiangqi.js`), complete moves:
    - the palace (general, advisors); elephants blocked at the eye and never across the river; horses blocked at the leg;
    - cannons capture by jumping exactly one piece; soldiers sideways once across the river;
    - the generals never face each other on an open file;
    - a side with no legal move loses (checkmate or stalemate); threefold repetition is a draw (a simplification of the rules on perpetual check).
  - **The board frame** (`lib/play/games/boards.js`) is now one frame plus a core per game. Undo restores a snapshot of the game's own state; the five games share whose turn it is, undo, draw, resign, the clock that waits while away, and setting aside.
  - **On the page:**
    - each sees their own side at the bottom (the second colour's board is turned round);
    - tap a piece to see its moves (dots; a ring for a capture);
    - the last move and a king in check are marked; a promotion chooser;
    - captured pieces beside each name; chess's move list;
    - Chinese chess on the crossings, with the river and the palaces' diagonals, its pieces as discs (帅仕相马车炮兵 / 将士象马车炮卒).
  - A 15-minute clock was added.
- **Tests:** `tests/play-chess.test.js` (perft: chess's start 20/400/8902, Kiwipete 48/2039, positions 3 and 4; Chinese chess's start 44/1920/79666; the cannon, the horse's leg, the elephant and the river, facing generals; in the game: a scholar's mate with Qxf7#, undo, castling, promotion to a knight, stalemate; Chinese chess's no-move loss); `play_chess_e2e.py` 7/7 (both orientations; a pawn's moves; a scholar's mate by taps; Chinese chess's pieces along each one's bottom; the cannon to the centre); unit 218/218; Play 12/12, 14/14, 12/12; modes 14/14.

#### 0.x More games proposed (D-196, for the host to choose)

- **Hidden-information games** (the server keeps each one's secrets, as with Draw & Guess's word):
  - **Battleship**, each placing their fleet;
  - **"Secret words" duet**: a co-operative word-association grid, each seeing a different key, in both languages;
  - **Two truths and a lie** (one writes, the other spots the lie);
  - **Hangman across languages.**
- **Turn-based and a good fit for the time difference:**
  - **Go 9×9** (with area scoring);
  - **Dots and boxes**; **Ultimate tic-tac-toe**; **Chinese checkers** for two;
  - **Mancala**; **Word chain** / **成语接龙** (four-character idioms) with the dictionary from Learn.
- **Together, not against each other:**
  - **a jigsaw of their own photos**, both moving pieces at once;
  - **co-op sudoku**;
  - **spot the difference** on photos;
  - **a story chain** (alternate sentences, each translated, illustrated by drawing);
  - **"Telephone"** (write → draw → guess → draw…).
- **Using the other modes:**
  - **Name that song** (a few seconds from Music's library or YouTube, both guess, the faster wins);
  - **Where in the world** (Explore's photos, already in Explore Duel);
  - **film quotes or scenes from their own library** (Cinema).
- **Quick deciders:** rock-paper-scissors (best of five, simultaneous reveal), a wheel to pick tonight's film or food from both's suggestions.
- **Not proposed:** fast real-time action (air hockey, racing). Their 200–400 ms between the US and China makes them unfair; everything proposed is turn-based or a simultaneous reveal.

#### 0.x Changes in 0.85: How Well Do You Know Me, the Daily Question, board games (P3, P4)

- **D-195:**
  - **How Well Do You Know Me** (`lib/play/games/knowme.js`; 56 bilingual questions in five topics, `lib/data/play/knowme.json`):
    - 5, 9 or 12 questions; who it's about alternates.
    - **A choice:** its subject answers about themselves, the other predicts.
    - **"Who's more likely"**: both answer (Host, Guest, Both, Neither: always all four).
    - **A free answer:** typed by both; its subject judges the guess (right 1, close ½, no 0).
    - Answers are hidden until both are in; the pair's in-sync percentage; every question with both answers at the end.
  - **The Daily Question** (`lib/play/daily.js`; 74 bilingual questions):
    - one for both; neither's answer is in the other's view until both have answered;
    - then both, each translated (the chat's translator);
    - the next at **4 a.m. in each person's own time zone** (from the page's offset);
    - a streak (days in a row, a day's grace); "Talk about it" posts both into chat.
    - It's at the top of Play's shelf.
  - **Board games** (`lib/play/games/boards.js`):
    - **Gomoku** (15×15, five or more), **Connect Four** (7×6, discs drop), **Reversi** (8×8, flips, a pass when one can't move, counted at the end);
    - one frame for all: whose move, the last move marked, the winning line lit;
    - **undo by request** (the asker's last move; two if the other has moved since); **a draw by agreement**; resign;
    - who starts (me, you, random); an optional clock (3, 5 or 10 minutes) that **waits while the player to move isn't here** (`away`, from the seats);
    - on any screen, square (Gomoku on the lines' crossings; Connect Four's blue frame; Reversi's green felt with the mover's legal moves).
  - **Setting a game aside:**
    - a board game in progress is set aside when another starts, or with "Set aside";
    - it waits on the shelf ("Your move" first) and is resumed where it was (`engine.resume`, up to six);
    - other games in progress still block.
  - **The engine:** only real game modules can be started (it had registered the board module's helpers as games); the ticker passes who's present.
  - **The background's confetti rests during a game** (it drifted over the board), in Play only; a new game starts with the last one's celebration stopped.
- **Tests:** `tests/play-p3p4.test.js` (Know Me's alternation, hiding, judging, scores; the Daily Question's hiding, translations, each person's 4 a.m. in New York and Shanghai, the streak; Gomoku's lines in every direction and freestyle six; Connect Four's drop, full column, win; Reversi's opening moves, a pass, the count; undo of one move or two, draw, resign, a clock that runs out and waits while away; setting aside and resuming); `play_more_e2e.py` 12/12; unit 213/213; Play 12/12; drawing 13/13; modes 14/14; music 13/13; karaoke flow 12/12; chat 15/15.

#### 0.x Changes in 0.84: Draw & Guess and Draw together (P2)

- **D-194:**
  - **Draw & Guess** (`lib/play/games/draw.js`; 190 bilingual words in eight categories, three difficulties, `lib/data/play/draw.json`):
    - The drawer picks one of three (easy, medium, hard; 15 s, or the easy one), each in both languages.
    - The guesser sees blanks, in their language; a letter or character more at 30, 45 and 60 s of 80 (never all).
    - **A guess counts** in English (plurals, listed synonyms), Chinese, or **toneless pinyin**. "Close!" goes to the guesser only: a letter or two off, a character of the word (熊 for 熊猫), or a pinyin letter off.
    - **Scores:** the guesser `100 × points × (½ + ½ × time left)`; the drawer `50 × points`.
    - Turns alternate (1–3 each; 60, 80 or 110 s); the drawer may give up; the guesser may flag "Letters!" (that turn scores nothing).
    - The reveal: the word in both languages, who got it and the points, the next turn in 5 s.
  - **Draw together:** a free canvas both draw on at once. Each undoes their own; it's saved to the gallery on request, and isn't counted as a game.
  - **Strokes** (`public/js/play-draw.js`):
    - on a 4:3 board in board units (0..4095), sent in 40 ms batches outside the state's sequence (`play:stroke` → the engine's `stream()` → the other seat's room), and kept by the server;
    - drawn as quadratic curves through the points' midpoints, so a lumpy link still looks like a moving pen;
    - a page that's back (or after an undo or a clear) redraws from the server's copy (`play:get` is the full view);
    - pointer events with coalesced points; `touch-action: none` on the board.
  - **The gallery** (the last 200 drawings with their word and who drew them; favourite, delete) and **"our words"** (their own list; shared live, both pages updated). Both are in Play's side panel.
  - **The engine:** `stream()`, an outbox for what a game keeps (`playSave`), the full view for a page that's back, and a game's own verdict passed to the player who acted. **A room version on every view:** a page drops a view older than the one it shows; a slow answer to its own request, arriving after a newer state, had put it back on the shelf.
  - **On phones:** every drawing tool is in view (colours in two rows of six, then sizes and tools); they had run off the right edge, unseen. Play's side panel fits its width; it had run off. The confetti rises from the bottom, past the words.
- **Tests:** `tests/play-draw.test.js` (only the drawer sees the words; blanks for the guesser; strokes only from the drawer, whole for a page that's back; hints grow; a Chinese answer wins; both score; the drawing kept; turns swap; no choice → the easy one; time's up; the end and its winner; Draw together); `play_draw_e2e.py` 14/14, four runs in a row (our words shared; choosing and waiting; drawing seen on the phone; a reload keeps it; close; the answer in Chinese; the phone's tools; giving up; the end; the gallery; Draw together both ways; saved); unit 206/206; Play 12/12; modes 14/14; music 13/13.

#### 0.x Changes in 0.83: Play's foundations (P1) and Would You Rather

- **D-193:**
  - **Play, a mode:** in the pill (Alt+4), spring green with tumbling confetti, its own stage (taller than 16:9: a game didn't fit in a phone's 219 px), and its own side panel (what's on; End this game).
  - **The engine** (`lib/play/engine.js`):
    - every rule on the server; a page sends what it wants to do with the state's sequence number. An older one is refused, and the page is sent the current state.
    - each seat gets its own view, sent to the seat's own room (`<room>:<role>`). A socket id as a room didn't reach anyone with the in-project socket layer.
    - one game at a time; a game in progress kept in the room's Play state (on disk); deadlines kept by the server (a 500 ms ticker).
    - results in the history store (`recordGame`, `playStats`): per game, wins, best co-operative score, game nights, a win streak; a game ended early isn't counted.
  - **The shelf:** the rivalry strip (games, game nights, wins each, a streak, the best in-sync), and game cards. Draw & Guess, How Well Do You Know Me, and board games are marked "coming next".
  - **Would You Rather** (`lib/play/games/wyr.js`):
    - 90 bilingual prompts in six topics (`lib/data/play/wyr.json`), questions seen lately skipped; 5, 9 or 15 questions.
    - Each picks in secret ("Guest has picked", never what), a mind can be changed until the reveal, and both picks are shown together. "In sync ✨" with confetti, or "Different!" with "Why? (ask in chat)".
    - The end: how in sync (a %), a badge, every question with both picks, Play again or Back to games.
    - Each choice in the reader's language, the other language under it.
  - **On a slow phone, no tap is lost:** a tap made while the last action is on its way is held (the newest wins) and sent when it returns, where it was dropped before; a "next" refused as stale is sent again once the current state is in, if it still makes sense; a pick is never resent by itself.
  - **The host landed on the film library** when nothing was loaded, in any mode (over Play's panel, Music's, Karaoke's): now in Cinema only.
- **The host's answers to 23.10 (2026-10-28):**
  - the map's disk is fine;
  - street photos with a Mapillary token, **and something without one** (openly licensed photos of places from Wikimedia Commons, by place);
  - **both are beginners** (Learn starts from the first words; pinyin and audio always on at first);
  - downloads are fine; games may use their chats; **no daily reminders** (the app is up when they plan to use it);
  - every game must make sense on a phone and a laptop.
- **Tests:** `tests/play-engine.test.js` (one game at a time; stale actions; the other's pick not in a view; a reveal; the end's score; an abandoned game; questions seen lately; the store's stats); `play_e2e.py` 12/12 (the shelf for both; the guest starts it; both languages; the pick not leaked; the reveal; a double tap is one step; a reload mid-game is the same question; the end's 60 %; the phone fits; the game counted; Play's own panel; no page errors); unit 204/204; modes 14/14; music 13/13; karaoke flow 12/12; home 19/19; Our room 25/25; library 5/5; phase 1 12/12; music_extra 8/8.

#### 0.x Changes in 0.81: duets

- **D-191:**
  - **Duets:** both singing the same song at once (each presses Sing; no setting).
  - **On the stage:** a score row per singer, in their colours.
  - **When both have finished (within two minutes):**
    - `karaoke_duet` with both scores, the duet's score (their average) with its stars, and a record flag;
    - the duet's card: both scores and stars, 👑 on the higher (or "A perfect tie"), confetti;
    - the Hall of fame keeps duets (`by: 'both'`, "Host & Guest · duet").
  - **The duet's recording** (`Takes.duetFor`): when both takes of the same song (and key) began within 8 s of each other, one mix of both voices with the track. Each voice is placed where it began, less its own device's delay, cleaned as a solo take, the host's a little left and the guest's a little right. Its card: "🎤 Host & Guest's duet". A take's voice is kept for its 15 minutes for this.
  - **The final card's count-up** goes by the clock (a busy device delayed its timer, and a solo card's count-up, still running, could overwrite the duet's score).
- **Tests:** `tests/karaoke-takes.test.js` (the duet: both voices and the track in it, the host's leaning left, the guest's right, once, and not across songs); `karaoke_duet_e2e.py` 5/5, three runs in a row (two score rows; the duet's card for both; its score the average; the duet's recording; the Hall of fame); unit 201/201; scoring 6/6; singing 8/8; flow 12/12.

#### 0.x Changes in 0.80: Karaoke's key change

- **D-190:**
  - **Key change** (the Key button on Karaoke's bar: ♭, ♯, Original; ±6 semitones; either singer):
    - the karaoke track is made again in that key, its tempo kept: `rubberband` (formants preserved) when this ffmpeg has it (checked once), else `asetrate` + `aresample` + `atempo`;
    - once per key, from the finished karaoke track: `kar_p3.m3u8` / `kar_m2.m3u8`, `kp3seg…`.
    - The song plays on in the old key meanwhile (the button shows "making"); when it's ready, both pages reload at the same spot in it.
    - The key is the song's (`room.karaokeKey` with its queue entry): the next song starts in its original key.
    - Scoring is transposed by it; a take is mixed with the track in the key it was sung in (that song's key only).
  - **Smaller fixes:** a failed key's handler logged with a `log` that didn't exist (it would have thrown); ♭ looked disabled beside ♯; the panel's tabs stay on one line (scrolling sideways if need be).
- **Tests:** `tests/karaoke-key.test.js` (3 up turns A4 into C5, 72.01; 2 down G4, 67.01; the length kept; with rubberband and without); `karaoke_key_e2e.py` 5/5, three runs in a row (both pages to ♯2 at the same spot; "making" until ready; the next song in its own key); `karaoke_score_e2e.py` waits for the song's analysis rather than a fixed 5 s (it missed under load); unit 200/200; all 62 browser suites.
- **The test machine:** after a restart it had one core, under a load of 4–5. The three timing checks (`features`' muted guest, `hold`, `sync`) missed there at times. The previous release missed `features`' the same way on it, so it's the machine, not D-190. `hold` and `sync` passed on reruns.

#### 0.x Changes in 0.79: lyrics that sync themselves; scoring and its show; the Hall of fame

- **D-189:**
  - **The song's singing** (`lib/vocal-analysis.js`, `lib/vocal-worker.js` on its own thread), from its original audio: the song's, or the video's (not the karaoke track's), 11 025 Hz stereo, 20 frames a second:
    - **when it's sung:** the middle's own share of the sound (left = right: vocals sit there; instruments spread), 150 Hz–3.4 kHz, as a ratio (a dB difference was dwarfed by frames whose sides went quiet);
    - **its melody:** YIN on the middle, 80–1000 Hz, where it's sung;
    - each frame describes its window's middle (46 ms after its start).
    - File: `vocal.bin` (`BSVP`). Made when a song plays in Karaoke and when its lyrics are asked for (`ensureVocal`).
  - **Lyrics that sync themselves:** `estimateOffset` tries ±10 s in 50 ms steps and puts the lines' starts on the singing's starts. It's applied only when clearly better than none and standing out from the rest, worked out once per song (`autoOffset`), and the person's nudge goes on top. Karaoke settings says "✓ Synced to the singing (+x s)".
  - **Scoring** (`public/js/pitch.js`, `public/js/karaoke-score.js`):
    - the singer's pitch from the mic (YIN at half the rate) every 50 ms, against the melody at the song's time, less the device's delay;
    - an octave apart counts as the same note; within ¾ of a semitone, full marks; less further off; frames with no melody don't count;
    - lines rated Perfect (≥ 80 %) / Great (≥ 60 %) / Good (≥ 35 %) / Miss, with a combo;
    - a score out of 100; stars at 90, 80, 65 and 50.
  - **The show:**
    - the score and combo on the stage;
    - a pop-up per line with a burst of stars (gold, pink, blue);
    - the final card for both (the score counting up, stars, the lines, the best run, "NEW RECORD!", Sing again, Next song), with confetti at 80 or a record.
    - The other page sees it all (`karaoke:score` → `karaoke_score`, `karaoke_result`).
    - "Try again" scores nothing for the attempt it throws away.
  - **The Hall of fame:** each singer's best per song, the top 50 (`MusicLog.recordScore`), in Karaoke's panel, with medals.
- **Tests:** the analysis on a known song (vocals 253 against 6; pitches exact; offsets 2.00, −1.50, none when already right); `tests/karaoke-score.test.js` (pitch at 48 and 44.1 kHz; in tune 100, an octave apart 100, a semitone off partly, a tritone little, silent 0, half sung about half); `karaoke_score_e2e.py` 6/6 (the show for both; a 440 Hz "voice" through a file-fed mic scores 100 with Perfect lines and a new record); unit 199/199; karaoke 10/10; flow 12/12; lyrics 9/9.

#### 0.x Changes in 0.78: Cinema's audio tracks; a sweep of the whole platform

- **D-188** (reported: a film with Italian, English and Japanese: English chosen but Italian heard; a switch buffered forever while the guest played on, until a refresh):
  - **The chosen track is on the stream itself:** `startStream` writes `AudioStreamIndex` into Jellyfin's transcoding URL (asking in PlaybackInfo isn't always heeded; Jellyfin's own pick, the first track, played). It's only an audio stream's index, never the video's.
  - **Smooth copies:** hls.js picks the playlist's DEFAULT itself after its track list arrives, undoing the choice; the choice is applied again after `MANIFEST_PARSED` and the first buffered fragment. The menu shows the track actually playing.
  - **A switch that doesn't come back:** after 12 s a fresh stream (no warm-up); after 12 more, back to the last track, said ("That audio track wouldn't load").
  - **The guest waits while the host's stream is replaced:** a reload starts the host's 1.2 s stall report (the browser sends no "waiting" for a replaced stream).
  - **A warmed stream that wasn't used** (too slow, or other settings) is stopped, not left converting.
  - **A regression of D-187 fixed:** with no station playing, the radio loop reset the playback rate every second, undoing the film sync's catch-up rate (`sync_e2e`'s "skip back" failed every time).
- **The sweep:**
  - **All 60 browser suites run** with `tests/e2e/browser/run_all.py` (each suite's settings from its header; a slice at a time): all pass.
  - **Then the patterns behind this week's reports searched for across the code:**
    - Music-only checks that left Karaoke out: lock-screen and headphone Next/Previous, and the lock screen's song;
    - plain-song (`yta-`) checks that left karaoke tracks out: Radio's mix lookup;
    - Radio could fill Karaoke's sing queue with plain songs: Radio and stations are Music's only.
  - **Karaoke: a tap reserves** a song in the sing queue (it starts at once if nothing plays; ▶ plays now), and says how many are before it.
- **Tests:** `tests/jellyfin.test.js` (Jellyfin's own pick doesn't win; a non-audio index isn't forced); `karaoke_flow_e2e.py` 12/12 (a reservation); `modes_e2e.py` (the host's tint waited for: it missed under load); all 60 suites; unit 197/197.

#### 0.x Changes in 0.77: Music and Karaoke mechanics; Karaoke's controls explained

- **D-187** (the host's report):
  - **The queue moves on when the media ends:** a song's media often ends a moment before the length YouTube gives; the host's page then paused the room, and the server's ticker (waiting for "playing past the length") never moved on. In Music and Karaoke, the page's `ended` sends `music:ended` (with `from`; the other page's report is stale), and `advanceSong` (shared with the ticker) moves on.
  - **Radio never goes back over what was heard:**
    - each page lines up silently when a station starts (muted, straight to the shared moment, then the sound; their own mute kept);
    - then `radioStep`: a small gap eased by the rate (≤ 3 %); ahead by more than 1.5 s, a moment's quiet (a pause), not a repeat; behind by more than 4 s, a skip on.
    - The shared moment is now − 12 s, with 2 s segments (ready in about 6 s, not 12; two minutes still kept).
  - **The visualizer on phones:** envelopes are made on demand for songs kept from before D-186 (`ensureEnvelope`, on a request for `viz.bin`); the page asks for up to 3 minutes.
  - **Lyrics:**
    - a new song's start at the top (they stayed at the last song's end);
    - matching checks the artist too (LRCLIB's search, NetEase, Kugou);
    - **lyrics timing** (`/api/music/lyrics/nudge`, ±0.25 s, for both, kept per song: the highlight, the wipe and a line tapped all follow it);
    - **"Wrong lyrics? Try another version"** (`/api/music/lyrics/another`: the other sources, the rejected one left out);
    - a source's translation covering less than 90 % of the lines is completed by the server's.
  - **Karaoke:**
    - **The guest is an equal** in Karaoke: search, hover lookups and the page's own control check had left it out.
    - **The screen is kept on** while Music or Karaoke plays (Wake Lock).
    - **The bar, labelled:** Restart, play/pause, Next, Vocals, Sing, **Try again** (the take in progress discarded, from the top, recording again) and Settings.
    - Shuffle, sleep, repeat, like and the stage picker aren't on Karaoke's bar.
    - **Karaoke settings** (a sheet in the panel, each with what it does): without headphones (speaker mode), hear myself, music video, pinyin, translation, lyrics timing with another version, and a pointer to the singing delay.
    - **Takes are named as in the queue.**
- **Tests:** `karaoke_flow_e2e.py` 11/11 (the queue on after an early end; the guest searches and picks; the screen kept on; labelled controls; Restart by the guest; Try again records once; the sheet; timing shared; pinyin hidden); `tests/radio-tuner.test.js` (the new sync rules); unit 196/196; karaoke 10/10; speaker mode 7/7; singing 8/8; music 13/13; lyrics 9/9; radio 6/6; music_extra 8/8; visualizer 3/3; modes 14/14; Our room 25/25; features 11/11; call 8/8; YouTube 22/22.

#### 0.x Changes in 0.76: the host's report: the visualizer, radio, and Karaoke's stage

- **D-186:**
  - **The visualizer:**
    - **On every phone:** once a song's audio is complete the server makes its envelope (`lib/viz-envelope.js`, its maths on a worker thread, `lib/viz-worker.js`: 16 bands, 20 a second, 40 Hz – 5 kHz; `BSV1` + fps + bands + bytes; `viz.bin` beside the song, YouTube or local).
    - Pages draw from it in step with the song when live analysis isn't there (iPhones) or hands back silence (some phone browsers; noticed after 2.5 s). Live analysis is used where it truly works.
    - It's asked for until it exists (it's made a little after the song starts). All three styles draw from 48 eased bands.
    - It fills the stage again (it had been pushed up by the lyrics' layout), centred a little above the middle, the bars clear of the title.
  - **Radio** (reported: repeats at the start, cut-outs on the phone, loose sync, overflow):
    - **The tuner reads at the station's own pace** (`-re`): the burst stations send on connecting was stamped "now", and the pages' sync jumped back.
    - **Two minutes kept** (`hls_list_size 30`, `hls_delete_threshold 8`; it was 40 s, and a slow phone fell behind into deleted segments).
    - **Segment numbers from the clock** (`hls_start_number_source epoch`, `discont_start`; a reconnect never reuses a name); a reconnect keeps the folder.
    - **Both pages sit at now − 20 s** (was 10), with hls.js 18 s behind the edge and a 30–60 s buffer.
    - **Corrections:** none in the first 6 s; at most 3 % for small gaps; a jump only past 4 s.
    - **Phones:** the station's name in two lines at most, the song in one, the art smaller on narrow ones.
  - **Karaoke's stage:**
    - **The music video behind the lyrics:** the song's video is fetched with its karaoke track, played muted on a second, smaller hls.js (loaded if the page hadn't yet) and kept within 0.35 s of the karaoke track. It's dimmed (brightness 0.6), under a shade, with the lyrics outlined. A "Music video" switch is in the panel, on by default on a laptop, off on a phone (data).
    - **No lyrics:** said plainly, in the middle.
    - **A three-dot countdown** to the first line.
    - **"🎤 Host is singing"**, with the singer's live level, on both pages.
    - **The stage follows the song** whatever brought it (it went stale after a switch to the guide track and back).
    - **Lyrics for Karaoke use Karaoke's own queue:** they read Music's, so matched by the video's title, not the song's.
    - **Karaoke's clock runs** (it stood at 0:00). On phones the transport is one row of eight (no shuffle, sleep or repeat there).
  - **The video's packaging clears only its own files and keeps the song's other versions' state:** it cleared the folder mid-way through a karaoke track.
- **Tests:** `music_viz_e2e.py` 3/3 (a phone without live analysis); `karaoke_e2e.py` 10/10, three times in a row (the music video in step; off on the phone; no lyrics); the envelope in `tests/youtube.test.js`; the sync correction in `tests/radio-tuner.test.js`; unit 196/196; singing 8/8; speaker mode 7/7; music 13/13; lyrics 9/9; music_extra 8/8; radio 6/6; modes 14/14; YouTube 22/22; Our room 25/25; features 11/11; call 8/8.

#### 0.x Changes in 0.75: pinyin for every Chinese song; Karaoke without headphones

- **D-185:**
  - **Pinyin** (`lib/pinyin.js`, `lib/data/pinyin.json`, 585 KB, server-side) from Unicode's Unihan readings, which the host supplied (`kMandarin`, the most common reading first; 44,355 characters).
    - 122 everyday words are read otherwise (长大 zhǎng / 天长地久 cháng, 重新 chóng, 还是 hái, 觉得 jué…), matched longest first.
    - The tone changes: 不 → bú before a 4th tone; 一 → yí before a 4th, yì before the others, yī in counting and dates.
    - Latin words are kept; punctuation is a gap.
    - The lyrics route gives every Chinese line without a reading of its own one (Kugou's readings first).
  - **Karaoke without headphones ("speaker mode"):** automatic (following "I'm using headphones"), or set on or off on the device (a toggle on Karaoke's transport: automatic → on → off).
    - While a take records in speaker mode:
      - hearing yourself is off (it can't be turned on);
      - the mic uses the browser's echo cancelling;
      - the music on the singer's device drops to 60 %;
      - the call's incoming sound is muted there (`call.quietRemote`);
      - `karaoke:singing` has the other page hold its call mic (`call.holdMic`; the person's own Mute still wins after; their Mute button says why);
      - both are told.
    - It's all restored when the take ends.
    - The mix gates the voice (`agate`), quieting the music that leaked in between phrases.
  - **The take card** is now in Karaoke's side panel (on the stage it covered the lyrics). Presence reads "listening in sync" in Karaoke too.
- **Tests:** `tests/pinyin.test.js`; `karaoke_speaker_e2e.py` 7/7 (in a real call between two pages); unit 196/196; call 8/8; karaoke 7/7; karaoke singing 7/7; lyrics 9/9; music 13/13; audio settings 12/12; Our room 25/25; features 11/11.

#### 0.x Changes in 0.74: singing in Karaoke; a guard for the wording

- **D-184, singing (M7, part 2):**
  - **The transport in Karaoke:** Sing (the mic, its level as a ring), Hear myself (the singer's voice in their headphones with a light echo; on by default only with "I'm using headphones"), and Guide vocals.
  - **The mic** uses `AudioPrefs.constraints('sing')` (no noise suppression or automatic gain; echo cancelling only without headphones).
  - **A take:**
    - recorded (MediaRecorder, Opus) from the song time Sing was pressed; it ends at a second tap, a new song, or the song's end;
    - sent with the device's delay: its input latency plus the context's base and output latency, plus the singer's own fine-tune ("Singing delay", −200 to +300 ms, in Audio settings);
    - mixed on the server (`lib/karaoke-takes.js`) with the karaoke track from that time: the voice moved earlier by the delay, a low cut, a compressor, a little echo, a lift; a limiter over the mix; AAC;
    - `karaoke_take` gives both a card (play, Download, "Gone in N min");
    - served by `/api/karaoke/take/:id.m4a` to its room only, and deleted after 15 minutes.
  - Take files are named `take-…`: an id beginning with "-" was read by ffmpeg as an option.
- **The wording guard** (`tests/i18n-keys.test.js`): every `t('…')` in `public/js` must be in both the English and the Chinese wording. Twice a key was added at a stale anchor and the page showed its raw name; it caught this session's ten.
- **Tests:** `tests/karaoke-takes.test.js` (a real mix: both tones in it, its length less the delay, its room only, gone after its time); `karaoke_sing_e2e.py` 7/7 (Chromium's fake mic); unit 195/195; karaoke 7/7; lyrics 9/9; music 13/13; audio settings 12/12; call 8/8; modes 14/14; Our room 25/25; features 11/11; chat 15/15.

#### 0.x Changes in 0.73: lyrics part 2; Karaoke

- **D-182, lyrics, part 2:**
  - **Kugou's KRC** (`decodeKrc`: base64, skip "krc1", XOR with its key, zlib; `parseKrc`): word-timed lines; per-word readings (type 0: pinyin, romaji…) and a translation per line (type 1). Credits and the "Artist - Title" header are dropped.
  - **The order:** Chinese titles Kugou, NetEase, LRCLIB; others LRCLIB, Kugou, NetEase.
  - **A translation for the reader:** `translationFor(key, lang)`. When the lyrics aren't in the reader's language and no source had a translation, the server makes one (`llm.translateList`: numbered lines, JSON, checked for the right language and for none missing; behind chat; else the basic translator line by line), once per song and language, kept with the lyrics (`trs`). `lyrics_ready` tells the room.
  - **The stage:** the reading above the line when the song isn't in the reader's language, the translation below; word by word, the current line's words fill as they're sung (a wipe each frame).
  - Pinyin from a library waits for a session with the network (adding a dependency needs the lock file updated); Kugou's own readings cover many songs.
- **D-183, Karaoke (M7, part 1):**
  - **Karaoke uses Music's screen and machinery** with its own sing queue (`modeState.karaoke`; each mode its own, sent on a switch). The guest is an equal; the ticker moves on at a song's end.
  - **A song's karaoke track** (`ytk-<id>`, `addKaraoke`) has the vocals reduced: the side signal (left − right, where centred vocals cancel) above 160 Hz over the original's bass, then AAC HLS (`kar.m3u8`, `kseg…`), its loudness measured.
  - The GPU separator (`audio-separator`, needing its own container and models) is the upgrade later; nothing else changes then.
  - **"Guide vocals"** (`karaoke:guide`): the original track at the same spot (kept until ready), and back.
  - **The stage is the lyrics, bigger** (word wipe, readings, translation; one lyrics cache for the song and its karaoke track). The cats keep company while a track is made ("Getting the song ready to sing…"). In Karaoke there's no stage picker and no Radio tab, and on phones the song is one small line under the lyrics.
- **Tests:** `tests/music-lyrics.test.js` 4/4 (a real encoded KRC; translation for the reader: once, kept, the room told; none for the same language; a short one refused); `tests/youtube.test.js` (the karaoke track: the centre more than 25 dB down, the bass within 6 dB); `music_lyrics_e2e.py` 9/9; `karaoke_e2e.py` 7/7 (laptop and phone); unit 193/193; music 13/13; music_extra 8/8; races 5/5; modes 14/14; cats 6/6; YouTube 22/22; radio 6/6; Our room 25/25; features 11/11.

#### 0.x Changes in 0.72: album art, Radio off by default, the audio chain made safe, translucency, lyrics

- **D-180** (the host's report):
  - **Album art in Music's search:** `/api/yt/art` falls back to the song's video thumbnail (`&id=`) when the album art can't be had, and says why once per image host (Status → Recent problems).
  - **Radio when the queue ends: off by default** (`musicRadio: false`; switched on in the Queue tab).
  - **The audio chain** (`music-audio.js`) is made only after the page has been tapped, and the music is routed through it only once its audio context runs. A phone keeps a new context paused until a tap, and the music would have been silent, and the visualizer flat. Until then the visualizer moves on its own.
    - The visualizer does work on Android phones (Huawei included; tested in an emulated phone); only iPhones can't follow the music.
    - It now uses the stage's upper part, with the song's details in a strip under it (they overlapped).
  - **Translucent surfaces:** the side panel, the music bar, and the search and chat fields let the background's particles through (a 3 px blur keeps text readable; more opaque where blur isn't supported).
- **D-181, lyrics (M6, part 1)** (`lib/music-lyrics.js`):
  - LRCLIB (line-timed) and NetEase (Chinese songs, and a Chinese translation by line); a Chinese title asks NetEase first.
  - YouTube titles are tidied ("(Official Video)", "【官方MV】", "- Topic", "ft."), and the song's length picks the right version.
  - Songwriting credits are dropped; each song's result is kept on disk.
  - `/api/music/lyrics` returns the room's current song's lyrics.
  - **The Lyrics stage** (stage picker: Artwork, Lyrics, Bars, Rings, Aurora): the current line lit and kept in the middle; a line tapped is gone to; the Chinese translation under each line for a reader of Chinese; the source credited.
- **Tests:** `tests/music-lyrics.test.js` 2/2 (LRC fractions as decimals: `.1` is a tenth); `music_lyrics_e2e.py` 5/5 (laptop and phone); `music_extra_e2e.py` 8/8 (Radio off by default); unit 190/190; music 13/13; Ours 6/6; radio 6/6; status 9/9; chat 15/15; Our room 25/25; features 11/11.

#### 0.x Changes in 0.71: M5, Internet radio: listening together

- **D-179:**
  - **`lib/radio/browse.js`:** the catalogue read-only from the main thread (WAL readers alongside the radio's thread), working stations only:
    - search (FTS), a tag (`g:`, `l:`, `d:`), or the most popular;
    - chips for genres, languages and decades (kept 2 minutes; the working count always current).
    
    Served by `/api/radio/browse` (the host, or the guest in Music).
  - **`lib/radio/tuner.js`, one ffmpeg per station:**
    - output is fMP4 HLS with `EXT-X-PROGRAM-DATE-TIME`, 4 s segments, 10 kept;
    - `.pls` and `.m3u` links are resolved, and only public addresses are tuned (redirects re-checked);
    - the server reads the station itself and strips ICY `StreamTitle` as it comes (ffmpeg reports only the first title), piping the audio in, so it's one connection; HLS stations go to ffmpeg directly;
    - a dropout reconnects (2, 5, 15 s); three failures in two minutes give up;
    - a station stops 60 s after the last room leaves it;
    - files are on fast storage, served by `/radio/:id/:f` to a room on it.
  - **A station is a title** (`radio-<id>`; `lib/radio/titles.js`): live and audio only, with its name, genre, the song playing and its state. `music:station` plays it (a synchronised start when ready); Next goes back to the queue. `radio_now` and `radio_failed` go to the rooms on it. Real use feeds the catalogue's checks (`played`).
  - **Sync:** each page aims at now − 10 s on the shared clock, by the playing segment's wall clock (`hls.playingDate`): a gentle rate change of at most 5 % for small gaps, a jump over 1.5 s (`public/js/radio-sync.js`). The room's position doesn't apply; the guest follows play and pause only.
  - **The screen:** Music's Radio tab (search, chips, the working count, stations with their genre, language and bitrate, More); the stage (round generated art, LIVE, the station's name, the song playing, "Tuning in…"); the transport (LIVE in place of the seek bar, Previous off); ♥ likes the station; the lock screen shows the song.
  - **Found by the boot test:** `server.js` gave the library its radio titles before they were made, and crashed at start. They're now looked up when used.
- **Tests:** `tests/radio-tuner.test.js` 3/3 (browsing; the tuner with a stand-in ICY station: live HLS with the wall clock, titles as they change, a private address refused, stopping after the last listener; the sync correction); `radio_listen_e2e.py` 6/6 (laptop and phone). This Chromium can't decode AAC, so playback runs on the stand-in player and the sync math is unit-tested. Unit 188/188.

#### 0.x Changes in 0.70: memory and CPU, made visible and leaner

- **D-178** (the host: "VmmemWSL" near 16 GB of 32; Docker 4.74 GB, 112% CPU).
  - **What it is:** VmmemWSL is the whole WSL2 virtual machine, Docker and Linux's file cache included. WSL2 may take up to half the RAM, and returns cache slowly. The containers' real use is Docker's figure.
  - **Status → Resources** (`lib/resources.js`): the app's memory; every helper it's running (from `/proc`: ffmpeg, ffprobe, yt-dlp, git), each with CPU (two samples 0.4 s apart) and memory; the AI models loaded (`/api/ps` of Ollama and speaches: size, how much is on the graphics card, when it unloads); and a line on what VmmemWSL is.
  - **Leaner defaults:** the radio's checks run 8 at a time (were 20; fewer while watching), the AI translator unloads after 15 idle minutes (`OLLAMA_KEEP_ALIVE`, was 30), and speech-to-text after 5 (`WHISPER_TTL`; it stayed loaded).
  - **`./limit-wsl-memory.sh [GB]`** (12 by default) edits `%USERPROFILE%\.wslconfig`: `[wsl2] memory=…GB`, and `[experimental] autoMemoryReclaim=dropcache` (idle cache handed back). It keeps other settings and makes a backup first; then run `wsl --shutdown`. The README has a Memory section.
- **Tests:** `tests/update.test.js` (the helper against a sample `.wslconfig`); `status_e2e.py` 9/9 (Resources); unit 185/185.

#### 0.x Changes in 0.69: Music's polish, likes and "Ours", YouTube Music's search, the music folder

- **D-175:**
  - **The Music screen, from screenshots:**
    - a song without a picture shows the generated artwork (it showed an empty, lopsided stage);
    - on phones, the transport is a grid: the buttons in one row, the times and the seek bar together underneath (the times were misplaced);
    - presence reads "listening in sync" in Music.
  - **Likes and "Ours"** (`MusicLog`, per room): ♥ on the transport; the Ours tab with Liked (Play all: `music:addMany`), Played most together (with ×counts) and Recently played. Every song that starts is recorded.
  - **YouTube Music's own search** (`musicSearch`: `WEB_REMIX`, songs only): the song, its artist, album and length, and square album art through `/api/yt/art` (Google's image hosts only; cached on disk). Plain YouTube is the fallback. `kind=music` on `/api/youtube/search`.
- **D-176, the host's own music folder** (`lib/music-local.js`):
  - `MUSIC_HOST_DIR`, mounted at `/app/music` read-only (default: the project's empty `music/` folder); hidden while empty.
  - Each track is read once with ffprobe (tags, or "Artist - Title" from its name; its length and embedded cover) and remembered; a scan every 10 minutes reads only new or changed files.
  - A track is converted to AAC HLS when first played (a pending `local` title is put in use, like a pending YouTube one), so FLAC plays on an iPhone too.
  - It's served by `/music/:id/:f` to a room on it; covers by `/api/music/art/:id.jpg`. Search shows "On this computer" first.
- **D-177, the test machine:**
  - The last session's two "regressions" weren't the app's. The test machine's disk was full (29,112 temporary folders, about 10 GB, left by tests), so the browser crashed.
  - `modes_e2e.py` started the film with `video.play()`, ahead of the room's synchronised start; a mode keeps the room's own spot. It now presses play like a person.
  - The unit tests run with their own `TMPDIR`, removed at the end (`scripts/run-tests.js`); so do the browser harness's runs.
  - The cats avoid the last three scenes (one could come back after a switch to another mode and back).
- **Tests:** unit 184/184; `music_local_e2e.py` 7/7; `music_ours_e2e.py` 6/6; music 13/13; music_extra 7/7; races 5/5; YouTube 22/22; chat translation 7/7; sync 14/14; features 11/11; chat 15/15; status 8/8; radio builder 6/6; audio settings 12/12; cats 6/6; colours 5/5; modes 14/14; Our room 25/25.

#### 0.x Changes in 0.68: chat translation, WeChat-like; the sleep timer confirmed

- **D-174, chat translation** (reported: sometimes not translated, often inaccurate or made up). Causes found: the page took a message's language from who sent it (the guest's English was "translated from Chinese", so the model rewrote or invented, and a page set to Chinese never translated); the model had no context, no firm boundary between text and instructions, and forced JSON at temperature 0.3; and after 6 s (common while it was busy with subtitles) it fell back to the basic translator.
  - **`lib/chat-translate.js`:**
    - `detectLang` reads the text (Han against Latin letters; kana and hangul are "other"; emoji, numbers and links alone give none);
    - `ChatTranslator.translate` uses a system prompt (translate only the `<message>`; never answer, comment or add; keep emoji, numbers, links and names; keep the tone; translate slang by meaning), four examples each way, and the last 6 messages as context (marked not to translate);
    - plain text at temperature 0.1, then 0, then the basic translator;
    - `check` refuses chatter ("Sure…"), the wrong language, a length many times off (and short messages over 50 or 30 characters), and labels or quotes;
    - repeats are remembered (300 entries).
  - **The server translates once** (`chat_translation` to the room): English into Chinese, Chinese into English, anything else into both. `message.lang` comes with each message and the send's ack. The context lives in memory only (chat isn't stored).
  - **Each page** shows a translation whenever a message's language isn't the reader's own: received messages are replaced, with "show original"; one's own foreign-language messages show the translation underneath.
  - **One model client** (shared) with a priority gate: one request at a time, chat ahead of subtitle batches (`translate` priority 1, `chat` priority 0), 15 s for chat. `OLLAMA_KEEP_ALIVE` is 30 m. Voice transcripts use the same translator.
- **The sleep timer works:** its "end of this song" pause reaches the host's page (traced: it paused at 20.0 s of a 20 s song). The test had taken the guest's brief pause during a seek for the stop. `music_extra_e2e.py` is 7/7 with a real check, Radio included.
- **Tests:** `tests/chat-translate.test.js` 4/4; `chat_translate_e2e.py` 7/7, plus 1/1 with a model that chats back (`E2E_FAKE_LLM_BAD=1`); chat 15/15; voice transcripts 2/2; features (its muted-autoplay sync check lands near its 0.4 s limit under load: −0.36 s on a pass).

#### 0.x Changes in 0.67: two people at once; the visualizer; levelling; sleep; dedications; Radio

- **D-172, two people at once** (the host's idea, extended):
  - **A song picked to play now within 5 s of the other person's pick plays next instead**, and the second person is told "[name] just picked a song: yours plays next". The same person picking again has changed their mind, so theirs plays.
  - **A jump in the queue** within that window moves the song to play next.
  - **Next, Previous and choosing in the queue carry `from`** (the song the person saw playing). If it has changed meanwhile (the other tapped too, or it moved on by itself), nothing happens, so two taps on Next skip once.
  - **Removing a song already removed** is fine.
  - Play and pause were already safe: the page sends what it means, not a toggle.
  - `music_race_e2e.py` 5/5 (`navigator.webdriver` exposes the socket to tests only).
- **D-173:**
  - **`music-audio.js`:** one Web Audio chain (the player → gain → analyser → the output; the chosen output via `AudioContext.setSinkId`), skipped on iPhones (Safari can go silent with HLS).
  - **Even loudness:** each song's `gainDb` (0.25–4×, eased in).
  - **The stage picker:** Artwork, Bars, Rings or Aurora (remembered as `bs.music.stage`); 60 fps on laptops, 30 on phones; on iPhones it moves gently on its own.
  - **Sleep timer** (`music:sleep`: 15, 30, 60 or 90 minutes, "end of this song", or off): a fade over its last 30 s (`music_sleep`), then a pause from the server, with the moon button's minutes left.
  - **Dedications:** ♥ on a search result, with a note; it joins as play next; when it starts, `music_dedication` shows a card on both screens ("For you, from …" / "Your dedication to …").
  - **Radio** (`musicRadio`, on by default; the switch is in the Queue tab): when the queue ends, up to 10 songs from YouTube's own mix for the last song (`youtube.mix`), marked Radio.
- **Tests:** unit 178 (two YouTube tests missed once under the full parallel run, then 11/11 alone); music 13/13; races 5/5; modes 14/14 (its position check updated for D-170); audio settings 12/12; Our room 25/25.

#### 0.x Changes in 0.66: Music mode's queue and screen

- **D-171:**
  - **`lib/music.js`, the shared queue** (in `room.modeState.music.extra`, saved with the room). Items are `{ qid, key: yta-…, title, artist, duration, thumb, addedBy }`, at most 500.
    - add (at the end, or next) and move: what's playing stays playing;
    - remove: the playing song moves on;
    - jump; clear;
    - next (on its own end, repeat one plays it again; a tap on Next always moves on);
    - previous (past 4 s it starts the song again);
    - repeat off / all / one;
    - shuffle (what's coming is reshuffled once, visibly);
    - `upcoming` (fetched ahead).
  - **Realtime events:** `music:add` (`now` / `next`), `music:move`, `music:remove`, `music:clear`, `music:jump`, `music:next`, `music:prev`, `music:shuffle`, `music:repeat`. These need Music mode, and the host or a guest with `musicGuestEqual` (on by default), and send `music` to the room.
    - **Joining** carries the queue.
    - **An added song** becomes a title at once (`prepareSong`: `addLazy`).
    - **`playItem`** sets the title, then the server starts it 1.2 s ahead (`startSong`, marked `by: server`, cause `song`, which the host's page follows instead of re-asserting its pause), or when its audio is ready (`startWhenReady`).
    - **A 0.5 s ticker** moves a playing room on at its song's end, by yt-dlp's length (search lengths can differ).
  - **`canControl`** (server and page): in Music, the guest controls by default. YouTube search and the hover lookup allow the guest in Music.
  - **`public/js/music.js`, the screen:**
    - **the stage:** the song's artwork over a blurred backdrop, its title and artist, "Getting it from YouTube…" while pending; the cats when nothing plays;
    - **the transport:** shuffle, previous, play/pause, next, repeat (with a "1" badge for one), and a seek bar with times;
    - **the panel's Search and Queue** (entering Music opens it): results with play now, play next and add; the queue with who added each (in their colour), the playing one with a little equaliser, earlier ones dimmed, ↑ ↓ ✕, and Clear;
    - **lock-screen metadata** (title, artist, artwork) with previous and next.
- **Tests:** `tests/music.test.js` 3/3; `music_e2e.py` 13/13 (both play together; the guest adds; Next; moving on at the end; repeat one; the lock screen; Clear).
- **Next in M4:** the visualizer stage; even loudness (`gainDb`); Radio (YouTube Music's, when the queue ends); sleep timer; dedications; likes; the local music folder; YouTube Music's own search.

#### 0.x Changes in 0.65: M4, Music mode, begun

- **D-170, foundations for Music:**
  - **Each mode has its own title and spot:** `setMode` saves the left mode's `videoId` and position and restores the entered mode's (or none) through `switchVideo`, paused. The room sends that mode's `title` (cause `mode`, not announced), so the pages load the mode's own media. Coming back to Cinema brings the film back at its spot.
  - **Songs as audio-only YouTube packages:** `yta-<id>`, through `describeAudio` and `addAudio`. The best audio (the original first) is downloaded by yt-dlp into ffmpeg: AAC 256 kbps, fMP4 HLS, 6 s segments (`audio.m3u8`, `ainit.mp4`, `aseg*.m4s`, beside the video's package). It's playable after 2 segments, announced as `yta-`. Its loudness is measured when complete (EBU R128 → gain to −14 LUFS, within ±12 dB; `youtube.gainDb`), and only then is it marked complete. It's served by `/yt/:id/audio.m3u8` for a room on `yta-<id>`; `onVideoInUse` fetches it.
- **Tests:** `tests/youtube.test.js` 11/11 (a song end to end: the original audio, AAC only, its gain); the storage test (Music has no title of its own yet; the film is back at its spot).
- **Next in M4:** the music queue in `modeState.music`, synced as events (add, move, remove, next, shuffle, repeat) and played through `yta-` titles; the stage and the transport; YouTube Music search; equal permissions; Radio; sleep timer; dedications; likes; lock screen.

#### 0.x Changes in 0.64: tidier playlists, a safer update, fast storage

- **D-169:**
  - **Playlist rows:** built with their own play action (copying a row dropped its thumbnail's fallback, so a broken image showed, reported); private and deleted videos are left out (YouTube's `isPlayable: false`, "[Private video]"); details read "Video 3 · 3:32"; an untitled video reads "Untitled video", over generated artwork.
  - **`update.sh`:**
    1. stops the app;
    2. copies the database to `data/backups/before-update-<time>/` (the three newest kept);
    3. removes files the previous release shipped (`.release-files`, written into every package) that the new one doesn't (never `data/`, `videos/`, `.env` or the host's own files);
    4. copies the new files;
    5. shows "3.0.0-x → 3.0.0-y";
    6. rebuilds and starts (`start.sh`: `up -d --build`, then waits for health).
    
    `UPDATE_NO_DOCKER` and `UPDATE_NO_START` are for tests.
  - **Fast storage:** the `app_cache` volume (Docker's own, surviving updates) at `/app/cache` holds the radio catalogue (`RADIO_DB_DIR`; millions of small writes were slow on the Windows drive) and YouTube's self-updating yt-dlp (`YTDLP_DIR`; every search and play started it from there). An older `data/radio.db` moves there once; `data/bin` is removed; a copy that can't run falls back to the image's.
- **Tests:** `tests/update.test.js` (a real update of a stand-in installation); `youtube_e2e.py` 22/22 (playlist rows).

#### 0.x Changes in 0.63: YouTube kept compact

- **D-168** (the host: no need to keep 30 GB of videos unlikely to be played again). `YouTube.cleanup(ctx)` runs 2 minutes after start-up and then every 15 minutes:
  - **What plays in any room stays.**
  - **What's in any Up next stays.**
  - **Finished (or barely started) videos go 12 h after they were last played** (`YOUTUBE_KEEP_HOURS`); **unfinished ones** (a resume position in any room) **after 3 days** (`YOUTUBE_KEEP_UNFINISHED_DAYS`).
  - **One copy, not two:** once a video's smooth copy (1080p + 540p) exists and nobody's watching it, its downloaded package is dropped (`rawDropped`), and the smooth copy is what plays. If that copy is removed later, the video is fetched again rather than being unplayable.
  - **The cap counts both kinds of copy:** `YOUTUBE_CACHE_GB`, now 5 (it was 30), least recently used first, never what plays.
  - **A removed video keeps its details** (title, chapters, subtitles, series): playing it again fetches it again (`evicted`). Thumbnails of videos gone for a week go too.
  - **While a playlist video plays,** the next one is fetched once the current download completes, so it starts at once.
  - The YouTube card shows the cache (both kinds of copy), the rules, the last tidy, and **Clear the cache** (`POST /api/youtube/clear`: everything not playing).
- **Tests:** `tests/youtube.test.js` 10/10 (every rule, the cap, Clear, coming back).

#### 0.x Changes in 0.62: YouTube's audio, playing at once, playlists as series

- **D-167:**
  - **The original audio:** videos now carry dubbed tracks (some made by YouTube's AI), and the best-bitrate choice picked a dub (reported: "some random language"). `chooseFormats` puts the original first (yt-dlp's `language_preference`, "original" in the note; dubbed or descriptive last), then AAC, then quality.
  - **The audio menu for YouTube:** `audioTracksOf(info)` gives the best track per language, original first; untagged tracks are the original's. The CC sheet's Audio row lists them: the app's language name, else YouTube's ("Spanish (Spain)"), marked Original or Dubbed.
    - The host's choice (`POST /api/youtube/audio`) makes the package again with that track, for both: the old smooth copy is removed, `titleChanged` pauses the room at its spot and shows it's being fetched, and it plays again when ready if it was playing.
    - A choice that's no longer offered falls back to the original.
  - **"Play now" on a title that isn't ready** is remembered (`room.startWhenReady`) and it starts when `titleRefreshed` sends it (it waited paused, reported). A pending YouTube title is now put in use (fetched) when played, so a playlist's lazily added videos load.
  - **Playlists:**
    - search asks for playlists too (a second request alongside, in both of YouTube's shapes: `playlistRenderer` and `lockupViewModel`);
    - `GET /api/youtube/playlist` gives a playlist's first 100 videos (YouTube's `browse`; yt-dlp as the fallback);
    - `POST /api/youtube/playlist/play` and pasted playlist links play it **as a series**: the videos are its episodes (`describe().series`, `ytpl-<id>`, kept in `playlists.json`), with the episode list, "next episode" and autoplay from D-110/D-121;
    - in search, a Playlists group (a stack with its count); opening one lists its videos with a back arrow and Play all; tapping a video plays from it.
  - **Videos saved before this version** (no language list; they may carry a dub) are fetched again the next time they play, and their smooth copies are removed.
- **Tests:** `tests/youtube.test.js` 9/9; `youtube_e2e.py` 21/21 (playing by itself once ready; the audio menu and switching to the dub; playlists found, opened and played as a series).

#### 0.x Changes in 0.61: the host's second report

- **D-165, YouTube feels quick:**
  - **A search result plays at once:** its title and length go with the click, `add(id, { wait: false })` answers immediately, and the room shows "Getting it from YouTube…" while yt-dlp looks it up. It had waited for the lookup: a few seconds of yt-dlp starting up.
  - **A lookup starts when a result is hovered, touched or focused** (`POST /api/youtube/prefetch`, kept 30 minutes) and is reused by the download.
  - A pasted link still waits, so problems show in the form.
  - **Subtitles are fetched by yt-dlp** (`--load-info-json`, `--skip-download --write-subs/--write-auto-subs --sub-langs … --sub-format vtt`), in their own temporary folder (the package clears the video's folder). The server's own requests got "HTTP 429", reported. A refusal is retried once after 20 s.
- **D-166, the radio collection by git:** GitHub sent the big repository's `.tar.gz` slowly (23 MB in 6 minutes, reported). The reader handles 4 MB/s (3,276 lists/s) and the catalogue 560 lists/s, so the download was the bottleneck.
  - `lib/radio/gitsource.js`: a shallow clone (`--depth 1 --no-checkout`) with its progress shown, then `ls-tree` with git's checksums (unchanged lists aren't even read), `+checked+` first, and blobs read by one `cat-file --batch` process. The clone is deleted afterwards (`RADIO_TMP`).
  - It falls back to the archive where git isn't installed; git is added to the image.
  - The Radio card shows "Downloading the collection: 45% · 120 MB at 8 MB/s", then "Reading the collection: N of M lists".
- **Responsiveness:** a pause in the first minute is labelled "while starting up: normal" (no warning); the time of the longest pause is shown.
- **Tests:** `tests/youtube.test.js` 7/7 (an instant add, a reused lookup, a 429 retried); `tests/radio.test.js` 11/11 (the git route with a real local repository: `+checked+` first, unchanged lists not read, changes and removals, no clone left).

#### 0.x Changes in 0.60: heavy work off the main thread

- **D-164** (reported: "the entire website is just very very slow"). Everything (pages, buttons, chat, sync) waits behind the server's main thread. Two jobs did heavy work on it.
  - **Intro detection's fingerprinting:** every show was re-analysed after D-144. It blocked for 299 ms at a time on three short test episodes, longer and repeatedly on real seasons. It now runs on a worker thread (`detectShowInWorker`, `lib/intro-detect-worker.js`; cancelling and its log still work), and blocks for 3 ms at most.
  - **The radio catalogue:** batches recompute thousands of stations in SQLite. It now runs on its own thread (`lib/radio/thread.js`), with `lib/radio/host.js` (`RadioThread`) giving the main thread the same surface (progress and log as sent, refresh, cancel, boost, played, stop), passing "in use" every 2 s, and restarting the thread after a crash (30 s, at most 5 times).
  - **Refresh during the first check** only updates the collection (it used to replace the first check).
  - **`lib/responsiveness.js`:** the server's pauses are measured (event-loop delay). The Versions card shows the longest of the last 10 minutes (a warning above 300 ms), and a pause over 500 ms is logged with what was running.
  - **Tests:** `tests/radio-thread.test.js`: 12,000 stations built and checked on the thread while the main thread's longest pause stays under 150 ms; Refresh; a clean stop; the monitor.

#### 0.x Changes in 0.59: the host's report after M3

- **D-161, YouTube:**
  - **Downloads by yt-dlp:** ffmpeg fetching YouTube's URLs itself got "403 Forbidden" (reported). Each format is now downloaded by yt-dlp (`--load-info-json`, from the details already looked up; `-o -`) into an ffmpeg pipe (`pipe:3`, `pipe:4`). A download that fails ends the package with yt-dlp's reason in plain words. `info.json` is deleted afterwards and never served.
  - **Fast search:** YouTube's own search interface (`youtubei/v1/search`, videos only), parsed wherever `videoRenderer` sits, with yt-dlp as the fallback (it starts a process each time, which was slow, reported). Results are kept for 10 minutes. The page cancels a search still on its way when a newer one starts (debounce 300 ms).
  - The test media is fragmented MP4, as YouTube's DASH formats are.
- **D-162, the radio collection as one archive:** the host's collection has 99,031 lists (one request each was slow and impolite).
  - GitHub's `.tar.gz` (`codeload.github.com`) in one request, unpacked as it streams in (`lib/radio/tarball.js`: ustar, PAX paths, GNU long names; nothing kept on disk).
  - Each file's checksum is git's own blob sha, so unchanged lists are skipped; changed ones are saved 50 at a time (save points); lists not in a complete read are removed.
  - Errors travel through `pipeline` (a lost connection failed as an unhandled error before).
  - A started list-by-list build is taken over (`archiveReadAt`).
  - The Radio card shows lists read and MB downloaded.
- **D-163, small fixes:**
  - **Episode names:** underscores separate words (`2_broke_girls_s01e03` was not recognised, and the show's name came out as "broke", reported); all-lowercase names get capitals.
  - **Status page:** a line's buttons wrap under its text (they squeezed the Radio card's text to one letter a line, 735 px tall, reported); two or more buttons go on their own row.
  - **The search box:** no square outline inside the rounded one, no browser ×, and a soft glow while typing; Escape clears it; Rescan is hidden in YouTube mode.
  - **Phones:** Invite is icon-only under 420 px, and the language button never wraps.
  - **Screen sharing:** the compatible-input fallback is a note, not a warning in Recent problems, and the Status line says it's normal.
- **Tests:** `tests/youtube.test.js` 6/6; `tests/radio.test.js` 10/10 (an archive with a long path; skipping, changes and removals; a lost connection keeping its batches); `youtube_e2e.py` 15/15; `radio_builder_e2e.py` 6/6 (the stand-in GitHub serves the archive).

#### 0.x Changes in 0.58: M3, YouTube in Cinema

- **D-159, YouTube:**
  - **`lib/youtube/ytdlp.js`:** yt-dlp with `--js-runtimes node`, the optional `--cookies` (`YTDLP_COOKIES`), and `--ignore-config`; errors in plain words (the bot check, age, unavailable, 403); parsing watch, youtu.be, shorts, live, music and playlist links; `chooseFormats`: the best video ≤ 1080p (H.264 at equal height, copied) plus the best audio (AAC preferred); audio only for Music.
  - **`lib/youtube/index.js`:** a title `yt-<id>`:
    - the details come back at once;
    - ffmpeg reads the video and audio URLs (with their headers, reconnecting) into an EVENT fMP4 HLS package (4 s; copying H.264/AAC, otherwise libx264 or NVENC with AAC); it's ready at 3 segments (`titleRefreshed` sends `title` with available) and complete at exit (VOD, then a smooth copy at priority 4);
    - progress is sent as `yt_progress`;
    - captions: the creator's, else automatic, for en, zh and zh-Hant, sent with `subtitlesChangedFor`;
    - chapters (Intro/Opening → intro, Outro/Ending/Credits → credits) and SponsorBlock (sponsor, selfpromo, interaction → `sponsor`; intro/outro) become skip segments;
    - thumbnails are fetched by the server (`/api/yt/thumb/<id>.jpg`);
    - a package cut off by a restart starts over;
    - the cache is LRU within `YOUTUBE_CACHE_GB` (5; D-168);
    - a playlist's videos are added lazily (`addLazy`, fetched when played, `onVideoInUse`).
  - **Routes:**
    - `/yt/:id/:f`, with the room's token: the playlist is rewritten so every line, and the `EXT-X-MAP` URI, carries `?t=`;
    - `/api/youtube/search` (host, or a guest with library browsing);
    - `/api/youtube/update`;
    - `POST /api/links` diverts YouTube links (a video, or a playlist into Up next).
  - **The image:** yt-dlp's standalone nightly in `/usr/local/bin`, copied to `data/bin` where it updates itself (at start, then daily); a self-test every 6 h (`YTDLP_NO_UPDATE` in tests).
  - **The page:** YouTube titles play from their package; a "Getting it from YouTube…" cover with %, a reason in plain words and Try again; Library | YouTube chips with search results (16:9 thumbnails, ▶ / +); playlists into Up next; chapter ticks; SponsorBlock green with automatic skipping (room setting `autoSkipSponsors`, on) and "↩ Back" for 6 s.
  - **The Status page's YouTube card:** the version, update, self-test, last problem, cache, and Update yt-dlp now.
- **D-160, title ids on disk:** the subtitle store, YouTube packages and smooth copies store ids with capitals or underscores as `x-<hex>` (`lib/fsname.js`), since the host's data is on a case-insensitive Windows drive and YouTube ids differ by case. Older (lowercase) ids keep their folder names. The subtitle store now accepts YouTube ids: it refused them with `bad_video`, which is why captions were missing.
- **Tests:**
  - `tests/youtube.test.js` 4/4, with a stand-in yt-dlp (`tests/fixtures/fake-ytdlp.js`) and stand-in media (`fake-yt-media.js`), real ffmpeg packaging, and the case-safety check;
  - `youtube_e2e.py` 15/15 (`E2E_FAKE_YT=1`);
  - `skip_e2e.py`: a race in its own click fixed (8/8 twice).

#### 0.x Changes in 0.57: M2, the radio catalogue builder

- **`lib/radio/m3u.js`:**
  - parses `#EXTINF` lines (attributes, quoted commas), takes `icy://` as `http://`, and tidies names (bitrate noise removed, all-caps fixed);
  - the vocabulary: genre (`g:`), decade (`d:`), language (`l:`), region (`r:`), and `x:checked`, from file names;
  - moods are genre families, resolved at browse time.
- **`lib/radio/catalog.js`** (`data/radio.db`, outside the backup):
  - tables for files (`sha`/`want_sha`, with priority `+checked+` 0, top level 1, folders 2), stations (unique by address; best rank, list count, in_checked, health, fails, checked/ok times, format, bitrate), occurrences, station tags, the FTS5 index and meta;
  - `applyFiles` and `applyChecks` are each one transaction: the save points;
  - a station in no list is removed;
  - only a complete listing removes files.
- **`lib/radio/check.js`:**
  - a station works only if real audio arrives (two consecutive MP3 frames, AAC ADTS, Ogg, FLAC, or HLS with media); `.pls` and `.m3u` redirects are followed one level;
  - an unknown address, refusal or HTTP error fails at once; otherwise 2.5 s to answer and 4 s for audio;
  - SHOUTcast's `ICY 200 OK` is read over a raw socket, with the same private-address guard (`safeOpen`).
- **`lib/radio/source.js`:**
  - GitHub: the tree listing. When it's truncated, it lists folder by folder, `+checked+` first, within 50 requests an hour (`GITHUB_TOKEN` raises it), and continues an hour later. Changed files only, from `raw.githubusercontent.com`; `---*` skipped (`RADIO_SKIP`); files over 20 MB skipped.
  - `FolderSource` for `RADIO_DIR`.
- **`lib/radio/builder.js`:**
  - one loop: list → read (50 files a batch) → checks from use → the first pass, Refresh or Re-check (1,000 a batch) → idle;
  - at most 20 checks at once (`RADIO_CHECK_CONCURRENCY`), or 4 while a room is playing, and one per station server;
  - a file that fails to read is retried, at most 3 times in a session;
  - the log is the last 300 lines;
  - `refresh({ full })`, `cancel()` (not the first pass), `boost(ids)`, and `played(id, ok)` (the playing list's siblings jump the queue).
- **Server:** on by default (`RADIO_GIT` defaults to the junguler collection; empty means off). It starts after listening and stops at shutdown, keeping only complete batches.
  - Routes, host only: `POST /api/radio/refresh[?full=1]`, `POST /api/radio/cancel`, `GET /api/radio/log`.
  - **The Radio card** (Status): working and checked counts; reading progress; first check %, refreshing, or last refreshed; Log, Refresh radio, Re-check every station, and Cancel.
- **Tests:**
  - `tests/radio.test.js` 8/8: parsing, vocabulary, sniffing, real stand-in stations (including ICY, `.pls`, silent, hanging, refused, private), the catalogue, a crash mid-batch and resuming, the limits, checks from use, and the GitHub folder-by-folder listing;
  - `radio_builder_e2e.py` 6/6 (`E2E_RADIO=1`: stand-in GitHub and stations).

#### 0.x Changes in 0.56: M1, the modes shell, complete

- **D-155, the cat cast** (`cats.js`, `cats.css`):
  - one `cat()` drawing function for Mochi, Boba and Sesame: the same proportions, 2 px lines in a darker shade of each fill, the same eyes and blush, each cat's own colours and accessory (bow, striped scarf, bell collar);
  - shared props: note, mic, headphones, popcorn, box, glow stick, "z"s;
  - nine scenes, by context:
    - Cinema: mochi-popcorn, blanket-screen;
    - Music: boba-headphones, mochi-note;
    - Karaoke: sesame-mic, glowsticks;
    - any mode: boba-box, mochi-stretch, trio-scarf;
  - CSS loops of 3–8 s (blinks staggered per cat; still with reduce motion);
  - shown on Cinema's empty screen and on Music and Karaoke's stage, never the same scene twice in a row across screens;
  - `cats_e2e.py` 6/6.
- **D-156, Audio settings** (`audio-settings.js`, Settings → Audio):
  - microphone (with a level meter, Show its name, and Test my mic: record 3 s and play it back);
  - speakers or headphones (via `setSinkId` where the browser allows; Test left and right: chimes left, right, both);
  - I'm using headphones, Noise suppression, Automatic volume; per device (`bs.audio`);
  - `AudioPrefs.constraints('call' | 'voice' | 'sing')` feeds the call and voice messages ('sing' is unprocessed with headphones);
  - the film, the call and voice messages play through the chosen output;
  - the meter listens only while Settings is open;
  - `audiosettings_e2e.py` 12/12, with Chromium's fake devices.
- **D-157, lock-screen controls:** Media Session with the film's title and poster, play/pause and ±10 s (acting like the on-screen buttons, with the same permissions), and its playback state and position. In Music and Karaoke it shows the mode's name.

#### 0.x Changes in 0.55: Part 22's first step (M1, the modes shell; in progress)

- **D-154, modes:**
  - `room.mode` (cinema, music, karaoke) and `room.modeState`, saved in the room's playback JSON.
  - `setMode` pauses the mode being left at its spot and remembers it; Cinema comes back paused there.
  - Events:
    - `mode:set`: the host, or the guest with `guestSwitchModes`;
    - `mode:request`: the guest; one pending, at most one every 15 s, expiring after 30 s;
    - `mode:answer`: the host. It gives `mode` to both, and `mode_answer` to the guest.
- **The page:**
  - the pill (`modes.js`), centred in the top bar on laptops, icons only on phones, Alt+1/2/3;
  - the host's request card (Switch / Not now);
  - fade-out / fade-in transitions;
  - the accent tints per mode (Music `#6FB8FF`, Karaoke `#F2CF5B`, via `--accent*`);
  - the particle canvas: dots, notes or stars; ≤ 30 fps; 18–40 particles; paused while a film plays or the page is hidden; still with reduce motion;
  - Music and Karaoke's stage and tab, saying what's coming.
  
  A mode switch's pause isn't announced as the host pausing (`pauseLocal`).
- **Fixed:** the colours chosen per person (D-142) are now restored after a server restart.
- **Tests:** `modes_e2e.py` 14/14; a unit test of modes (and colours) through a restart.

#### 0.x Changes in 0.47

- **D-144, intro detection finds short intros** (reported: 2 Broke Girls' credits were found, its intro not):
  - The minimum shared run is 4 s for intros and 10 s for credits; it was 15 s for both.
  - Frames agree at 24 of 32 bits (was 25), to tolerate slightly different encodes.
  - A silence guard: a run whose mean loudness is under 0.3 × the clip's median can't match, since silence fingerprints alike.
  - Each episode's findings go to the job log.
  - Every show is analysed once more (marker `segshow2:`); an episode with no new result keeps its old one.
  - Tests: a 6 s sting after cold opens of 62, 95 and 48 s is found in each episode; shared silence is never found.
- **D-145, job logs:**
  - Every job keeps timestamped lines (the last 300): stage changes and results by themselves, plus what the job reports (intro findings per episode; a smooth copy's source, encoder and any fallback; why it failed).
  - Served by `GET /api/jobs/:id/log` (host); the Status page's **Log** button opens it under the job.
- **The Prepare button** says "Not enough space" when that's why it can't start.
- **Settled with the host:** no web setup (the scripts), no broadcast mode, no keep-awake helper, no separate live voice (calls do it), no permanent address, no picture subtitles in smooth copies (text subtitles work with them as always). Everything else in the spec is built.

#### 0.x Changes in 0.46

- **D-141, title page extras** (spec 13.3):
  - Genres come from Jellyfin, except for episodes.
  - Badges: 中字, or "中字 · being made" while a job runs; "Smooth copy", or "Preparing N%".
  - The host's actions: **Make Chinese subtitles** (`POST /api/titles/:key/chinese`, the guest's automatic chain, offered only when OpenSubtitles, speech-to-text or English to translate exists) and **Prepare for smooth playback**.
  - `title:info` carries `genres`, `prepared` and `work` ({chinese, preparing, canChinese}).
  - `titlepage_e2e.py` 5/5.
- **D-142, a colour per person** (spec 13.2): eight colours (pink, lilac, mint, sky, peach, lemon, coral, lavender), validated on the server, stored in the room's profiles (defaults pink and lilac) and sent with `profile`. The CSS variables `--c-host`/`--c-guest` colour the presence orbs, chat names, floating messages and reactions; you pick in Settings. `colours_e2e.py` 5/5.
- **D-143, streaming from OBS** (spec 11.4):
  - "From OBS" in the share menu starts a share whose ffmpeg listens for RTMP at `rtmp://127.0.0.1:1935/live/<one-time key>` (`OBS_RTMP_PORT`; the compose file maps `127.0.0.1:1935` only).
  - It feeds the same HLS pipeline as a screen share. OBS stopping is a normal exit: ffmpeg listens again.
  - The menu shows Server and Stream key with Copy, and "Waiting…" until it's live. The host plays the stream muted.
  - `obs_e2e.py` 5/5 (ffmpeg standing in for OBS).

#### 0.x Changes in 0.45

- **D-139 (completed):** switching on "Prepare the next episode automatically" starts preparing the episode after the one playing, at once (`onSettingsChanged`), as well as at each episode's start. `autoprep_e2e.py` 4/4 (with `E2E_SERIES=1`: Some Show gains episode 2).
- **D-140, the screen share's backup rests:**
  - The guest's status carries `sd` while it shows the direct (WebRTC) picture.
  - After 5 s of that, the host's page pauses the backup (`POST /api/screen/:id/backup {paused}`): the server stops its ffmpeg (no restart) and the host's recorder stops. The keep-alive holds the share open, and pieces get `paused`.
  - The moment the guest isn't showing the direct picture (it failed, they left, or there's no status), the backup resumes: a fresh generation, the recorder starting over at 0, so the HLS fallback is ready.
  - The share bar says "Direct to … · the backup stream is resting".
  - `share_e2e.py` 16/16: rests, nothing sent for 3 s, back at once when the guest leaves. With `SHARE_NO_RTC=1`, 12/12 (never rests).
- **Jobs card:** a running job starts as "starting", not "queued"; times read 7 s, 3 min, or 1 h 20 min.

#### 0.x Changes in 0.44

- **D-138, Prepare for smooth playback** (spec 7.6), for library titles:
  - The host's **Prepare** button (in the title actions; it shows "Preparing N%", then "Smooth copy") queues a job at priority 3.
  - One ffmpeg run (`lib/prepare.js`) makes an HLS package in `videos/smooth/<key>/`:
    - H.264 at the source's height up to 1080p (4.5 Mbps, capped at 5.2) and 540p (1.2 Mbps); a source at 600p or less gets one level;
    - a keyframe every 2 s on every level (`-force_key_frames`), so they're aligned;
    - each audio track as a stereo AAC 160 kbps rendition with its language;
    - 4 s fMP4 segments, VOD playlists, and `master.m3u8`.
  - NVENC is used when `pickEncoder()` finds it, falling back to libx264 if NVENC fails.
  - Progress comes from `-progress`, sent to the title's rooms (`job_progress`, at most every 0.5 s). Cancelling kills ffmpeg. The package is built in `.tmp-<key>` and swapped in complete.
  - Refused without about 2.5 GB per hour of free space plus 5 GB.
  - Served at `/api/prep/<media token>/<key>/…` (the token in the path, so relative links carry it), only for a room playing that title, and never outside the package.
  - A room uses the copy instead of live conversion (`video.prepared`), unless a picture subtitle is to be burned in:
    - hls.js switches between the levels seamlessly (the live-conversion ladder is off);
    - audio is chosen among the HLS renditions by the language rules (its own saved choice, `bs.audio.selp.<id>`).
  - When a copy is ready, `media_prepared` switches a paused room at once and a playing room at its next pause.
  - The Storage card lists copies with their size and **Remove**.
- **D-139, Prepare the next episode automatically** (room setting `autoPrepareNext`, off by default): when an episode starts, the next one is prepared at priority 4.

#### 0.x Changes in 0.43

- **D-135, full ASS through JASSUB 2.5.23** (libass in WebAssembly, `public/vendor/jassub/`, its LICENSE kept):
  - Its imports are rewritten to file paths, since the security policy forbids inline import maps. `shims/` replaces its npm helpers: `abslink` (a small worker-connection layer of our own on both sides: remote `new`, method calls, proxied callbacks, transfers, release and finalizer), `lfa-ponyfill` (no installed-font queries, which need a permission prompt), `rvfc-polyfill` (a frame-paced fallback) and `throughput` (debug only).
  - The bundled font is `noto-sans-sc-subset.woff`: Noto Sans CJK SC Medium (OFL), cut to GB2312, Big5 level 1, kana, Latin and punctuation (10,381 characters, 3.4 MB). It's loaded up front as `fonts`, and `defaultFont` is its nameID-1 family name, `noto sans cjk sc medium`. Lazily loaded, it arrived after the first frame and nothing redrew while paused; under another name, libass found no fallback.
  - It's used for an ASS track with "own look" on, where OffscreenCanvas, Worker and WebAssembly exist and stretch is 1. The original file comes from `GET /api/subtitles/:id?raw=1`. Track and personal offsets map to `timeOffset`.
  - Until JASSUB is ready, or where it can't run (older iOS) or fails, the built-in renderer (D-131) draws.
  - Vendor files are cacheable for 30 days, then rechecked by ETag.
  - `jassub_e2e.py` 6/6: a drawing at its exact place, the Chinese dialogue in the bundled font, a moving sign, and the fallback without OffscreenCanvas.
- **D-136, job controls:**
  - Jobs can be cancelled while waiting (they leave the queue) or while running (`job.cancelled` and `signal`; transcription stops between pieces, intro detection between episodes), and retried when failed or cancelled.
  - A failure matching graphics-memory errors pauses the queue until it's resumed.
  - Routes: `POST /api/jobs/:id/cancel`, `/api/jobs/:id/retry` and `/api/jobs/resume` (signed-in host). The status page's lines can carry buttons, and the debug report uses their text.
- **D-137, uploads** (spec 7.7):
  - The host, signed in, drops or chooses files on the start page (videos and subtitle files). They go up one after another in 8 MB pieces (`PUT /api/uploads/:id?offset=N`).
  - The id is a hash of name, size and date, so choosing the file again (even after a reload) continues from the server's count. A mismatched offset gets `409` with the real one. Network failures retry after 1, 2, 5, 10 and then 15 s.
  - Checks: file type, `UPLOAD_MAX_GB` (default 50), and free space minus a 2 GB margin.
  - Finished files go into the library's `Baby Streams uploads` folder (the app's only writable library mount, `UPLOADS_DIR`), never overwriting (`name (2).ext`), and a Jellyfin scan updates the rooms.
  - Unfinished uploads are listed, and pieces are cleared after 7 days. The panel shows a progress bar, speed and time left; it keeps the phone awake and asks before leaving mid-upload.

#### 0.x Changes in 0.42

- **D-132, chat translation:**
  - With AI on and ready (checked at most every 30 s), `/api/translate` asks the language model first: a casual chat between two people watching a film, tone, emoji and names kept, JSON out, a 6 s limit.
  - Otherwise, or if it's slow or fails, LibreTranslate answers. The reply says which (`by: ai | basic`).
- **D-133, voice message transcripts:**
  - After a voice upload, with speech-to-text on, a priority-1 job transcribes the clip (verbose JSON, speech detection, the trust filter), downloading the model first if it's missing.
  - It detects the language and translates for the listener (English for the host, Chinese for the guest) with the same AI-first translator.
  - The result is stored on the clip and sent as `voice_transcript`; a voice chat message also carries it if it's already ready.
  - The listener sees the translation, with the original small; the speaker sees their words.
  - Transcripts arriving before their message, or before the sender's own bubble has its upload id, are kept and applied.
- **D-134, pasted links that stop working:**
  - When the stream's server refuses (401/403/404/410), on a playlist or a piece, the link is marked expired (`expiredAt`, `expiredStatus`, `expired` in its public details), and rooms playing it get `link_expired`, at most once a minute. A later success clears it.
  - The host sees a box over the player to paste a fresh address; `/api/links/:id/replace` accepts the room's host credentials for the link playing in it, or a sign-in session.
  - The replacement is probed and the same title updated, so the room reloads at its position, keeping subtitles and history. The guest sees a short notice.
  - A bare `.m3u8` can't be renewed automatically: its token belongs to the site that issued it.

#### 0.x Changes in 0.41

- **D-130, picture subtitles (PGS, DVD, DVB) for library titles:**
  - The scan records image subtitle streams (`imageSubs`: index, language, label, codec, forced), and rooms receive them as `imageSubtitles`.
  - They're listed in the subtitle menu as "drawn into your picture (yours only)". Choosing one reloads only that viewer's stream, through the warm/commit switch, with `burn=<index>`. That gives PlaybackInfo `SubtitleStreamIndex=<index>`, and the URL carries `SubtitleMethod=Encode`; the device profile lists those formats as Encode. Only indexes that really are image subtitles are accepted.
  - A text subtitle or Off removes it, and the choice resets on a new title.
  - The guest's rules pick an image subtitle automatically when their first language exists only as one.
- **D-131, styled subtitles (ASS):**
  - The parser keeps `PlayResX/Y`, the styles table (font, size, primary, outline and back colours, bold, italic, outline, shadow, alignment, with v4 SSA numbers converted, and margins) and per-line overrides (`\an`, `\a`, `\pos`, `\move` at its start, `\fs`, `\fn`, `\c`/`\1c`, `\3c`, `\bord`, `\shad`, `\b`, `\i`, layer, per-line margins).
  - The track keeps `meta.ass`.
  - The renderer (`#subAss`) draws the active lines in the picture's own rectangle (the black bars excluded), scaled from PlayRes and times the viewer's size choice:
    - lines without a position go into 9 alignment slots using their margins;
    - positioned lines are anchored by their alignment;
    - the outline is a ring of text shadows.
  - Bottom slots lift above the controls while they show, by the measured distance from the timeline's top.
  - "Use the subtitle file's own look" (`bs.subs.assOwn`, default on) switches back to the plain renderer.
  - Not rendered: karaoke, animation (`\fad`, `\move` motion, `\t`), drawings, rotation and scaling.

#### 0.x Changes in 0.40 (reported by the host)

- **D-129, back from the background:**
  - When the page becomes visible after more than 3 s hidden (or is restored from the page cache), the connection is tested at once: a `time` request must be answered within 3 s, or the client disconnects and reconnects immediately. The join then brings the room's current title and position. Before, a phone's silently dead connection waited for the heartbeat, up to 25 s, during which the guest kept buffering the old, stopped stream.
  - After that test, if the guest should be playing but isn't moving forward over 1.5 s, the title is reloaded at the room's position (`reloadAtRoom`).
  - The safety net also reloads when the player isn't moving for 10 s with nothing buffered (loading forever), and when a load or switch hasn't finished after 15 s while the room is playing. More than 2 reloads within 30 s get a fresh connection and join instead.
  - `resume_e2e.py` simulates the phone: while minimised, the connection's messages are swallowed and it's never closed, and the host moves on to the next episode. The previous version stayed on episode 1 after 20 s; this one is on episode 2, in sync, in about 4 s.

#### 0.x Changes in 0.39 (asked by the host)

- **D-127, typing in chat on a phone:**
  - Focusing the box enters `body.chat-focus` at once, with no transition, so the keyboard's slide is the only motion.
  - In that mode the header, info row, chips, tabs, quick reactions and call pictures hide. The call keeps its one-line strip, and the film is capped at 40% of the visible height.
  - The app is fixed to the visual viewport: `--app-h`, plus `translate3d(0, --vv-top)` following iOS's pan, updated in a requestAnimationFrame.
  - The chat stays at its newest message if it was there. Sending doesn't blur the box.
  - Leaving happens 150 ms after blur, or when the keyboard, once seen (visible height under 80% of the tallest seen), returns to over 92% with the box still focused (Android's Back).
  - The previous approach (D-124: detect the keyboard, then animate the details away, then correct the scroll) is gone.
- **D-128, volume during calls:**
  - Your film is ducked to 30% only while you're in a call **and your own microphone is on**: an echo is your film's sound entering your microphone, so with it muted, nothing can echo and the film is at full volume.
  - Muting sends `rtc media {mic}`; the other person's tile then shows "muted".

#### 0.x Changes in 0.38: the player layout, rebuilt (reported by the host)

- **D-125, layout:**
  - Under the film, one **info row**: the title and its subtitle line on the left (never wrapping, at least 220 px, or 150 px on phones). On the right, the presence pill and **round icon buttons**: the host's previous, next and stop (labelled on laptops, icons only on phones), and call and video call (icons only).
  - The row wraps rather than squeezing the title.
  - **The call strip** shows only while calling, connecting or in a call: a status dot, status and timer, round mute, camera and hang-up buttons, and collapse (`bs.callCollapsed`). Pictures are 150 px tall (140 px in the side panel, 96 px on phones); your own is 62% of that; tiles have name labels and a speaking outline.
  - On laptops (min-width 821px) the strip lives at the top of the side panel, so the film keeps its size and the pictures stay in view. On phones it sits under the info row. It moves when the window crosses that width.
  - On phones the side panel always takes the rest of the screen.
  - The library's search row fits any panel width.
- **D-126, removed subtitles:**
  - A removed track's lines are cleared at once, and its cached cues dropped.
  - The native `<track>` (iPhone full screen) is switched off and emptied before removal (Safari kept its last line).
  - Text tracks the browser turns on by itself (a stream's own, now or added later by hls.js) are switched off: only the subtitles chosen in Baby Streams show.

#### 0.x Changes in 0.37 (reported by the host)

- **D-119, subtitle text:**
  - SRT and VTT bodies containing ASS codes (`{\fn黑体\fs22…}`, `\N`) are cleaned like ASS.
  - Any leftover `{…\…}` is removed.
  - A phrase repeated 3 or more times in a row within a line becomes one, and the same line 3 or more times in a row is cut to two.
  - In English, a lone "i" (and "i'm", "i'll", "i've", "i'd") becomes "I".
  - This is applied when files are parsed, to every transcription piece, and again when players load a track (which fixes stored tracks).
- **D-120, word-timed transcription:**
  - Requests use `verbose_json` with word and segment timestamps, `vad_filter=true` and temperature 0.
  - Segments are dropped when Whisper's own signals mark them as made up: compression ratio over 2.4, or no-speech probability over 0.6 with average log probability under −1.
  - Subtitles are built from the words: each starts at its first word; a new one begins at a 0.7 s pause, a sentence end, 5 s or a full line; lines are 42 characters (18 for Chinese) and at most 2.
  - If the server doesn't support this, the plain VTT path is used.
- **D-121, intros and credits:**
  - They're marked on the timeline (intro amber, credits blue).
  - During the credits of an episode with a next one, the host gets **Next episode**, and with autoplay on, the countdown starts when the credits begin. Without a next episode, Skip credits seeks to 1.5 s before the end, still playing.
  - Segments are fetched for every recorded title, not only library ones.
  - The Jobs card shows each detection's result.
- **D-122, calls:**
  - Their own card sits under the presence card, with themed tiles inside it (never over the film or chat), name labels, and an accent outline while that person speaks.
  - Your own picture is mirrored by default; the flip button sets `bs.callMirror`. The other person's picture is never mirrored.
  - The film drops to 30% during a call, and a headphones hint shows while in a call.
- **D-123, a guest's first join:**
  - With nothing measured yet, the connection probe runs before the first load (at most 2.5 s), so the first start doesn't switch quality.
  - A guest that should be playing but is paused for no reason (4 s) or frozen at one spot with over 2 s buffered (8 s) restarts itself.
- **D-124, typing on a phone:**
  - While the chat box has focus and the visible area is under 85% of the window, `body.kb-open` pins the app to the visible area (`--app-h`, `--vv-top`).
  - The details fold away (a height and opacity transition) and the quick reactions hide; the chat fills the rest, newest message last.

This part describes what the code does **today**, with its real numbers. The rest of the document is the design record: where they disagree, this part is the truth, and the difference is either a recorded decision (D-numbers) or a bug. Section 20.0 is the working plan from here.

### 0.1 Processes and files

**Containers** (Docker Compose, project name `baby-streams`, fixed in `.env`):

| Service | When | What |
|---|---|---|
| `app` | always | Node 24: HTTP (`lib/app.js`), Socket.io (`lib/realtime.js`), ffmpeg for add-video and screen share. Health check `GET /api/health` every 30 s. |
| `translate` | always | LibreTranslate (`:latest`), English ↔ Chinese for chat and subtitle translation. |
| `cloudflared-quick` | `TUNNEL_MODE=cloudflare-quick` (default) | A Cloudflare quick tunnel; its log file is shared with the app to read the address. |
| `cloudflared` / `caddy` + `duckdns` | other modes | A named tunnel / direct HTTPS (not for China). |
| `ollama` | with `docker-compose.ai.yml` (`AI_TRANSLATION=on`, set by `enable-ai.sh`), on the `internal` network | Ollama on the GPU, model `qwen2.5:7b-instruct` (volume `ollama_models`; unloads after 5 idle minutes). For subtitle translation (D-104). |
| `whisper` | with the same file | speaches (faster-whisper) on the GPU, model `deepdml/faster-whisper-large-v3-turbo-ct2` (volume `whisper_models`), at `/v1/audio/transcriptions`. Subtitles from speech (D-106). |
| `jellyfin` | with `docker-compose.library.yml` | Jellyfin 12.x; volumes `jellyfin_config` and `jellyfin_cache`; the library folder read-only at `/media/downloads`. NVENC through the GPU overrides. |

The app also mounts `jellyfin_config` at `/jellyfin-config` (D-75). Every service keeps at most 3 × 10 MB of logs.

**Scripts:**

| Script | What it does |
|---|---|
| `setup.sh` | Host password (warns under 10 characters) and connection method (1 = quick tunnel, the default). |
| `enable-library.sh` | Chooses the library folder. |
| `start.sh` | `up -d --build` (unchanged services, including the tunnel, keep running). Waits for health, prints the links from `data/our-room.txt`, and warns if Jellyfin refuses the login. |
| `stop.sh` | Stops everything; the quick tunnel's address changes on the next start. |
| `update.sh <zip>` | Copies a new version over the folder, except `data/`, `.env` and `videos/`, then runs `start.sh`. |
| `reset-library.sh` | Loads `.env` and the compose file list like `start.sh`, removes Jellyfin's two volumes and `data/jellyfin*.json`, then starts again. |
| `enable-ai.sh` | Sets `AI_TRANSLATION=on` and starts. It then waits up to 10 min for each of `ollama` and `whisper` to answer (printing its status and last 40 log lines if one doesn't), and downloads the translation model (about 4.7 GB) and the speech model (about 1.6 GB) once. On WSL2, `docker-compose.ai.wsl2.yml` gives both containers WSL2's driver library bridge, as Jellyfin has. |
| `destroy.sh` | Removes what Docker created. |
| `add-video.sh` | Prepares a file in advance into `videos/prepared/`. |

**`data/`:**

| File | Contents |
|---|---|
| `baby-streams.db` | SQLite; tables `rooms`, `sessions`, `titles`, `history`, `watchlist`, `device_reports`, `meta`. EXCLUSIVE locking with WAL, falling back to the rollback journal. |
| `backups/` | Nightly `VACUUM INTO` (first copy 60 s after start), the newest 14 kept. |
| `links.json` | Pasted links. |
| `subtitles/<titleKey>/` | Subtitle tracks (JSON cues plus metadata). |
| `voice/`, `photos/` | Emptied at every start. |
| `live/` | Screen-share segments. |
| `media-signing.key` | Key for signed media URLs. |
| `jellyfin.json` | Jellyfin admin login and API key; also copied to `/jellyfin-config/baby-streams-login.json`. |
| `jellyfin-state.json` | `ok`, `starting`, `unreachable` or `login_failed`. |
| `our-room.txt` | The permanent room's host and guest links, rewritten when the address changes. |

**Environment (defaults):**

| Variable | Default and notes |
|---|---|
| `HOST_PASSWORD` | Required. |
| `TUNNEL_MODE` | `cloudflare-quick` |
| `DOMAIN` | Empty. |
| `LIBRARY_DIR` | Empty. |
| `MAX_GUEST_BITRATE_KBPS` | `10000` |
| `ROOM_IDLE_TTL_HOURS` | `48` |
| `TRANSLATE_URL` | `http://translate:5000` |
| `JELLYFIN_URL` | Set by the library compose file. |
| `SCREEN_ENCODER` | Optional: `libx264` or `h264_nvenc`. |
| `APP_GPU` | Opt-in GPU for the app container (D-59). |
| `OPENSUBTITLES_API_KEY` | Optional. `OPENSUBTITLES_USERNAME` and `OPENSUBTITLES_PASSWORD` are also optional (a bigger daily quota). |
| `AI_TRANSLATION` | `on` to use Ollama. `OLLAMA_MODEL` defaults to `qwen2.5:7b-instruct`. |

### 0.2 Addresses and links

- **The public origin** is the newest `https://*.trycloudflare.com` in the last 256 KB of the cloudflared log (re-read at most every 3 s; the log is trimmed to its last 64 KB once it passes 5 MB), else `https://$DOMAIN`, else the request's own origin.
- **Watch links** are `<origin>/player.html?room=<6 chars>&role=host|guest&token=<token>` (D-43).

### 0.3 Who may do what

- **Host sign-in.** `POST /api/auth/login` with the password returns a 192-bit session token. The browser keeps it in `localStorage['bs.hostSession']` and sends it as `X-Host-Session`. Only its SHA-256 is stored. Sessions last 90 days, and the newest 20 are kept.
- **Lockout.** 5 wrong passwords from one address within 15 min lock that address out for 15 min; this covers the password-in-request form too.
- **Room tokens.** Each room has a host token and a guest token. For link, title-subtitle, scan and screen routes, a room's host token proves the host (`X-Room-Id`, `X-Role: host`, `X-Token`).
- **Guest link reset.** It issues a new guest token. The last 5 replaced tokens are remembered (hashed), so the old link answers `link_replaced`, and its holder is disconnected with "This link was replaced".
- **Media URLs** carry a signed token (`?t=`) naming the room and role. They're valid only while that room exists. Live screen-share files are checked against the share's room.
- **Rate limits per address per minute:**

  | Limit | Routes |
  |---|---|
  | 1,200 | video, relay and live files |
  | 120 | catalog, home |
  | 90 | translate |
  | 60 | status |
  | 30 | login, blob, subtitles |
  | 20 | rooms and links, check, voice, photos, screen start |
  | 10 | reports, subtitle translation jobs |

- **Socket limits per 10 s:** chat 12, reports 30, controls 40, status 20, reactions 15, typing 20.

### 0.4 Rooms and the shared timeline

- **Our room** (`kind: permanent`) is created on the first start, starts with nothing playing, and is never swept. Extra rooms are temporary, deleted once empty for 48 h.
- **The timeline** is `{ position, playing, stalled, updatedAt, startAt, seq, by, hold }`. While playing and not stalled or held, the position advances at 1.0 from `updatedAt`.
- **Every control** (play, pause, seek, sync) increments `seq`. A report is accepted only with the current `seq` and **re-anchors** the timeline; precise reports are a design choice, D-63.
- **The server's backstop** broadcasts the state every 10 s.
- **Synchronized start:** the host sends `startAt = now + lead`, with `lead = clamp(combined RTT / 2 + 250 ms, 250, 900)`. Both wait on the frame and start together.
- **Room settings** (booleans): `guestControl` false, `autoplayNext` true, `guestBrowsesLibrary` false, `waitForEachOther` false, `autoSubtitles` true, `autoSkipIntro` false.
- **Wait for each other** (checked every 500 ms):
  - A hold starts after the guest has reported `buffering` for 3 s while the room plays.
  - It ends when the guest has 5 s buffered, or is `paused` with at least 2 s buffered, or after 30 s, or when the guest leaves.
  - There's at most one hold per 60 s.
  - The release is a synchronized start. Host reports are ignored during a hold.
- **History:** recorded on pause, seek and title changes, and at most every 10 s while playing. A title is finished at 92%. Resume goes back 3 s; a title under 30 s in, or finished, starts from the beginning.
- **Next episode:** when an episode ends, a 10 s countdown runs on both screens (cancelled by any host action); then the next episode starts with a synchronized start.

### 0.5 Clock and reports

- **Clock sync.** Six pings at start (every 150 ms), then one every 15 s. A window of 12 samples; the offset comes from the smallest-RTT sample. A sample with RTT over 3× the best is rejected, but never more than 3 in a row.
- **The host reports** `{ position, playing, stalled, seq, sentAt, duration }` every 2 s. It also reports at the moment its own jump lands, and again 600 ms later (D-54/D-61).
- **A host jump while playing** is announced as a brief stall. The guest waits on the frame until the landing report releases it; if the jump landed before the server confirmed it, the release goes with the confirmation.

### 0.6 The guest's sync engine (`public/js/sync-core.js`)

The guest ticks every 250 ms. `drift` = its position minus the shared expected position (positive = ahead).

**Precise mode** (desktop browsers):

| Setting | Value |
|---|---|
| Dead band | 0.08 s (exit band 0.04 s) |
| Correction | Proportional speed `1 − 0.4 × drift`, capped at ±10%, pitch preserved |
| Speed changes | Applied when they differ from the current speed by more than 0.004 |
| No speeding up | When less than 2.5 s is buffered |
| Seek threshold | max(1.25 s, 1.5 × the measured seek cost), at most 4 s; jumps of 8 s or more act at once |
| Seek lead | The learned seek cost (start 0.6 s; 0.15 s for downloaded video) |
| Cooldown | 2.5 s after a jump lands |
| Refine | A cheap jump that lands 0.1 s or more off gets one correcting jump within 1.5 s (D-53) |
| Paused | Positions must match within 0.1 s |

**Smooth (gentle) mode** (D-97, D-98):

| Setting | Value |
|---|---|
| Filter | The median of the last 5 readings (1.25 s) |
| Left alone | Gaps up to 0.25 s |
| Correction | One fixed speed, 0.95 or 1.05 (0.97 or 1.03 where pitch can't be preserved), held for at least 3 s, until the gap is 0.06 s or overshoots |
| Jump | For confirmed gaps of 1.5 s or more (or 8 s or more at once) |
| Refine jumps | None |
| Ineffective speed | If a correction hasn't shrunk the gap after 8 s, or the browser rejects the speed outright, one small jump instead; after two of those, jumps only (gaps over 0.4 s) |
| Speed changes that freeze the picture (D-114) | Two freezes within 600 ms of our own speed change, in smooth mode, switch the device to **no speed changes** (remembered: `bs.syncNoSpeed`). From then on, gaps up to 0.4 s are left alone, and a larger gap gets one jump, at most every 6 s. This breaks the loop where each freeze put the guest further behind and caused another correction. |
| Jump lead | The downloaded-video seek cost when the target is already buffered, else the network cost |
| Jumps that land short (D-117) | 2.5 s after a jump, the filtered gap is checked. If it's still over 0.3 s (Safari can land at the keyframe before the target), the jump tolerance widens to that gap + 0.25 s (at most 2 s), and jumps stop until a gap exceeds it. |

**Which mode,** in order:
1. The guest's choice (Settings → Sync style: Automatic / Smooth / Precise; `bs.syncMode`).
2. Learned on the device: two freezes within 600 ms of our own speed change set `bs.syncLearnedGentle`; in smooth mode, they also turn speed changes off (`bs.syncNoSpeed`, D-114).
3. `Compat.gentleSyncReason`: every iOS browser, Safari on the Mac, iPads posing as Macs, Android, HarmonyOS, the named Chinese browsers, and touch screens.
4. Otherwise precise.

**After a reload at the same spot** (a replaced link or a quality change): a guest that started ahead by 0.1–3 s holds still for exactly that long (D-73).

**Guest stats** (Settings → Show playback stats, or `i`) show: gap, speed changes, stalls, skips, sync jumps and freezes per minute. Freezes have causes: segment edges / sync / low buffer / quality or reload / other. A freeze is at least 250 ms with no more than 2 frames presented, and the first 2.5 s after a (re)load don't count. The stats also show the sync mode and its reason, quality asked versus playing, throughput, buffer, dropped frames, seek costs, and the clock offset, RTT and spread.

### 0.7 Playback engines

- **Engine choice** (`Compat.preferredHlsEngine`): iOS 17.1+ with Managed Media Source → hls.js (with `disableRemotePlayback`); older iOS → Apple's player; elsewhere hls.js when MSE exists, else native HLS. Prepared files play as plain MP4.
- **hls.js settings:**
  - Gap handling: hls.js defaults (D-88).
  - Buffers: ahead 60 s (max 180), behind 60 s; on phones and Managed Media Source 30 / 60 / 15 s (D-99).
  - `startFragPrefetch`; throughput measured from segment transfer time, excluding time to first byte.
- **Screen share live settings:** 2 s behind live, at most 5 s behind, catching up at up to 1.1×, a 6 s buffer.
- **Quality or version switches** hold the last picture on a canvas until the new stream plays (D-62).
- **Seamless switches for library titles** (D-109): a quality or audio change first warms the new stream (`warm=1`: a second Jellyfin session in its own slot, `<viewer>#next`, the playing one untouched). It fetches the new playlist, the init segment and the 2 segments at about 4 s ahead (at most ~8 s of warming), then loads with `commit=1`, which promotes the warmed session (stopping the old one) and serves the same playlist within 90 s. Its segments then come from the browser's cache. Only the latest request counts.
- **Stale events:** late `loadedmetadata` events from a video that's no longer current are ignored (D-82).
- **Errors:**
  - Media errors in the first 2 s after a source change are ignored.
  - A decode error on HLS gets up to 2 recoveries in place.
  - Screen shares retry every 2 s, up to 20 times; a 12 s watchdog catches silent stalls.
  - Fatal messages explain what to do.

### 0.8 The library (Jellyfin)

- **Setup and login.** The app completes Jellyfin's first-run setup itself, creating an admin user, the library and an API key. The login is stored in two places (data/ and Jellyfin's own volume). A refused login is reported as `login_failed`, with `./reset-library.sh` as the fix.
- **Refresh.** Items are refreshed every 60 s, or every 20 s while recently added titles still lack posters. Jellyfin rescans the folder every 15 min. **Scan now** (start page or the room's Library tab) waits for Jellyfin's scan task to finish, then every open room updates.
- **What's hidden:** unfinished downloads (`.part`, `.crdownload`, files changed in the last 2 min).
- **Shows** are recognised from `S01E02`, `1x02`, ` - EP02`, `第02集`, anime `[Group] Name - 03 (…)` (up to 3 digits, so years don't count), and season folders with two or more files (named by the folder, numbers from the file names, natural order). An episode is titled "Show — S1E02" or "Show — Episode N", and Jellyfin's online match (name, poster, year, overview) is never shown for it.
- **Per-item facts:** audio tracks (language normalised, label, channels, default), source size (the larger of the height and width × 9/16), year, runtime, poster.
- **Streams.** One Jellyfin session per viewer (room plus role), through the signed relay:
  - Always converted on the GPU (`AllowVideoStreamCopy: false`, D-99); audio copied when possible.
  - fMP4 segments for hls.js, MPEG-TS for Apple's player, every segment starting on a keyframe (D-96).
  - `MaxStreamingBitrate` from the quality level (never above 20 Mbps for the host, 10 Mbps for the guest).
  - `MaxHeight`/`MaxWidth` when the level is below the source; `AudioStreamIndex` from the person's audio choice.
  - Throttling off (D-79).
- **Posters** are fetched through signed URLs.

### 0.9 Quality (`public/js/quality-core.js`)

- **Levels:** 360p 800 kbps · 480p 1,400 · 720p 3,000 · 1080p 9,000 (plus 128 kbps of audio). A level is offered only within the ceiling and up to the source's size (D-93).
- **Starting level:** remembered throughput → the highest level with 1.5× headroom; nothing known → 720p. One level lower 20:00–23:00 Beijing time, only on devices set to China time.
- **The join probe:** a 1.5 MB download 1.5 s after joining. It steps down whenever the link can't carry the level, and up only within its first 15 s.
- **Automatic changes:**
  - Down after 10 s with buffer under 15 s and throughput under 1.3× the level.
  - Up after 60 s with buffer over 45 s and throughput over 2× the next level.
  - Never two changes within 30 s.
  - A level chosen by hand stops automatic changes.
- **What's shown:** the badge shows the resolution actually playing (checked every second). The menu reads "Auto (…)" followed by the levels.
- **Host on the server's own machine** gets full quality, with no adaptive changes.

### 0.10 Audio and subtitles

- **Audio, per person** (D-100): library titles carry their audio tracks and the choice goes into the person's own stream; HLS links switch in hls.js. Defaults (`public/js/lang-prefs.js`):
  - Host: English, else the default track.
  - Guest: Mandarin/Chinese, else English, else Cantonese, else the default.
  - A choice by hand is remembered per title (`bs.audio.sel.<titleKey>`).
- **Subtitles, per person:**
  - Host: none, unless there are several audio tracks and none is English; then English subtitles if any exist.
  - Guest: none if the audio is Chinese; otherwise Chinese (Simplified first), else English.
  - The default is re-evaluated as tracks arrive, until the person picks by hand (`bs.subs.chosen.<titleKey>`). An optional second line is available.
- **Sources:**
  - Text subtitles inside library files (imported the first time a title plays).
  - A stream's own subtitle tracks.
  - Files (SRT, VTT, ASS/SSA, SUB; any text encoding, including GBK and Big5; up to 5 MB) and links, in the room (any member, for what's playing) or for any title by the host (`POST /api/titles/:key/subtitles/url|file`).
  - Subtitle links and files given when adding a stream (each reported; D-101).
  - **OpenSubtitles.com** (D-103), with the host's API key:
    - Searched by the file's hash (size + 64 KiB head + 64 KiB tail; library files, read from the read-only mount) and by name, year, season and episode, in `en`/`zh-cn`/`zh-tw`. Parameters are sorted and lower-case, and results are cached for 30 min.
    - Ranked: hash matches first, then human-made, then by download count.
    - "Find subtitles online" in the subtitle sheet lets the host (any title) or a room member (what's playing) search and add.
    - Downloads use the account's login when set.
  - **Translation:** an English track translated into Chinese. With AI translation on and the model loaded, by Ollama (batches of 30 lines with the previous 3 as context, JSON output, exactly one line per input, else that batch falls back), labelled 中文（AI 翻译）. Otherwise by LibreTranslate, 40 lines per request, labelled 中文（机器翻译）. Stored as `language: zh, script: Hans`, and offered when a title has English subtitles but no Chinese ones (D-102, D-104).
  - **Subtitles from speech** (D-106, with AI on):
    - The app's ffmpeg extracts one audio track (the host's preference when there are several) as mono 16 kHz Opus at 24 kbps.
    - It's sent to the transcription server for WebVTT, with the track's language when known.
    - The result is stored as "… (AI transcription)", `origin: transcribed`.
    - It runs as a job in the GPU queue (`lib/jobs.js`): one job at a time, the same title never twice, the last 20 kept.
    - The job first waits up to 10 min for the speech service (checked every 10 s), showing whether its container isn't running or is still starting. If the speech model is missing, it's downloaded first (D-115).
    - **In pieces, from where you're watching** (D-118):
      - The length comes from ffprobe when it isn't known.
      - Pieces start at the room's position (rounded down to 30 s): a first piece of 2 min, then 5 min each to the end, then the part before.
      - After each piece, the English track grows (`replaceCues`, which bumps `rev`; players re-fetch a track whose `rev` changed), and for the guest the Chinese track grows too (each piece translated with the previous 3 lines as context).
      - Then the next episode is queued at priority 5 (what's playing is 0; a waiting job asked for at a higher priority moves up).
    - "Create subtitles from the speech (AI)" is offered when a title has no subtitles at all; the guest's request also translates the result into Chinese.
  - **Traditional → Simplified** (D-108): OpenCC dictionaries (`opencc-js`, Hong Kong/Taiwan → Mainland) make a copy labelled 简体中文（自动转换） (`origin: converted`). Offered when a title has Traditional but no Simplified Chinese.
  - **Automatic Chinese for the guest** (D-103, room setting `autoSubtitles`, on by default):
    - When the guest's rules want Chinese and none exists, the guest's page asks once per title per visit, 4 s after the tracks load (also when there's only Traditional Chinese).
    - The server first waits for the file's own subtitles to import, then tries, in order:
      1. Traditional only → convert to Simplified;
      2. OpenSubtitles Chinese (a hash match, or human-made with at least 50 downloads);
      3. OpenSubtitles English (same rule), then translation;
      4. the title's own English, then translation;
      5. no subtitles at all → transcription, then translation.
    - One job per title. The guest is told each step: 正在查找中文字幕… / 正在把英文字幕翻译成中文… / 已打开中文字幕.
- **Timing:** a shared offset and stretch per track (its owner or the host), a personal fine-tune, sync-to-this-line, and two-point fitting.
- **Display** (Netflix style, D-101): white, weight 600, a soft shadow, no box, sized at 5% of the picture's height (14–46 px), low on screen. Size, colour, edge, background and position are adjustable (`bs.subs.style.v2`). When the browser takes over the video, a native text track with the same timing is attached.

### 0.11 Pasted links

- **Adding:** HLS or MP4 links are validated on adding (DRM, private addresses and non-media are refused, with explanations), with optional Referer and User-Agent and optional subtitle links or files.
- **Playback:** through the signed relay, which serves only URLs the server itself wrote, each with an HMAC. Live streams sync on the stream's own clock (exactly, with program date-time).
- **Replacing an expired address** keeps the title, subtitles and position, and everyone reloads at the same spot.
- **Removing** clears history, watchlist entries and cached details (D-77).

### 0.12 Screen sharing

- **Capture.** `getDisplayMedia` asks for the entire screen, never this tab, at 1920×1080, with system audio. MediaRecorder sends WebM in 500 ms chunks, with a keyframe every 1 s where supported, at 12 / 5 / 6 Mbps for Movie / Light / Sharp text. Chunks are posted in order to `/api/screen/:id/chunk?gen&seq`.
- **Encoding.** One ffmpeg per share converts to H.264 + AAC live HLS:
  - Frames keep their own timing (variable frame rate).
  - Encoder: NVENC (`p5`, `hq`, VBR) when the app container can use the GPU, otherwise libx264 `faster` with 2 B-frames and a look-ahead of 10.
  - Movie: 1080p at 6 Mbps; Light: 720p at 2.5; Sharp text: 1080p at 2.5.
  - 1 s segments starting on keyframes, a 10-segment playlist, files kept 60 more segments.
  - A master playlist with the probed codecs.
- **Robustness:**
  - Input settings fall back through 4 variants (D-90).
  - Each recording has a generation number, so a gap or a stale generation gets "restart".
  - ffmpeg restarts up to 5 times.
  - A startup self-test is shown on the status page (D-87).
- **Ending.** The host's page checks in every 4 s. A share ends on Stop, the browser's Stop, 15 s without a check-in, or an encoder failure, with the reason shown. The room then returns to the previous title, paused where it was.
- **The guest** drops the old picture at once and shows "Connecting…" until frames arrive.

### 0.13 Chat

- **Messages** are relayed, never stored, at most 500 characters, and translated on display when the sender's language differs.
- **Grouping:** one person's messages within 2 min form a group: name and moment at the top (another moment only 60 s or more away), clock time at the bottom. A divider marks gaps over 15 min.
- **Moments, replies and Seen:** a moment can be tapped to jump there if the person controls playback. Replies quote the message. "Seen" is sent when the other's chat is on screen.
- **Voice messages:** up to 60 s and 3 MB (WebM, MP4 or Ogg by content); the movie dips to 30% while one plays.
- **Photos:** resized in the browser to 1600 px, JPEG of about 500 KB at most (2 MB cap on the server).
- **Voice and photo lifecycle:** deleted 2 min after the room empties, after 24 h, and at every start.
- **Also:** reactions and a typing indicator.

### 0.14 Pages

- **Watch page:**
  - The player, with chat / Up next / Library tabs (beside on laptops, below on phones; a drawer in landscape full screen).
  - Controls hide after inactivity; only keyboard focus keeps them up (D-67).
  - Host title actions: previous / next episode and Stop playing (D-82).
  - Library tab: search, Scan, Add a link; sections Recently added / Shows / Films / Links / Prepared videos; title pages with Watch together now / Resume / From the beginning / watchlist / Hide from guest; a guest's Request.
  - Settings (a panel on laptops, a sheet on phones): You · Video quality · Sync style (guest) · Room (host switches, Stop playing) · Invite (QR, replace link) · Help · the guest's device check.
  - Invite sheet: a QR code (`public/js/qr.js`, masks 3–7, checked with WeChat's decoder), Copy for WeChat, Copy link, Save QR image (with a Chinese and English caption), Share.
  - Sound starts on. A browser-forced muted start ends on the first interaction (D-83). Home-screen install is offered only on permanent addresses (D-76).
- **Skip intro / credits / recap** (D-110):
  - Segments come from Jellyfin's media segments (`/MediaSegments/{id}`, 10.10+, filled by plugins), else from chapter names (Opening / OP / Intro / 片头, Ending / ED / Credits / 片尾, Recap / Previously / 前情提要; under 10 min each), cached 30 min, else from **Baby Streams' own detection** (D-112).
  - **Detection**, because Jellyfin sees the Downloads library as films, so plugins like Intro Skipper don't analyse it:
    - The first time an episode of a show (2 or more episodes) plays, the whole show (up to 24 episodes) is analysed once, as a job in the queue.
    - It reads each episode's first 10 min (at most half its length) and last 4 min of audio, mono 8 kHz, through ffmpeg.
    - It fingerprints every 0.1 s: 32 bits from 16 log-spaced bands, 150–3,500 Hz.
    - It compares neighbouring episodes at every offset within ±5 min. A segment is the longest stretch of frames agreeing on at least 25 of 32 bits (gaps under 0.8 s tolerated, over 60% agreeing), between 15 s and 150 s long.
    - Intros come from the head; credits from the tail, running to the end. Results are stored per episode (`segments:<titleKey>`).
  - The button shows to whoever controls playback, until 1 s before the segment's end, and seeks both. With `autoSkipIntro`, the host's page skips each intro once per title.
- **Picture-in-picture:** a controls button where the browser supports it (Apple's presentation mode on older iOS).
- **Screen share, direct** (D-113):
  - Alongside the HLS share, the host's page sends the screen over its own WebRTC connection (not the call's): `sc-offer` / `sc-answer` / `sc-ice` / `sc-stop`, receive-only on the guest.
  - Content hint and degradation preference follow the preset (detail and resolution for Sharp text; motion and frame rate otherwise); at most 8 Mbps (2.5 for Light).
  - When the track arrives, the guest's player shows it (`engine: webrtc`, well under a second behind) instead of the HLS stream. When it fails or there's no WebRTC, the HLS stream stays.
- **Talk while watching** (D-111):
  - A WebRTC call, voice with an optional camera, between the two people in a room. Call or video call from the bar above chat; incoming calls show Answer / With video / Decline over the player; in a call there are mute, camera and hang-up buttons and a timer.
  - Signalling (`rtc`: ring / accept / decline / offer / answer / ice / hangup) is relayed by the server to the other person only, at most 120 messages per 10 s.
  - ICE servers come from `GET /api/rtc/ice` (room members): Cloudflare and Google STUN always; TURN from `TURN_URLS`/`TURN_USERNAME`/`TURN_CREDENTIAL`, or Cloudflare TURN credentials (24 h) made per request from `CLOUDFLARE_TURN_KEY_ID`/`CLOUDFLARE_TURN_API_TOKEN`.
  - Audio uses echo cancellation, noise suppression and auto gain. The film's volume drops to 60% while connected, and a one-time tip suggests headphones.
  - The other person's camera shows in the player's corner, with a mirrored self-view.
  - A call ends on hang-up, no answer within 45 s, the other person leaving, or a failed connection (with a hint about TURN).
  - `Permissions-Policy` allows the camera, microphone, display capture and picture-in-picture for this origin.
- **Plan a time** (D-107): the host sets a date and time (Settings → Room; within 60 days). Both see a banner on the waiting screen in their own time, with the other's local time (each page reports its time zone) and a countdown. It clears 2 h after the time.
- **Artwork:** titles without a poster get a tile with their initials on a gradient derived from the title (`public/js/art.js`).
- **Start page:** sign-in; Our room (link, QR, WeChat text, replace); Continue watching; **Watched together** (the last 60 titles by month: finished, or the percentage watched); watchlist; the library with episode picker; Add a link (with subtitles); separate rooms; signed-in devices; Status.
- **Status page**, refreshed every 5 s, with these cards: Addresses, Guest, Library (including GPU use and active conversions), Translation and subtitles (LibreTranslate, OpenSubtitles set up or not, AI translation ready / model missing / off, subtitles from speech), Jobs (running, waiting, the last 5 with their time), Screen sharing, Storage, Rooms and sign-in, Recent problems (last 50, secrets masked), Versions. Copy debug report.

### 0.15 Service worker, security, rendering

- **Service worker:** pages, code and styles are fetched network-first, with the cache used only offline. The server stamps the cache version from the app's files (D-84).
- **Security headers:** CSP `default-src 'self'` (no third-party scripts, styles or frames; `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy` with the microphone allowed for this origin only. JSON bodies are capped at 32 KB.
- **Rendering budget** (`render_e2e.py`): with a film playing and the controls up, at most 40 page changes a second (measured 16), no running animations, and no backdrop blur inside the player (D-95). The timeline updates 4 times a second, or every frame only while dragged.

### 0.16 Tests

- **`npm test`:** 134 unit, contract and server tests (including intro and credits detection on synthetic episodes, made with ffmpeg, with the intro at different offsets) (including seamless-switch warm/commit against the fake Jellyfin, and ICE servers) (the audio extraction with real ffmpeg, the transcription API and the GPU queue against fakes, OpenCC conversion with a stand-in) (including the OpenSubtitles hash and API against a fake, and the AI translator against a fake Ollama). They include booting the real `server.js`, Jellyfin and OpenCV QR checks, the language rules, and browser user-agent detection.
- **Browser suites** (`tests/e2e/browser/*.py`, run through `run.sh`, with simulated latency and jitter where given): sync, smooth, features, start page, Our room, room links, Phase 1, subtitles, subtitle defaults, audio tracks, links, live, library, quality, pending, chat, hold, status, share, polish, render, sync mode, OpenSubtitles (`E2E_FAKE_OS=1`, optionally `E2E_FAKE_LLM=1`), transcription (`E2E_FAKE_WHISPER=1`), together (plan, artwork, history), skip (`E2E_HLS_STUB=1`), call (a real WebRTC call with fake devices), share (the direct path, and the fallback with `SHARE_NO_RTC=1`) and theater.
- **What only the host's machine can verify:** real hls.js and H.264 playback, Jellyfin itself, NVENC, and the WeChat browser in China.


## 1. Situation and goals

### 1.1 Who this is for

Baby Streams is a private watch-together app for exactly two people:

- **The host** — the project owner, in the United States, writing in English. Runs the server on their own Windows laptop and chooses what to watch.
- **The guest** — one person in mainland China, watching on a phone, reading and writing in Chinese. Their phone is a **Huawei** (confirmed 2026-10-23; model and HarmonyOS version not yet known — the first `/check` report will tell us), and they most likely open links inside WeChat (15.5).

There is no public sign-up, no third viewer, and no plan to become a public service. Every decision is made for these two people. Features that would only matter for a crowd (moderation, accounts for strangers, scaling) are out of scope.

### 1.2 The host's hardware and environment

| Item | Value |
|---|---|
| Machine | Windows laptop, 16 logical CPU cores |
| GPU | NVIDIA GeForce RTX 4060 Laptop GPU, 8 GB VRAM, driver 610.78 (Compute SM 8.9, NVENC + NVDEC) |
| Runtime | Docker Desktop with the WSL2 backend; an Ubuntu WSL2 distribution |
| Project path | `C:\Users\heyuc\Desktop\BBStream\baby-streams` (seen from WSL as `/mnt/c/Users/heyuc/Desktop/BBStream/baby-streams`) |
| Shells | Scripts MUST be run from a real WSL2 shell. Git Bash is not WSL2 and cannot use the GPU bridge (see 2.6). |
| Viewing | The host watches on this same laptop (through `localhost`), and it stays plugged in and awake during sessions |
| Media | Downloaded files live in the Windows **Downloads** folder (`C:\Users\heyuc\Downloads`) |

### 1.3 Hard constraints

1. **100% free.** Nothing may require paying money: no domain purchase, no paid VPS, no paid plan, no paid API. Free tiers are allowed only if the app itself guarantees staying inside them (for example with a usage cap), and only if no payment method is needed — or, where one is needed for identity checks only, the feature is optional and clearly labeled.
2. **Reachable from mainland China without a VPN.** The guest opens an ordinary link in an ordinary phone browser. The host's home IP address is already blocked from China (it was exposed through DuckDNS and stopped being reachable), so **no design may depend on the guest connecting directly to the host's home IP** — that rules out DuckDNS, port forwarding, IPv6 direct access, and plain peer-to-peer WebRTC.
3. **Works on every phone the guest might use:** iPhone (Safari), Android (Chrome and others), and Chinese Android phones and browsers — Xiaomi/Redmi (HyperOS/MIUI browser), Huawei/Honor (Huawei Browser, HarmonyOS), OPPO/vivo/OnePlus, and in-app browsers (WeChat, QQ) and UC/QQ Browser.
4. **Not a proxy or VPN.** The server serves its own app and its own media. It must never become a general-purpose way to browse the internet. This is both a policy line and a practical one: traffic that looks like circumvention gets hunted and blocked.
5. **Production quality.** It should feel like a finished product: fast, clear, recoverable from every common failure, and pleasant on a phone.

### 1.4 The problem with today's workflow

Watching something together today takes these steps:

1. Download the movie (often slow).
2. Run `./add-video.sh`, which re-encodes the whole file before anything can play, and re-encodes it again for each burned-in subtitle option. A 1 h 42 min movie took about 23 minutes for the first encode alone (that run had silently fallen back to CPU encoding; with the GPU now working it is faster, but it is still a full pass per variant).
3. Start the stack.
4. Create a room on the start page.
5. Send a new link to the guest — and with a quick tunnel, the address changes every time the tunnel restarts, so old links die.

Every one of those steps is friction, and two of them (downloading and encoding) are long waits.

### 1.5 Goals for 3.0

| # | Goal | Measure |
|---|---|---|
| G1 | Watching starts within seconds of choosing something | Time from tapping a title to first frame on the guest's phone: **≤ 10 s** typical, **≤ 20 s** worst case over the China link |
| G2 | No preparation step | Any file in a library folder is watchable as soon as it is fully on disk; no script needs to be run |
| G3 | No link-sending | The guest uses one bookmarked link forever |
| G4 | Survives network trouble | If one address stops working, the guest is moved to another automatically, with no new link |
| G5 | Tight, invisible sync | During steady playback the two screens are **≤ 0.15 s** apart; after any action they settle to that within **≤ 5 s** (≤ 10 s on a very bad link) |
| G6 | Subtitles for anything | Every title can have Chinese subtitles: existing files, manual uploads, or generated ones |
| G7 | Watch anything | Library files, pasted HLS/MP4 links, and the host's screen |
| G8 | Talk while watching | Text chat with translation, voice messages, reactions; optionally live voice |
| G9 | Works on the guest's phone, whatever it is | Verified by the built-in diagnostics page on the actual device |
| G10 | Stays free | Zero spend, enforced by code where any free tier has limits |

### 1.6 Non-goals

- More than two viewers per room.
- Public accounts, discovery, or sharing with strangers.
- Native mobile apps. The guest uses the website (installed to the home screen as a web app).
- Playing DRM-protected streaming services (Netflix, Disney+, etc.) inside the app. Screen sharing those shows black by design of those services.
- Downloading copyrighted content. The app plays what the host already has the right to play.
- Being a VPN, proxy, or circumvention tool of any kind.

---

## 2. What exists today (version 2.0)

This section records the delivered system so future changes can be measured against it.

### 2.1 Architecture

```text
Guest phone (China) ──HTTPS──► Cloudflare (quick tunnel or named tunnel) ──► cloudflared ──► app:3000
Host laptop browser ──http://localhost:3000 (bypass) or the public address──────────────────► app:3000

Docker Compose services (on the host laptop, inside WSL2/Docker Desktop):
  app        Node 20 (Express, Socket.io): pages, video files, rooms, sync, chat
  translate  LibreTranslate (en, zh only), internal network only, used for chat translation
  one of:    caddy (+ duckdns)   — "direct" mode (unusable from China; see 1.3)
             cloudflared         — named tunnel (needs a domain on Cloudflare)
             cloudflared-quick   — quick tunnel, random trycloudflare.com address, no account
```

### 2.2 Files

| Path | Role |
|---|---|
| `server.js` | Configuration, HTTP routes, Socket.io wiring |
| `lib/rooms.js` | Room and playback state machine; persisted to `data/rooms.json` |
| `lib/realtime.js` | Socket events: join, clock sync, controls, reports, presence, chat, reactions |
| `lib/library.js` | Scans `videos/` for playable files; rescans every 15 s and on demand |
| `public/js/sync-core.js` | Shared sync math (clock estimate, expected position, follow controller); runs in browser and Node |
| `public/js/player.js` | Watch page |
| `public/js/home.js` | Start page (library, room creation, recent rooms) |
| `public/js/i18n.js` | English/Chinese interface strings |
| `scripts/add-video.js`, `scripts/lib/*` | Interactive offline encoder: variants, series, NVENC, cancellation, progress |
| `add-video.sh`, `setup.sh`, `start.sh`, `stop.sh`, `destroy.sh`, `check-network.sh` | Host-side scripts (run from WSL2) |
| `docker-compose.gpu.yml`, `docker-compose.gpu.wsl2.yml` | GPU overrides for encoding runs; the WSL2 one mounts `/usr/lib/wsl/lib` |
| `tests/` | Unit tests, sync simulation, browser end-to-end harness |

### 2.3 Sync engine (2.0) — summary

Full detail is in section 8; this is what is already built and tested.

- The **host is the single source of truth**. Its player is never moved by the sync system.
- Every room holds one state: `{ position, playing, stalled, updatedAt, seq, by }`. `position` is canonical media time at `updatedAt`, which is a server-clock timestamp.
- **Controls** (play/pause/seek, and `sync` after a host reconnect) bump `seq`. The host also sends **reports** every 2 s and on buffering transitions; a report is accepted only if it carries the current `seq`, so a stale report can never overwrite a newer action.
- Clients estimate the **server clock** NTP-style (minimum-RTT sample in a sliding window), so device clock skew never becomes position error.
- The **guest follows** with a controller: ignore drift ≤ 0.08 s, adjust playback rate by up to ±10% for small drift, seek for drift ≥ 1.25 s, leading the seek by the measured cost of seeks on that connection.
- A paused guest that is told to play first jumps the network-delay gap (almost always already buffered), then plays.
- If the host buffers for more than 1.2 s, the shared timeline freezes and the guest waits.

### 2.4 Measured results for 2.0

| Test | Result |
|---|---|
| Unit + simulation (`npm test`) | 16/16 pass. Simulation covers ±9 s clock skew, jitter, 2.5 s seeks, host buffering |
| Simulation: seek landing once seek cost is learned | within 0.02 s (normal link), 0.07 s (300 ms latency, 250 ms jitter, 2.5 s seeks) |
| Two real browsers, 150 ± 100 ms latency | 14/14: ~0.03–0.05 s apart while playing; ~0.17 s right after a seek, settling to ~0.03 s |
| Two real browsers, 300 ± 250 ms latency | 13/14 typical: settled ≤ 0.1 s; the first second or two after an action can be 0.3–0.6 s off |
| Feature flows (phone emulation) | 11/11: muted-autoplay start, unmute, translated chat, reactions, guest hold, guest control, seat takeover, episode switch, landscape drawer |
| Start page | 7/7 |
| Real `server.js` against stand-in packages | 11/11 routes, socket join, graceful save |

**Limitations of those tests:** express and socket.io could not be installed in the build sandbox, so tests used minimal stand-ins; no real iPhone or Android device has run 2.0; no test has run from inside China.

### 2.5 User interface (2.0)

- **Watch page:** YouTube-style layout — large player with custom controls, details row (title, "together" presence orbs, subtitle chips, guest-control switch), chat/episodes sidebar. Theater mode. Phone portrait: player pinned on top, chat below. Phone landscape and full screen: player fills the screen, chat in a drawer. Reactions, typing indicator, invite button, keyboard shortcuts, media-session (lock screen) controls, wake lock.
- **Start page:** library list, episode picker for series, password, room creation with copy/share, recent rooms, manual join.
- **Theme:** plum night background `#15101A`, bubblegum pink accent `#FF6FA3` for the host, lilac `#C9A3F0` for the guest, sparkle motif, rounded system type (SF Pro Rounded where available), no external fonts or CDNs.

### 2.6 Hard-won facts from building 2.0

These were learned through debugging and MUST be preserved by any future design:

1. **GPU in Docker on WSL2:** NVENC needs `/usr/lib/wsl/lib` mounted into the container and `LD_LIBRARY_PATH` pointed at it; general CUDA access alone is not enough. The error `Cannot load libnvidia-encode.so.1` with a perfectly valid driver means this mount is missing.
2. **Git Bash is not WSL2.** It has a bash prompt but no `/usr/lib/wsl/lib`, so GPU encoding always fails there with the same error as a broken setup. Scripts detect it and say so.
3. **Quick-tunnel address detection:** cloudflared never rotates or truncates its log file; every restart appends a new address. Read only the tail and take the *last* match (a regex without `/g` returns only the first, oldest address — that was a real bug).
4. **Browsers block autoplay with sound** until the person taps. Muted autoplay is allowed almost everywhere, so the guest starts muted and in sync with a "Tap for sound" button.
5. **Docker Desktop bind mounts from a Windows drive deliver no file-change events.** Anything that watches for new files must poll.
6. **The host's clock (Windows) and the server's clock (WSL2 VM) can differ,** and WSL2 is known to drift, especially after sleep. Never compare timestamps across machines without clock estimation.
7. **In-buffer seeks don't fire `playing` again,** so buffering state must be cleared from `seeked`/`timeupdate`.
8. **Seek cooldowns must be measured from when a seek lands,** not when it was issued, or a slow seek triggers a second freeze.
9. **A newer connection with a valid token must take over the seat,** and the displaced socket must be prevented from acting while it is being told why.
10. **`.env` files edited on Windows may have CRLF line endings;** shell scripts strip `\r` before parsing.
11. **A video streamed through the quick tunnel to the guest in China played smoothly with no buffering** (one session, pre-encoded MP4). This is our strongest evidence about the network path.

---

## 3. Research findings (as of 2026-10-23)

External facts this design depends on. Re-check them before relying on them; services change.

| Topic | Finding | Consequence |
|---|---|---|
| **Jellyfin** | Free and open source (GPL). Hardware transcoding with NVIDIA NVENC/NVDEC is free (Plex charges for it). Has a built-in watch-together feature (SyncPlay). | Use Jellyfin as the media engine; keep our own sync, chat and UI on top. |
| **Free domains** | DigitalPlat FreeDomain issues names like `name.dpdns.org` in minutes; renewal is free but manual (yearly); volunteer-run with no uptime guarantee, and at least one user reported a domain suddenly resolving elsewhere. EU.org gives free permanent names but approval is manual and can take days or weeks. Both can be added to a free Cloudflare account. | Use one of each as primary and secondary addresses, with automatic failover. |
| **Cloudflare and video** | Cloudflare's documentation says free/Pro/Business sites that appear to serve video without its paid video products may have content redirected or face other action. Community reports conflict for personal tunnel use. | Treat video-over-tunnel as working but at risk. Worst case is interruption, never cost (no payment method). Keep bitrates modest and keep a rule-compliant fallback (Realtime) available. |
| **Cloudflare Realtime (TURN/SFU)** | WebRTC relay and media server with 1,000 GB of free egress per month (shared between SFU and TURN), then $0.05/GB. Whether enabling it requires a payment method is unverified. | Optional: low-latency screen share and live voice, and a rule-compliant video fallback, behind a hard usage cap. Skip entirely if a payment method is required. |
| **Oracle Cloud Always Free** | 4 ARM cores, 24 GB RAM, 10 TB outbound per month. Requires a card for identity verification (temporary hold, no charge). ARM capacity is frequently unavailable; idle instances can be reclaimed; its IPs could be blocked from China like any other. | Not in the plan's critical path. Listed as an optional experiment only. |
| **Network path from China** | Guest reported smooth playback through a Cloudflare quick tunnel. Host's home IP is blocked. | Cloudflare is the front door for everything. |

---

## 4. Design principles

1. **The host is the truth.** For playback position, intent always flows from the person who acted; the system never "corrects" the person in control.
2. **Never trust a clock you didn't measure.** Every cross-device time comparison goes through an estimated server clock.
3. **Order beats speed.** Every change is numbered; late messages lose to newer ones.
4. **Fail visible, not silent.** Every failure the guest can hit has a human explanation on screen and shows up on the host's status page.
5. **Degrade, don't die.** Each capability has a fallback: another address, another playback method, another subtitle source, another transport.
6. **Only ordinary web traffic.** HTTPS over TCP, one origin per address, nothing that looks like a tunnel or proxy.
7. **Nothing from blocked services.** No Google fonts, Google STUN, Firebase push, or any CDN. Every byte the guest loads comes from our own addresses.
8. **Free by construction.** Any free tier with a limit gets a meter and a hard stop in code, set well below the limit.
9. **Phones first.** The guest's phone is the primary device. Design for a mid-range Android phone on a congested evening connection, then make it nicer on desktop.
10. **Two people, not a platform.** Prefer simple, specific solutions over general ones. No feature for a crowd.
11. **Measure, then tune.** Sync, bitrate and buffering decisions are driven by measured numbers on each connection, not fixed guesses.

---

## 5. Target architecture (3.0)

### 5.1 Components

```text
                               Internet                     │  Host laptop (WSL2 + Docker Desktop)
                                                            │
 Guest phone ──HTTPS──► Cloudflare edge ──► cloudflared ────┼──► app (Node 24)      pages, API, sync, chat,
 (China)                 A1 name.dpdns.org   (named tunnel,  │     :3000 internal     media proxy, subtitles,
                         A2 name.eu.org       both names)    │                        link relay, uploads, jobs
                         A3 *.trycloudflare  cloudflared-q  ┼──►    │
                                                            │       ├──► jellyfin :8096   library, metadata,
 Host browser ──http://localhost:3000 (fast local path)─────┼──►    │                    live NVENC transcoding
                                                            │       ├──► translate :5000 LibreTranslate (fast fallback)
 Optional: Cloudflare Realtime (TURN/SFU) ◄──WebRTC───────── │       ├──► ollama :11434   Qwen model: subtitle + chat
                                                            │       │                    translation (optional)
                                                            │       └──► whisper :9000   speech-to-text jobs (optional)
                                                            │
                                                            │  Volumes: ./data (state), ./videos (prepared files),
                                                            │  jellyfin config/cache (Linux volume), host media
                                                            │  folders mounted read-only.
```

Only `cloudflared` and `cloudflared-quick` make outbound connections that expose anything; every other service is on the internal Docker network with no published ports, except `app` on `127.0.0.1:3000` for the host's own browser.

### 5.2 Services

| Service | Image | Required | Purpose |
|---|---|---|---|
| `app` | built from `Dockerfile`, base `node:24-bookworm-slim` + static ffmpeg with NVENC | yes | Everything user-facing. Also runs ffmpeg child processes for screen sharing and link re-encoding. |
| `jellyfin` | `jellyfin/jellyfin` | strongly recommended | Library and live transcoding. Without it, only prepared files, links and screen sharing work. |
| `translate` | `libretranslate/libretranslate` (en, zh) | yes | Chat translation fallback; always available, low quality. |
| `ollama` | `ollama/ollama` with a Qwen model | optional | High-quality Chinese translation for subtitles and chat. |
| `whisper` | small worker image running faster-whisper | optional | Automatic subtitle generation. |
| `cloudflared` | `cloudflare/cloudflared` | yes (one of the two) | Named tunnel carrying the permanent addresses. |
| `cloudflared-quick` | `cloudflare/cloudflared` | recommended | Quick tunnel as last-resort address. |

The Caddy and DuckDNS services remain available for hosts who are not serving China, but the China setup MUST NOT use them (constraint 1.3.2).

**Runtime upgrade:** Node 20 reaches end of life in April 2026. 3.0 MUST move to the current Node LTS (24). This also provides the built-in `node:sqlite` module (5.4) and modern `fetch`/`WebSocket`.

### 5.3 Trust boundaries

1. **Internet → Cloudflare → cloudflared → app.** The only path in. All requests are untrusted until a room token, host session, or signed media URL is verified.
2. **app → internal services.** Trusted network, but `app` still uses credentials (Jellyfin API key) and never forwards client-supplied URLs to internal services.
3. **app → the internet.** Only for: the link relay (strictly filtered, 7.5), Jellyfin metadata lookups (done by Jellyfin), OpenSubtitles (9.3), and Cloudflare Realtime APIs (optional).

### 5.4 Data storage

State moves from a JSON file to **SQLite via Node's built-in `node:sqlite`** (no native module to compile, one file, transactional, easy to back up). Location: `data/baby-streams.db`. Large blobs live beside it on disk:

| Data | Where |
|---|---|
| Rooms, room state, settings, watchlist, history | SQLite tables (`rooms`, `room_state`, `watchlist`, `history`) |
| Host sessions | SQLite (`sessions`: hashed token, created, last seen, user agent) |
| Link sources | SQLite (`sources`: URL, headers, probe result, mode, expiry) |
| Subtitle files | `data/subtitles/<titleKey>/<trackId>.{vtt,ass,srt}` + SQLite metadata (`subtitle_tracks`) |
| Jobs (whisper, translation, uploads, prepare) | SQLite (`jobs`), logs in `data/jobs/<id>.log` |
| Usage meters (Realtime GB, relay GB) | SQLite (`usage`, per month) |
| Diagnostics reports | SQLite (`device_reports`) |
| Voice messages | `data/voice/<roomId>/<id>.webm\|m4a`, kept only until both people have left the room, and never longer than 24 hours |
| Uploads in progress | `data/uploads/<id>.part` |

Migration from 2.0: on first start, import `data/rooms.json` into SQLite and keep the JSON file as `rooms.json.migrated`.

Writes use WAL mode; a nightly backup copies the database with SQLite's online backup to `data/backups/` (keep 14 days).

**Implemented (0.8), with two adjustments:**
1. **Exclusive locking.** `data/` sits on the Windows drive, reached through Docker Desktop's file sharing, where SQLite's shared-memory WAL index isn't reliable. The database is opened in EXCLUSIVE locking mode first, so WAL never touches shared memory; only the app ever opens the file. If WAL still can't be enabled, it falls back to the rollback journal.
2. **Files that stay files for now.** Rooms, sessions, history, the watchlist, the title cache and device reports are in SQLite. Pasted links (`data/links.json`) and subtitle tracks (`data/subtitles/`) remain JSON files until their features next change (D-44).

Backups use `VACUUM INTO`.

### 5.5 Configuration

Everything is in `.env`, written by the setup wizard (18.2). New keys:

| Key | Meaning | Default |
|---|---|---|
| `PUBLIC_ADDRESSES` | Comma-separated permanent hostnames, in priority order | — |
| `QUICK_TUNNEL_LOG_PATH` | As in 2.0 | `/app/quick-tunnel/cloudflared.log` |
| `MEDIA_SIGNING_KEY` | 32+ random bytes for signed media URLs | generated |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY`, `JELLYFIN_USER_ID` | Jellyfin connection | `http://jellyfin:8096` |
| `MAX_GUEST_BITRATE_KBPS` | Ceiling for the guest's video | `4500` |
| `REALTIME_ENABLED`, `REALTIME_APP_ID`, `REALTIME_TOKEN`, `REALTIME_MONTHLY_CAP_GB` | Optional Cloudflare Realtime | off, cap `600` |
| `OLLAMA_URL`, `OLLAMA_MODEL` | Optional translation model | off |
| `WHISPER_URL`, `WHISPER_MODEL` | Optional speech-to-text | off |
| `OPENSUBTITLES_API_KEY`, `OPENSUBTITLES_USER`, `OPENSUBTITLES_PASSWORD` | Optional subtitle download | off |
| `ROOM_IDLE_TTL_HOURS` | As in 2.0 (does not apply to the permanent room) | `48` |
| `UPLOAD_MAX_GB` | Largest single upload | `40` |

---

## 6. Reachability from mainland China

### 6.1 Behavior

- The guest saves one link to the home screen once. From then on, tapping it opens the app instantly — even if the address it was saved from has stopped working — and the app finds a working address on its own.
- If every address fails, the guest sees a clear bilingual screen: what's wrong ("Can't reach the server"), what they can do ("Check your connection; the host may be offline"), and a **Try again** button. It retries in the background every 15 s.
- The host's status page shows, for each address, whether it is up from the server's side, and when the guest last connected through it.

### 6.2 The address set

| Address | How | Stability | Role |
|---|---|---|---|
| **A1** | Named tunnel hostname on a DigitalPlat free domain (e.g. `ourroom.dpdns.org`) | Permanent while renewed yearly | Primary |
| **A2** | Same named tunnel, second hostname on an EU.org domain (different provider, different TLD) | Permanent | Secondary — protects against one domain being blocked or breaking |
| **A3** | Quick tunnel (`*.trycloudflare.com`) | Changes on every cloudflared restart | Last resort; also the bootstrap address before A1/A2 exist |

One `cloudflared` container serves both A1 and A2 (two public hostnames, one tunnel); `cloudflared-quick` runs alongside. If the host has neither domain yet, A3 alone still works exactly as in 2.0.

**Current deployment (D-18):** the host uses the quick tunnel (A3) only. Its address changes whenever cloudflared restarts (for example after a reboot). When that happens, the guest's installed app still opens (6.3) and shows "Can't reach the server — the address may have changed; open the newest link", and the host sends a fresh **Invite**. A free domain (A1/A2) removes this step and can be added at any time without other changes.

### 6.3 The installed app shell

A **service worker** makes the app load even when the address it was opened from is unreachable:

- On first visit it caches the app shell: HTML, CSS, JS, icons, the bundled Chinese subtitle font, and the hls.js and subtitle-renderer bundles. Cache name includes the app version; a new version is downloaded in the background and activated on next open (with a "Updated — reload" toast if a room is active).
- Navigations are served **cache-first** for the shell, so the page opens offline. API calls, sockets and media are never served from cache.
- Video, audio, subtitles and voice messages are never stored by the service worker (privacy and storage).

**Caveat:** iOS can evict website storage for sites not used for a while; home-screen web apps fare better. If the shell was evicted and A1 is unreachable, the guest needs another address — which is why the host's room page always offers a fresh link for every address (6.6).

### 6.4 Failover

Each client keeps an **address book**: the list of addresses with their last success time and measured latency, stored in `localStorage` and refreshed by the server (6.5).

On startup, and whenever the connection fails:

1. Try the address that worked last. If its `/api/health` answers within 4 s, use it.
2. Otherwise probe all others in parallel (4 s timeout each) and use the first that answers.
3. Connect the socket and fetch media through the chosen address. The page itself may still be showing a different address (the one in the URL bar); that's fine — requests go cross-origin to the chosen address, which allows our own addresses via CORS.
4. If the socket fails to reconnect 3 times in a row, or 2 consecutive media requests fail with network errors, re-run step 2. Switching addresses mid-playback MUST NOT interrupt playback beyond the buffered amount: the player keeps playing what it has while the new address is found.
5. Report each switch to the host (status page) with reason and timing.

**Authentication across origins** uses tokens, not cookies: the room token in the socket handshake, and signed URLs for media (16.3). CORS on the API and Socket.io allows exactly the current address set — nothing else.

### 6.5 Keeping the address book current

- The server knows its permanent addresses from `.env` and discovers the quick-tunnel address from the cloudflared log (fact 2.6.3).
- Whenever the set changes (e.g. the quick tunnel restarted), the server pushes `addresses` to all connected clients and includes the list in every join response.
- `GET /api/addresses` returns the same list, so a client connected to any address can refresh it.

### 6.6 Links

- The **permanent room link** (13.2) is shown on the host's start page for every address, each with Copy and Share. The A1 link is the one to bookmark; the others are spares.
- A guest link carries the room id and guest token only; the address is just where it happens to start.
- **WeChat and links:** WeChat often shows a warning page (or refuses to open) for unfamiliar domains, and free domains are especially likely to be flagged. The host's page therefore also offers **Copy as text for WeChat**: the link plus a one-line Chinese instruction to long-press, copy, and open it in the phone's browser. The aim is that the guest uses WeChat at most once, then opens the app from a home-screen icon in the phone's own browser (the Huawei Browser), which WeChat can't interfere with (15.5).

### 6.7 Transport details

- **HTTP/3 off.** In each Cloudflare zone (A1, A2), turn off *HTTP/3 (with QUIC)* and *0-RTT*: QUIC runs over UDP, which is often throttled in China; browsers fall back to TCP but only after delays. (Quick tunnels can't be configured, so A3 may still advertise HTTP/3.)
- **Cloudflare features off:** Rocket Loader, Auto Minify (if offered), Email Obfuscation, and anything else that rewrites pages — they break scripts.
- **Cache rules:** bypass cache for `/api/*`, `/media/*`, `/link/*`, `/live/*`, `/socket.io/*` and HTML. Allow caching for versioned static assets (`/assets/<version>/...`) only. Video is never cached at Cloudflare (it isn't anyway through tunnels by default, and caching video is exactly what the terms target).
- **Socket.io:** default transports (HTTP long-polling first, then upgrade to WebSocket). If WebSocket is interfered with, long-polling keeps working. Ping 10 s / timeout 15 s as in 2.0.
- **Nothing from blocked or third-party hosts:** no CDN scripts, no Google fonts, no Google STUN, no Firebase/Web Push (Chrome push uses Google's servers, unreachable from China — so no push notifications for the guest; see 14.9).

### 6.8 Cloudflare video posture

The app serves video through the tunnel (it worked smoothly in practice), while limiting risk:

- **Bitrate ceiling** for the guest (`MAX_GUEST_BITRATE_KBPS`, default 4.5 Mbps; 720p by default).
- **No caching** of video at Cloudflare (6.7).
- **Detect interference:** if a media request returns HTML, a redirect to a Cloudflare page, or an unexpected status, the client stops retrying that path, reports `media_blocked` to the host, and — if Realtime is enabled — offers *Broadcast mode* (8.11), which carries video over Cloudflare's video product within its free tier.
- **Worst case** is interruption, never a bill: no payment method is attached to the Cloudflare account. If Realtime would require one, Realtime stays disabled.

### 6.9 Never a proxy

- The link relay (7.5) fetches only URLs the host explicitly added, only hosts referenced by that source's playlists, only media content types, and never private addresses.
- There is no endpoint that fetches an arbitrary URL for a client, no CONNECT method, no WebSocket-to-TCP bridge.
- Responses are always ours: pages, JSON, media, subtitles.

### 6.10 The diagnostics page (`/check`)

A bilingual page the guest opens from the menu (and that the host can send as a link). One large **Run check** button; takes under a minute.

It tests and reports:

| Check | How |
|---|---|
| Each address | Latency of `/api/health` ×5 |
| Socket | Which transport ended up in use (WebSocket or long-polling), round-trip time, clock offset estimate |
| Download speed | Download a 6 MB test file in 1 MB ranges through the best address; report Mbps and variance |
| Playback engines | Play a 6-second test clip with each engine (hls.js, native HLS, MP4); report first-frame time and errors |
| Autoplay | Whether unmuted / muted autoplay is allowed |
| Video takeover | Whether the browser replaced the in-page video with its own player (detected by layout and events) |
| Subtitle rendering | Whether native text tracks display; whether the font loads |
| Device | Browser and engine (parsed user agent + feature detection), screen size, device memory, CPU cores, OS version where available |
| Storage | Service worker installed, storage persisted |

Results show on the guest's screen as a simple green/amber/red list and are sent to the host's status page with a timestamp. The chosen playback engine for this device is saved and used from then on (7.3).

### 6.11 Acceptance

- Guest app opens and plays with A1 unreachable (simulated by blocking it in the test browser), using A2 or A3, with no user action.
- Quick tunnel restart during playback: the guest keeps playing through buffered data, reconnects via another address within 20 s, and the new A3 address appears in the address book.
- No request from the guest's browser goes to any host other than our addresses (verified by recording all requests in the browser test).
- The link relay refuses private-network URLs, non-media responses, and hosts not listed in the source's playlists (unit tests).

---

## 7. Media

### 7.1 Concepts

- **Title** — something you can watch: a movie, an episode, a pasted link, or a live screen share. Has a stable `titleKey`: `jf-<itemId>` (library), `link-<id>` (pasted link), `<slug>` (prepared), `screen-<sessionId>` (screen share). Hyphens, not colons, because subtitle folders are named after keys and live on the Windows drive, where `:` isn't allowed in file names (D-40).
- **Source kind:**
  - `library` — a Jellyfin item (7.4).
  - `prepared` — files produced by the offline pipeline (7.6), including everything from 2.0.
  - `link` — a pasted HLS or MP4 URL (7.5).
  - `screen` — the host's live screen share (section 11).
- **Timeline:**
  - *On-demand* titles have a **canonical timeline** in seconds, shared by both viewers regardless of which tracks or quality each picks. Sync (section 8) works on this timeline.
  - *Live* titles (live links, screen share) have a **live timeline**: positions are expressed relative to the live edge (8.10).

### 7.2 Tracks and personal choices

Each viewer independently chooses, per title:

| Choice | Options | Notes |
|---|---|---|
| Audio | Any audio track (language, commentary, dub) | Remembered by language preference |
| Subtitles | Off, or one track; optionally a **second track** shown at the same time (9.7) | Remembered by language |
| Quality | Auto, or a fixed level | Auto is the default (7.8) |

Track model:

```text
VideoRendition { id, height, bitrateKbps, codec }
AudioTrack     { id, label, language, codec, channels, default, origin }
SubtitleTrack  { id, label, language, format: vtt|ass|srt|pgs, origin: embedded|file|upload|link|opensubtitles|generated|translated,
                 sharedOffsetMs, renderer: dom|ass|native|burn, status: ready|processing|failed }
```

**Language preferences** are stored per viewer: the guest defaults to *subtitles: Chinese (Simplified), audio: original*; the host to *subtitles: off, audio: original*. When a new title starts, each viewer's tracks are chosen from their preferences automatically.

Changing a track MUST NOT affect the other viewer. How fast a change applies depends on the source (7.4–7.6): subtitles always switch instantly; audio switches instantly for HLS packages with alternate audio and requires a quick reload (handled like a seek, 8.8) for live transcodes.

### 7.3 Playback engines and the fallback ladder

| Engine | Used for | Where |
|---|---|---|
| **E1 — hls.js** (on MediaSource, or ManagedMediaSource on iOS 17.1+) | HLS | Chrome, Edge, Samsung, Firefox, Xiaomi, Huawei, OPPO/vivo browsers, desktop |
| **E2 — native HLS** | HLS | iPhone/iPad Safari (preferred there), some Android browsers |
| **E3 — progressive MP4** | Single MP4 stream (Jellyfin `stream.mp4`, MP4 links, prepared MP4) | Everywhere, including Tencent X5/XWeb in-app browsers |
| **E4 — prepared MP4 file** | 2.0-style files | Everywhere |

Selection, per device:

1. If this device has a saved working engine from a previous session or from `/check`, use it.
2. Else detect capabilities: `MediaSource`/`ManagedMediaSource` with `isTypeSupported('video/mp4; codecs="avc1.64001F,mp4a.40.2"')`; `canPlayType('application/vnd.apple.mpegurl')`.
3. Apply the quirk table (section 15): iOS → E2; Tencent X5/XWeb kernel → E3 unless proven otherwise; otherwise E1.
4. **Verify by playing:** if the engine hasn't rendered a first frame within 12 s, or raises a fatal error, move to the next rung and remember the outcome.
5. Report the engine in use to the host (presence + stats).

hls.js configuration for the guest (tuned for a long, congested path):

| Setting | Value | Why |
|---|---|---|
| `maxBufferLength` / `maxMaxBufferLength` | 60 s / 180 s | Ride out evening congestion |
| `backBufferLength` | 30 s | Small rewinds don't refetch; memory stays bounded on phones |
| `capLevelToPlayerSize` | true | Don't fetch 1080p for a 360-pixel-wide player |
| Fragment/playlist retry | 6 retries, exponential backoff from 1 s, max 16 s | Survive brief drops instead of erroring |
| `abrEwmaFastVoD` / `abrEwmaSlowVoD` | 4 / 15 | React to drops, ignore one-off spikes |
| `startLevel` | From measured bandwidth (last session or `/check`) | Start at a sustainable level |
| `lowLatencyMode` | Only for live sources | |

hls.js is bundled into `public/vendor/` (no CDN), version pinned, license file included.

### 7.4 Library sources (Jellyfin)

**Behavior.** Every video in the host's library folders appears in the app with poster, year, runtime, and for series, seasons and episodes. Tapping one starts playback within seconds; no preparation.

**Deployment.**

- The host's **Downloads** folder (`C:\Users\heyuc\Downloads`) is mounted **read-only** into the Jellyfin container as the library. More folders can be added later.
- **Unfinished downloads must not appear.** Downloads contains files still being written. The library hides partial-download names (`.crdownload`, `.part`, `.!qB`, `.downloading`, `.tmp`) and any video whose size changed or that was modified in the last 2 minutes, re-checking on the next scan. If a download client writes directly to the final file name, the host should turn on its "add an extension to incomplete files" option; the setup wizard says so.
- **Downloads is personal.** Everything with a video extension in that folder would otherwise be listed. See 13.3 for what the guest can see.
- Jellyfin's transcode cache MUST be on a Linux Docker volume, not on a Windows-drive bind mount (Windows-drive file access from WSL2 is slow; transcoding writes many small files).
- GPU access uses the same configuration as encoding runs: NVIDIA device reservation **plus** the `/usr/lib/wsl/lib` mount and `LD_LIBRARY_PATH` (fact 2.6.1). The setup wizard configures Jellyfin's encoding settings through its API: NVENC on, hardware decoding for H.264/HEVC/AV1/VP9 on, transcode throttling on, segment deletion on.
- Library change detection: Jellyfin's real-time monitor can't see changes on Windows-drive mounts (fact 2.6.5). The app triggers a scan every 15 minutes, after uploads, and from a **Scan now** button.

**Authentication.** The app talks to Jellyfin with an API key and a dedicated Jellyfin user (`babystreams`), both stored in `.env`. Neither viewer ever sees Jellyfin, its login, or its URL.

**Version and authentication (verified 2026-10-23):** Jellyfin 12.0 was released on 2026-09-08 (the "10." prefix was dropped; 10.11 → 12.0). It disables legacy authorization: the `X-Emby-Token` / `X-MediaBrowser-Token` headers and the `api_key` query parameter are refused. Baby Streams sends only `Authorization: MediaBrowser Client="…", Device="…", DeviceId="…", Version="…", Token="…"`, strips any key Jellyfin embeds in its own stream URLs, and pins the `jellyfin/jellyfin:12` image.

**Endpoints used** (all in `lib/providers/jellyfin.js`, contract-tested against `tests/fixtures/fake-jellyfin.js`):

| Purpose | Endpoint |
|---|---|
| Browse | `GET /Items` (filters, sort, paging), `GET /Shows/{id}/Seasons`, `GET /Shows/{id}/Episodes` |
| Posters | `GET /Items/{id}/Images/Primary?fillWidth=…&quality=80` |
| What can play, and how | `POST /Items/{id}/PlaybackInfo` with a device profile describing the *viewer's* device |
| HLS stream | `GET /Videos/{id}/master.m3u8?MediaSourceId=…&PlaySessionId=…&VideoCodec=h264&AudioCodec=aac&AudioStreamIndex=…&MaxStreamingBitrate=…&SubtitleMethod=…` |
| MP4 stream (E3) | `GET /Videos/{id}/stream.mp4?…` |
| Text subtitles | `GET /Videos/{id}/{mediaSourceId}/Subtitles/{index}/0/Stream.vtt` (and `.ass`) |
| Stop a transcode | `POST /Sessions/Playing/Stopped` / `DELETE /Videos/ActiveEncodings?PlaySessionId=…` |
| Rescan | `POST /Library/Refresh` |

**One playback session per viewer.** Each viewer gets its own Jellyfin `PlaySessionId`, because tracks and bitrate differ per viewer. The host on `localhost` gets direct play of the original file when the browser can play it (no transcode at all); otherwise a high-bitrate transcode. The guest's device profile limits it to H.264 + AAC, ≤ `MAX_GUEST_BITRATE_KBPS`. If the source is already H.264/AAC under the limit, Jellyfin remuxes without re-encoding (cheap and instant).

Consumer NVIDIA GPUs limit how many NVENC encodes can run at once; the app needs at most two video transcodes plus one screen-share encode. The status page shows active encodes.

**Proxying.** The app serves `/media/<viewerSession>/...`:

- Fetches the master and media playlists from Jellyfin and rewrites every URI to a **signed** app URL (16.3).
- Streams segments through with backpressure; aborts the Jellyfin request if the viewer disconnects.
- Stops the Jellyfin session when the viewer leaves, switches tracks, or is idle for 60 s.

**Seeking.** With live transcoding, a seek beyond what has been transcoded makes Jellyfin restart the encoder at the new position: expect 1–3 s. The sync engine's seek-cost learning (8.6) absorbs this, and the hard-seek threshold adapts to it (8.6).

**Subtitles from Jellyfin.** Text subtitles (SRT, ASS, VTT in the file or as sidecar files) are pulled into the subtitle service (section 9) and rendered by the client — never burned in. Image subtitles (PGS, VobSub) can only be shown by burning: that viewer's transcode is restarted with `SubtitleMethod=Encode` for that track.

**When Jellyfin is down,** the library shows "Library offline — prepared videos, links and screen sharing still work" and the status page shows why.

### 7.5 Link sources (pasted HLS or MP4)

**Behavior.**

1. On the start page the host taps **Add a link**, pastes a URL, optionally a title, and (under *Advanced*) request headers some streams need: `Referer`, `Origin`, `User-Agent`.
2. Within a few seconds the app shows what it found: on-demand or live, qualities, audio tracks, subtitle tracks, encryption, length — and whether it can play as-is.
3. The host can attach subtitle files right there (section 9), then taps **Watch now** or **Add to watchlist**.
4. If the link stops working later (expired token, removed), both viewers see "This link stopped working", and the host gets **Paste a new link** that keeps the title, subtitles, offsets and position.

**Probing** (server-side, with the given headers, 10 s timeout):

- Detect type from `Content-Type` and content (`#EXTM3U` = HLS).
- HLS master playlist: variants (bandwidth, resolution, codecs), audio groups, subtitle groups (WebVTT), `EXT-X-KEY` methods. `AES-128` is supported; `SAMPLE-AES`, FairPlay and Widevine are not (reported plainly: "This stream is protected and can't be played here").
- Live vs on-demand: `#EXT-X-ENDLIST` or `#EXT-X-PLAYLIST-TYPE:VOD` means on-demand.
- MP4: range request for the first and last 1 MB; ffprobe for codecs, duration, and whether metadata is at the start (seekable without downloading the whole file).
- **Codec check:** if the video isn't H.264 (or HEVC on devices that support it) or audio isn't AAC/MP3/Opus, offer **Convert while watching**: the app runs ffmpeg (NVENC) from the link to its own HLS output, like a live transcode.

**Delivery modes:**

- **Relay** (default): the guest fetches everything through our address. Most foreign stream hosts are slow or unreachable from China and don't send CORS headers, so relay is the safe default.
- **Direct**: the guest's player fetches the original URLs. Only offered when the guest's `/check` proved the host reachable *and* the stream allows cross-origin requests (needed for hls.js; native HLS on iPhone doesn't need CORS). Faster when it works and costs the host no upload bandwidth.

**Relay rules** (MUST, all unit-tested):

- Only sources added by the host; each relayed request carries a signed URL scoped to one source and one room.
- Allowed upstream hosts = the host of the URL the host pasted, plus hosts referenced by that source's own playlists (segment CDNs, key servers). Nothing else.
- Resolve DNS and **reject private, loopback, link-local, carrier-grade-NAT, multicast and IPv6 unique-local addresses** — checked again after every redirect (max 5) and on every connection, to prevent DNS rebinding.
- `http` and `https` only. Response `Content-Type` must be a playlist, media segment, init segment, key, or subtitle type; HTML is rejected.
- Limits: 64 MB per segment, 30 s per request, 6 concurrent upstream requests per source.
- **Shared segment cache:** a small on-disk cache (default 2 GB, least-recently-used) so each segment is fetched from upstream once even though two viewers request it, and so a seek backwards doesn't refetch.
- Playlists are rewritten so every URI (absolute or relative, including `EXT-X-KEY`, `EXT-X-MAP`, `EXT-X-MEDIA`) points to the relay.
- Stored request headers are sent upstream; viewer headers never are.

**Live links** are described in 8.10.

**Use responsibly:** only add streams you're allowed to watch.

### 7.6 Prepared sources (offline pipeline, kept and upgraded)

`add-video` stays for two reasons: files prepared in advance are the cheapest to serve (no live transcoding during playback), and they're the most reliable on a bad night. It becomes optional and gains a button in the UI (**Prepare for smooth playback** on any library title) that runs it as a background job.

Upgrades:

1. **Output an HLS package instead of one burned-in file per subtitle.** One H.264 video encode, at two quality levels (1080p and 540p) for adaptive playback over the China link. Every audio track becomes an AAC rendition. Text subtitles are extracted as WebVTT (and kept as ASS where styled). Image subtitles are burned only into an optional extra rendition, on request. Segments are 4-second fMP4.
   - **Effect:** encoding time no longer grows with the number of subtitle options, and switching subtitles or audio is instant in the player.
   - **Compatibility:** a single-file MP4 is still produced as the E3/E4 fallback.
2. **Atomic outputs.** Every output is written to a temporary name and renamed into place when complete. This fixes a 2.0 bug: re-preparing a variant under the same label overwrote a file that might be streaming.
3. **Runs as a job** with progress, cancellation and logs on the status page (the interactive CLI remains for power use).
4. **Offset-aligned extra files** (a dub from a different release) keep working: the offset becomes a property of that audio track.

### 7.7 Uploads

- The host can drag files onto the start page from any device. Uploads are **chunked (8 MB) and resumable**: a dropped connection resumes where it left off.
- A progress bar shows speed and time remaining.
- Files land in a configured library folder; a Jellyfin scan runs when the upload completes, and the title appears.
- Free disk space is checked before starting. The maximum file size is configurable (`UPLOAD_MAX_GB`).

### 7.8 Adaptive quality

**Behavior.** The guest's picture stays smooth on a congested evening by dropping quality briefly rather than buffering. A small "HD" or "SD" badge in the controls shows what's playing; tapping it opens the quality menu.

**Design.**

- **Sources with several qualities** (prepared HLS packages, many links): hls.js's own adaptive logic, with the settings in 7.3.
- **Jellyfin live transcodes** produce one quality per session, so the app runs its own controller over a ladder:

  | Level | Resolution | Video bitrate |
  |---|---|---|
  | L1 | 480p | 1.2 Mbps |
  | L2 | 720p | 2.5 Mbps |
  | L3 | 720p | 3.5 Mbps |
  | L4 | 1080p | 5 Mbps (only if under `MAX_GUEST_BITRATE_KBPS`) |

  - **Down** quickly: when buffer < 15 s and measured throughput < 1.3× the current bitrate for 10 s.
  - **Up** slowly: when buffer > 45 s and throughput > 2× the next level's bitrate for 60 s.
  - A change restarts that viewer's transcode at the current position and is handled by the sync engine exactly like a track switch (8.8).
  - No change within 30 s of the previous one.
- **Starting level** comes from the last session's measured throughput, or `/check`.
- **Peak hours:** between 20:00 and 23:00 Beijing time (configurable), the starting level is one step lower.
- A fixed quality chosen by the viewer disables automatic changes until they pick Auto again.

**Implemented (0.9):** `public/js/quality-core.js` (shared with the tests) and the player. It follows the rules above, plus the details below.

- **Who it applies to.** It applies to the guest always, and to the host only when not watching on the server's own machine; there the host gets the full stream (D-51).
- **How a level reaches Jellyfin.** The level travels as `q=L1…L4` on the master URL. The server turns it into Jellyfin's `MaxStreamingBitrate` and a `Height` limit in the device profile, never above the role's ceiling.
- **How throughput is measured.** Each hls.js segment is a sample, timed without time-to-first-byte (with live transcoding, that would measure the encoder). The estimate is the lower of a fast average (which falls quickly and rises cautiously) and a slow one (D-52). The last estimate is kept in the browser for the next session's starting level.
- **What the viewer sees.** A quality badge in the controls opens **Settings → Video quality** (Auto, or a fixed level). The host's stats overlay shows the guest's level.
- **What happens on a change.** The viewer's stream reloads at the current spot and the sync engine brings it back in step. It's a plain reload for now; seamless switching (8.8) is still to do.
- **What only the host's machine can test.** The automatic changes are unit-tested. Changing the level by hand, and the reload keeping sync, are browser-tested with a stand-in for hls.js. Real throughput behaviour can only be seen with real Jellyfin.

---

## 8. Synchronization

This section is normative: the sync implementation MUST match it, and any change to sync behavior starts as a change here.

### 8.1 What the two people experience

- When the host plays, pauses, seeks or skips, the guest's screen does the same within about the network delay — typically well under a second — and lands on the same frame.
- During normal playback the two screens stay within about a tenth of a second of each other. Neither person ever sees the picture jump or stutter because of sync; small differences are corrected by playing imperceptibly faster or slower (pitch preserved).
- If the host's video buffers, the guest's waits too instead of running ahead. If the guest's buffers, the guest catches up afterwards (or, with *Wait for each other* on, the host waits — 8.12.1).
- The guest can **pause for themselves** ("Pause for me only"). The host keeps going; **Back in sync** jumps the guest to wherever the host is by then.
- If *Let guest control playback* is on, the guest's play, pause, seek and skip control both screens exactly like the host's.
- Reloading, switching subtitles, changing quality, losing signal, or reopening the app all land back in sync automatically.

### 8.2 Roles and permissions

| Action | Host | Guest (control off) | Guest (control on) |
|---|---|---|---|
| Play / pause for both | ✓ | — (pause = pause for me only) | ✓ |
| Seek / skip for both | ✓ | — (shows "Only the host can do that") | ✓ |
| Change title / episode | ✓ | — (can request via watchlist, 13.4) | — |
| Own tracks and quality | ✓ | ✓ | ✓ |
| Toggle guest control, *Wait for each other* | ✓ | — | — |

The server enforces this table; clients only hide what isn't allowed.

### 8.3 Room playback state

```text
RoomState {
  titleKey:  string            // what is playing
  position:  number            // canonical seconds at updatedAt (on-demand); see 8.10 for live
  playing:   boolean           // intent: should the room be playing?
  stalled:   boolean           // host is buffering → extrapolation freezes
  hold:      null | { reason: 'guest-buffering' | 'switching', since: serverMs }   // 8.12.1
  startAt:   null | serverMs   // synchronized start (8.12.2)
  updatedAt: serverMs          // server-clock time at which `position` was true
  seq:       integer           // bumped by every control and title change
  by:        'host' | 'guest' | 'server'
}
```

**Where the shared timeline is** at server time `t`:

```text
if !playing or stalled or hold:          pos = position
else if startAt and t < startAt:         pos = position
else:                                    pos = position + (t − max(updatedAt, startAt ?? updatedAt)) / 1000
clamped to [0, duration − 0.05]
```

**Rules:**

- `updatedAt` is never in the future and never more than 3 s in the past; a client-supplied send time outside that window is replaced by the server's receive time (cancels one-way latency without allowing abuse).
- When both viewers leave, the server freezes the state (`playing = false`, position frozen at its extrapolated value, `seq + 1`, `by = 'server'`), so a later rejoin never fast-forwards through time nobody watched.
- State is persisted (5.4). After a server restart, every room comes back paused at its last known position.

### 8.4 Clock synchronization

Every client estimates the offset between its own clock and the server's.

- **Local clock:** `performance.timeOrigin + performance.now()` — monotonic, unaffected by the OS adjusting the wall clock.
- **Sample:** client sends `time(t0)`; server replies with its time `s`; client receives at `t1`. `offset = s − (t0 + t1)/2`, `rtt = t1 − t0`.
- **Estimate:** keep the last 12 samples; use the one with the **lowest RTT** (the most symmetric round trip). Discard samples with RTT > 10 s. The window slides, so slow drift (WSL2 after sleep) is tracked.
- **Schedule:** 6 samples 140 ms apart on every (re)connect; 1 every 15 s; 3 when the page becomes visible again.
- **Improvement for 3.0:** also discard a sample whose RTT is more than 3× the window's best when at least 4 samples exist (one congested round trip shouldn't push out a good one), and expose `rtt` and the spread of offsets as a **clock quality** figure in the stats overlay.
- **Server clock is the reference.** The server is the only clock every participant can measure against.

### 8.5 Protocol

All events go over the existing Socket.io namespace `/ws`. Events that need a reply use acknowledgements with a timeout.

| Event (client → server) | Payload | Who | Rules |
|---|---|---|---|
| `time` | `t0` | both | Reply: server time |
| `join` | `{ roomId, role, token, device }` | both | Reply: `{ ok, title, tracks, state, settings, peer, addresses, guestUrls? }`. Newer valid connection takes over the seat (8.9). |
| `control` | `{ action: play\|pause\|seek\|sync, position, playing?, sentAt }` | host; guest if allowed | Bumps `seq`. Reply: `{ ok, state }`. Broadcast to the other viewer as `state` with `cause: 'control'`. |
| `report` | `{ position, playing, stalled, seq, sentAt }` | host | Accepted only if `seq` equals the room's current `seq`. Never bumps `seq`. Relayed to the guest as `state` with `cause: 'report'`. |
| `status` | `{ phase, drift?, buffer?, engine?, quality?, muted? }` | both | Shown to the other side (presence, chips, timeline marker). |
| `title` | `{ titleKey, startAt? }` | host | Changes what's playing; resets state (`position` 0 or `startAt`, paused); broadcast to both. |
| `settings` | `{ guestControl?, waitForEachOther? }` | host | Broadcast to both. |

| Event (server → client) | Meaning |
|---|---|
| `state` | New room state, with `cause` (`control`, `report`, `title`, `hold`, `backstop`) and `action` for controls |
| `peer` | The other person connected, disconnected, or changed status |
| `addresses` | The address book changed (6.5) |
| `title` | Title changed (with track list and state) |
| `settings`, `chat`, `typing`, `react`, `voice`, `kicked` | As named |

**Ordering:** clients accept a `state` only if its `seq` is greater than the last applied, or equal with a later `updatedAt`. The server is single-threaded per room and Socket.io preserves order per connection, so this is sufficient.

**Backstop:** every 10 s the server sends the current state to everyone in the room, in case an update was missed.

**Rate limits per connection:** 40 controls, 30 reports, 20 status updates per 10 s.

### 8.6 The guest's follow controller

Runs every 250 ms (and immediately after any `state`), only when the media is loaded, not mid-switch, and the clock estimate is ready.

**Inputs:** `expected` (shared timeline now, from 8.3 via the clock estimate), `local` (this player's canonical position), `drift = local − expected` (positive = ahead), whether the room wants playback, whether a seek is in flight, buffered seconds ahead.

**Decision table:**

| Situation | Action | Why |
|---|---|---|
| Held ("pause for me") | Stay paused, rate 1 | The guest chose this |
| Room paused, `\|drift\| > 0.25 s`, no seek in flight, ≥ 400 ms since last seek | Seek to `expected` exactly | Paused frames should simply match |
| Room playing, local paused (start or resume) | If `0.12 s < \|gap\| < 30 s` and not seeking: seek to `expected + lead`, then play | The play arrived a network-delay late; jumping a sub-second gap that is almost always buffered is instant, and starts in sync instead of catching up for several seconds |
| Playing, `\|drift\| ≥ hardThreshold`, no seek in flight, cooldown passed (or `\|drift\| ≥ 8 s`) | Seek to `expected + seekCost`, rate 1 | Too far to close by speed alone |
| Playing, seek in flight | Nothing | Let it land |
| Playing, `\|drift\| ≤ band` | Rate 1, stop correcting | Invisible difference |
| Playing, otherwise | `rate = 1 − clamp(drift × gain, −maxRateDelta, +maxRateDelta)`; if speeding up and buffer < 2.5 s, rate 1 | Smooth, invisible correction that never starves the buffer |

`band` is the **deadband** (0.08 s) when not currently correcting, and the **exit band** (0.04 s) while correcting (hysteresis, so it doesn't flap on the boundary).

**Seek cost learning.** Every seek issued while playing is timed from issue until playback is moving again. The first measurement replaces the initial guess (0.6 s) outright; later ones are averaged 50/50. The cooldown before another hard seek (2.5 s) runs from when the previous seek **landed**, not when it was issued (fact 2.6.8).

**3.0 improvement — adaptive hard threshold.** With live transcoding a seek costs 1–3 s of frozen picture, while a speed nudge costs nothing visible. So the hard threshold grows with the learned seek cost:

```text
hardThreshold = clamp(1.25, 1.5 × seekCost, 4.0)  seconds
```

On a fast prepared file (seek cost 0.2 s) this stays 1.25 s; on a live transcode over the China link (seek cost 2 s) it becomes 3 s, so a 2-second drift is closed smoothly over about 20 s instead of with a 2-second freeze. Explicit actions (host seeks) still produce immediate seeks, because their drift is far above any threshold.

**Buffered seeks.** A jump into video that's already downloaded doesn't wait for the network but still costs decode time (slow on low-end phones). Its cost is learned separately (initial guess 0.15 s, each sample capped at 1 s), used as the lead for buffered jumps, and never mixed into the network seek cost that drives the hard threshold. The very first play is never measured, because it includes autoplay refusal and the muted retry.

**Stuck seek guard.** A seek that hasn't landed after 8 s is abandoned, and the controller may issue a new one.

**One correction after a cheap jump (0.9).** A buffered jump is led by a *guess* of its cost. Once it lands, the real cost is known. If it landed ≥ 0.1 s off and is noticed within 1.5 s, the controller makes one immediate correcting jump into downloaded video, instead of slowing down for several seconds. That correcting jump never triggers another (D-53).

**End of media.** If `expected` is within 0.15 s of the end, the guest pauses at the end rather than chasing past it.

**Pitch.** `preservesPitch` stays at the browser default (on): at ±10% speed, unpreserved pitch would shift by more than a semitone, which is clearly audible.

### 8.7 The host engine

- **Never corrected.** The host's player is only ever moved by the host's own actions (or the guest's, when guest control is on).
- **Reports** every 2 s while connected and loaded: actual canonical position, intent (playing/paused), stalled flag, current `seq`. Not sent while a source is switching or while autoplay is blocked.
- **Stall detection:** `waiting` lasting more than 1.2 s sets `stalled` and sends a report immediately; `playing` clears it and reports again. Micro-stalls never make the guest pause and resume for nothing.
- **Host seeks into video it hasn't downloaded** are a stall from the start: the seek control carries `stalled: true`, so the guest waits on the target frame instead of running ahead by the host's fetch time. When the host's video starts moving, the host holds and resumes both with a synchronized start (8.12.2). (Found in testing: without this the guest ran ~1 s ahead after a skip back.)
- **Report right after the host's own jump (0.9, revised 0.13):** at the moment the host's jump lands and again 600 ms later, it reports its real position, rather than waiting up to 2 s.
- **Every host jump while playing is a brief stall (0.13):** even a jump into downloaded video takes the host a moment to decode. The guest waits on the exact frame until the host's landing report releases it, instead of jumping to a timeline that runs ahead of the host. If the jump lands before the server has confirmed it, the release is sent as soon as the confirmation arrives (D-61). While the host's jump decodes, the shared timeline runs ahead of what the host shows. Found in testing: the guest ran 0.11–0.26 s ahead for over 5 s after the host skipped back; it now settles to 0.03–0.06 s (D-54).
- **Host truth while reloading:** the host keeps `hostTruth` (position, intent, server timestamp). During a reload (track change, quality change, page reload), the shared timeline continues from `hostTruth`; when the new source is ready, the host seeks to where the timeline is by then and resumes.
- **Native controls** (iPhone full screen uses Apple's player; lock screen; headphone buttons) are honored: a `pause`, `play` or `seeked` event that the app didn't cause — detected by a short window after each programmatic action — is treated as a host action and broadcast. Media Session handlers route lock-screen buttons to the same actions.
- **End of media:** the host broadcasts a pause at the end. If the title is an episode and *autoplay next episode* is on (13.5), a 10-second "Next episode" countdown appears for both, cancellable by the host.
- **Reconnect:** after a dropped connection the host re-asserts its state (`control: sync`), unless the guest changed the state meanwhile with guest control on (`state.by === 'guest'` and a newer `seq`), in which case the host adopts it.
- **Self-healing:** if the host ever sees a `state` with a newer `seq` that it didn't cause and that isn't a guest control, it re-asserts.
- **Applying guest controls** (control on): seek to the extrapolated position if more than 0.3 s away, then play or pause, then continue as the authority.

### 8.8 Switching tracks, quality, and sources

| Switch | Source type | Behavior |
|---|---|---|
| Subtitle track or style | any | Instant, no effect on video |
| Audio track | HLS package with alternate audio; link with audio groups | Instant (hls.js audio track switch) |
| Audio track | Jellyfin live transcode; MP4 | Reload at the current position |
| Quality | multi-rendition HLS | Instant (next segment) |
| Quality | Jellyfin live transcode | Reload at the current position |
| Burned image subtitle on/off | Jellyfin | Reload at the current position |

**Reload behavior (3.0 improvement — seamless switching).** Instead of tearing down the playing video and showing black while the new stream starts, the player prepares the new stream in a **second, hidden video element**:

1. The current video keeps playing.
2. The hidden element loads the new stream at `expected + seekCost` (guest) or the extrapolated host truth (host).
3. When it has decoded its first frame and buffered ≥ 2 s, the elements are swapped in a single frame, and the old one is torn down (and its Jellyfin session stopped).
4. If the new stream fails within 20 s, the switch is abandoned and the viewer sees "Couldn't switch — still on the previous version".

This SHOULD be used for audio, quality and burn switches on E1 and E3. On iPhone (E2) memory is tighter; a plain reload is acceptable there.

**Implemented so far (0.13):** the visible half. On every quality or version switch, and when a link is replaced, the current picture is held on a canvas over the video until the new stream plays, so the viewer sees a brief pause on the last frame instead of black and a spinner. The hidden second element (steps 1-3) is not built: every part of the sync engine is tied to one video element, so it waits for a rework of that binding (D-62).

### 8.9 Joining, reloading, reconnecting, taking over

- **Fresh join (page load).** The client connects, syncs its clock, joins, and receives the state. It then loads the media **already at the right spot**: the stream is requested from `expected + seekCost` (for HLS by starting the player at that position; for MP4 by a media fragment `#t=`), so it doesn't download the beginning first.
- **Autoplay.** If the room is playing, the client tries to play with sound; if refused, it plays muted (allowed almost everywhere) and shows **Tap for sound**; if even that is refused, it shows **Tap to start watching** and the follow controller doesn't chase the timeline until the tap.
- **Reconnect (same page).** The guest re-joins and takes the server's state. The host re-asserts (8.7).
- **Takeover.** A newer connection with a valid token takes the seat. The old connection gets `kicked` and is disconnected 300 ms later; it cannot act during that window. The old tab shows "Opened somewhere else" with **Use it here**.
- **Clock re-sync on visibility:** when a backgrounded app becomes visible again, the client immediately re-samples the clock and re-runs the follow controller (phones suspend timers in the background).

### 8.10 Live sources (live links and screen share)

Live media has no fixed timeline; positions are relative to the live edge.

- **Implementation (2026-10-23):** the shared timeline for a live title is wall-clock seconds. Each player computes `liveZero`, the wall-clock time of its own local time 0, and uses `offset = −liveZero`, so all of 8.3–8.9 runs unchanged. Sources of `liveZero`, best first: hls.js fragment `programDateTime` (exact); the browser's `getStartDate()` on iPhone (exact); otherwise *server time minus the live edge* (both viewers then hold the same distance from the edge; precise to about one segment, depending on when each refreshed the playlist). The host, on loading a live title with no wall-clock position yet, stays where its player started and asserts that position. Seeks are clamped to the rewind window. The timeline shows **LIVE** (and the stream's clock time when exact) and can't be scrubbed.
- **If the stream has `EXT-X-PROGRAM-DATE-TIME`** (wall-clock timestamps per segment), sync is exact: `position` is the program date-time in milliseconds of the frame the host is showing. The guest seeks to the matching program time, and the follow controller works as for on-demand media.
- **Otherwise** both viewers target the same **distance behind the live edge** (default: 3 target-durations). The guest's controller compares its live latency to the host's reported live latency instead of comparing positions.
- **Pause on live:** pausing pauses both; resuming continues from the paused point if it is still inside the stream's rewind window, otherwise both jump to the live edge with a notice.
- **Screen share** is always live and uses the host's reported capture timestamps (section 11); the guest simply plays at a fixed small latency. The host sees the guest's current delay in the stats overlay.

### 8.11 Broadcast mode (optional fallback)

If Cloudflare ever interferes with ordinary video delivery (6.8) and Cloudflare Realtime is enabled:

- The server plays the title itself and publishes it as a live WebRTC stream to Cloudflare's Realtime media server (its free tier; a hard usage cap in the app stops it below the limit).
- Both viewers watch the same live stream (about 1 s latency), so they are in sync by construction. Play, pause and seek operate the server-side player.
- Picture quality is capped (default 720p, 2.5 Mbps) and seeking takes about a second.
- This is a fallback, not the default: buffering is shallow, so it's less forgiving of a congested connection than HLS.

### 8.12 New sync behaviors in 3.0

#### 8.12.1 Wait for each other (optional, host setting, off by default)

- If the guest is buffering for more than 3 s while the room is playing, the server puts the room on **hold** (`hold.reason = 'guest-buffering'`): the shared timeline freezes, the host's player pauses locally (not as a host action), and both see "Waiting for the guest…".
- The hold ends when the guest reports at least 5 s buffered; both resume together using a synchronized start (8.12.2).
- Safety valve: a hold never lasts longer than 30 s. After that the room continues and the guest catches up normally.
- Holds never stack: at most one hold per 60 s, to avoid start-stop loops on a struggling connection; after that the room keeps playing.
- **Implemented (0.10):** `RoomStore.evaluateHold`, run every 500 ms. The guest reports its buffer every second while buffering or held.
  - **Release.** A paused browser buffers only a little ahead, so the hold also ends when the guest is ready to play (`paused`) with ≥ 2 s buffered (D-56).
  - **During the hold.** Host reports are ignored.
  - **The host's side.** The host's **Don't wait** resumes both with a synchronized start. The switch is under Settings → Room.

#### 8.12.2 Synchronized start

A plain "play" makes the guest start a network-delay late (fixed in 2.0 by jumping that gap). 3.0 removes the gap entirely:

- When the host presses play from paused, the control carries `startAt = serverNow + clamp((hostRtt + guestRtt)/2 + 250 ms, 250 ms, 900 ms)` (the play travels host → server → guest, one leg of each round trip; 250 ms of margin because arriving late forces a much less precise catch-up jump). While waiting, the guest sits on exactly the start frame (within 0.04 s)..
- The host's own player waits until `startAt` before playing (a delay of a few hundred milliseconds that nobody notices, especially because the play button responds instantly).
- The guest receives the control before `startAt` in almost all cases, positions exactly at `position`, and schedules playback for `startAt`. Both start on the same frame.
- If the control arrives late (after `startAt`), the guest falls back to the 2.0 behavior: jump the gap, then play.
- The same mechanism ends holds (8.12.1) and starts a new episode.

#### 8.12.3 Sync quality indicator

The status chip and the presence orbs use the same thresholds:

| State | Condition |
|---|---|
| In sync | `\|drift\| ≤ 0.5 s` and playing normally |
| Catching up | `0.5 s < \|drift\| ≤ 3 s` or a correction in progress |
| Behind | `\|drift\| > 3 s` (also shown as a dot on the host's timeline) |
| Buffering / Paused for me / Needs to tap play | From the viewer's status phase |

#### 8.12.4 Stats overlay ("stats for nerds")

Toggled from the settings menu (or `i` on a keyboard), shown for both roles: engine, source type, video/audio codecs, resolution and bitrate, buffer ahead, throughput, current drift, playback rate, learned seek cost, clock offset and RTT, address in use, socket transport. Copyable as text for troubleshooting.

### 8.13 Invariants (must always hold; each has a test)

1. The host's media position is never changed by anything except a host action or (with control on) a guest action.
2. A message older than the newest applied change never changes anything (seq ordering).
3. No cross-device time comparison uses a device clock directly — only the estimated server clock.
4. Changing a viewer's own tracks or quality never changes the other viewer's playback.
5. When the room is paused, both viewers end up on the same frame (within 0.25 s) within 2 s.
6. A stalled host never lets the shared timeline run ahead.
7. A displaced connection can never change room state.
8. Rejoining a room never fast-forwards through time when nobody was present.
9. Every programmatic change to the player is non-broadcasting; every broadcast originates from a user action (UI, keyboard, gesture, media keys, or native controls).

### 8.14 Tuning parameters

| Parameter | Value | Where |
|---|---|---|
| Follow loop interval | 250 ms | 8.6 |
| Deadband / exit band | 0.08 s / 0.04 s | 8.6 |
| Paused match threshold | 0.1 s (0.04 s while waiting for a synchronized start) | 8.6, 8.12.2 |
| Gain / max rate change | 0.4 per s / ±10% | 8.6 |
| Minimum buffer to speed up | 2.5 s | 8.6 |
| Hard seek threshold | `clamp(1.25, 1.5 × seekCost, 4.0)` s | 8.6 |
| Big jump (bypasses cooldown) | 8 s | 8.6 |
| Seek cooldown (from landing) | 2.5 s | 8.6 |
| Initial seek-cost guess / max lead | 0.6 s / 3 s | 8.6 |
| Stuck seek timeout | 8 s | 8.6 |
| Pre-play alignment window | 0.12–30 s | 8.6 |
| Host report interval | 2 s | 8.7 |
| Host stall threshold | 1.2 s | 8.7 |
| Clock window / ping interval | 12 samples / 15 s | 8.4 |
| Synchronized start lead | `clamp((hostRtt + guestRtt)/2 + 250, 250, 900)` ms | 8.12.2 |
| Hold: trigger / resume buffer / max / min gap | 3 s / 5 s / 30 s / 60 s | 8.12.1 |
| Backstop broadcast | 10 s | 8.5 |
| Stamp trust window | −3 s … +0.5 s | 8.3 |

### 8.15 Acceptance targets

Measured with the simulation (all profiles) and the two-browser harness (profiles 1–3):

| Profile | One-way latency | Jitter | Loss | Guest seek cost | Clock skew |
|---|---|---|---|---|---|
| 1 Local | 5 ms | 2 ms | 0 | 0.2 s | 0 |
| 2 Normal | 150 ms | ±100 ms | 0 | 0.6 s | ±5 s |
| 3 Bad | 300 ms | ±250 ms | 0.5% | 2.5 s | ±9 s |
| 4 Terrible | 600 ms | ±400 ms | 2% | 3 s | ±30 s |

| Metric | Profiles 1–2 | Profile 3 | Profile 4 |
|---|---|---|---|
| Steady-state gap (95th percentile) | ≤ 0.10 s | ≤ 0.15 s | ≤ 0.30 s |
| Gap 5 s after a host seek | ≤ 0.15 s | ≤ 0.30 s | ≤ 0.60 s |
| Gap 2 s after play from pause (synchronized start) | ≤ 0.10 s | ≤ 0.20 s | ≤ 0.50 s |
| Paused frame match within 2 s | ≤ 0.05 s | ≤ 0.10 s | ≤ 0.25 s |
| Host timeline disturbed by sync | never | never | never |
| Extra seeks per hour of steady playback | 0 | ≤ 1 | ≤ 3 |

---

## 9. Subtitles

### 9.1 Behavior

- Every title can have any number of subtitle tracks. Both viewers see the same list and each picks their own (or two at once).
- Adding subtitles takes seconds: upload a file (from a computer or a phone), paste a link, search OpenSubtitles, generate them (section 10), or translate an existing track.
- Garbled Chinese subtitles are a thing of the past: encodings are detected and fixed automatically, and Traditional Chinese tracks get a Simplified version automatically.
- If a subtitle is early or late, anyone can fix it during playback with a slider or by tapping the line being spoken — including subtitles made for a different frame rate, which drift further apart over time.
- Subtitles look good and are large enough to read on a phone, and keep working in iPhone full screen.

### 9.2 Formats

| Format | Accepted | Rendering |
|---|---|---|
| SRT | Upload, link, sidecar, OpenSubtitles | DOM renderer (9.9) |
| WebVTT | Upload, link, HLS subtitle groups, sidecar | DOM renderer |
| ASS / SSA (styled) | Upload, link, embedded, sidecar | ASS renderer; DOM fallback (styles stripped) |
| Embedded text tracks (in MKV/MP4) | Via Jellyfin | Extracted to VTT/ASS, then as above |
| PGS / VobSub (image) | Via Jellyfin | Burned into that viewer's stream only |

### 9.3 Where subtitles come from

| Origin | How | Notes |
|---|---|---|
| Embedded | Jellyfin reports text tracks inside the file | Extracted on demand, cached |
| Sidecar | Files next to the video (`movie.zh.srt`) | Picked up by Jellyfin's scan |
| Upload | CC menu → **Add subtitles** → **Upload a file** | Either viewer; ≤ 5 MB |
| Link | **Paste a subtitle link** | Fetched once by the server under the same safety rules as the link relay (7.5) |
| HLS link | Subtitle groups in a pasted stream | Listed automatically |
| OpenSubtitles | **Search online**, results matched by file hash and title | Free account + API key in `.env`; small daily download limit, shown in the UI |
| Generated | Whisper (section 10) | Marked "Generated" |
| Translated | From any existing track (section 10.3) | Marked "Translated from …" |

### 9.4 Ingest pipeline

Every track, whatever its origin, goes through the same steps on the server:

1. **Size and type check:** ≤ 5 MB; recognized by content, not file name.
2. **Decode to UTF-8.** Check byte-order marks (UTF-8, UTF-16 LE/BE). Then try strict UTF-8. Then detect among GB18030 (a superset of GBK/GB2312), Big5, Shift_JIS, EUC-KR, and Windows-1252, scoring each candidate by how plausible the decoded text is (proportion of common CJK characters, no replacement characters). Tools: `iconv-lite` plus a charset detector, both open source.
3. **Parse and repair:** normalize line endings; remove BOMs and stray control characters; fix negative or overlapping times; drop empty cues; sort by start time; cap cue length at 10 s; preserve `<i>`, `<b>`, `<u>` and line breaks, drop everything else.
4. **Detect language:** proportion of CJK vs Latin characters; Simplified vs Traditional by character frequency; label suggestions such as "中文（简体）", "中文（繁體）", "English".
5. **Bilingual files:** if most cues contain a Chinese line and an English line, offer to **split into two tracks** (then both can be shown as dual subtitles with separate styles).
6. **Simplified conversion:** a Traditional Chinese track automatically gets a derived Simplified track (OpenCC, open source), and the guest's default selects it.
7. **Store:** the normalized file as VTT (and the original ASS when styled) under `data/subtitles/<titleKey>/`, metadata in SQLite.

Upload errors are specific: "This doesn't look like a subtitle file", "This file is empty", "Couldn't read the text encoding — try saving it as UTF-8".

### 9.5 Track identity and sharing

- Tracks belong to the **title**, not the room, so subtitles added once are there next time (and for every episode re-watch).
- Each track records: label, language, origin, who added it, when, shared offset, stretch factor, and status (`processing`, `ready`, `failed`).
- Either viewer can add tracks. Only the person who added a track, or the host, can delete it or change its shared timing.

### 9.6 Timing

Subtitle files are often slightly off. Three tools fix that, all applied at render time (the stored file is untouched):

1. **Offset slider** — shift earlier or later in 0.1 s steps (hold for faster), ±60 s. Shown with the current offset and a **Reset**.
2. **Sync to this line** — the panel lists the cue that should be on screen now plus the next few. Tap the line you are hearing; the offset becomes `now − cue.start`.
3. **Two-point sync** (fixes frame-rate drift, e.g. a 25 fps subtitle on a 23.976 fps video, where the error grows over the movie) — do *Sync to this line* once early in the film and once late; the app solves for offset and stretch: `t' = start × stretch + offset`. The panel says what it did: "Subtitles were drifting; fixed for the whole movie".

**Shared vs personal timing:**

- The **shared** offset and stretch belong to the track (the error is in the file) and apply to both viewers. Changing it shows "Timing updated for both of you".
- A **personal** fine-tune (±2 s) adds on top, for one viewer only (for example, if their device has audio delay through Bluetooth).

**Export:** **Download fixed subtitles** writes an SRT with the timing applied.

### 9.7 Dual subtitles

- The CC menu lets each viewer pick a **second track**. The primary appears at the bottom; the secondary appears above it (or at the top of the picture, a per-viewer choice).
- Each has its own size and style (the secondary defaults to slightly smaller and a softer color).
- Shortcut combinations: when a title has both Chinese and English, the guest's menu offers **中文 + English** as one option.

### 9.8 Styling (per viewer, remembered)

| Setting | Options | Default (phone) | Default (desktop) |
|---|---|---|---|
| Size | S, M, L, XL | L | M |
| Font | Bundled rounded sans with Chinese coverage, or system | Bundled | Bundled |
| Color | White, yellow, pink | White | White |
| Edge | Outline, shadow, none | Outline + soft shadow | Outline + soft shadow |
| Background | None, translucent box (25/50/75%) | None | None |
| Position | Bottom distance; moves up automatically while controls are visible | — | — |

ASS tracks keep their own styling by default; a **Use my style instead** switch applies the viewer's style.

### 9.9 Rendering

- **DOM renderer (default for SRT/VTT):** the app draws cues in an overlay above the video, timed from the video's own position plus offsets, at 4 Hz and on `timeupdate`/`seeked`. Supports line breaks, italic/bold, and basic VTT positioning. Works inside the app's full screen (the overlay is inside the full-screen element).
- **ASS renderer:** libass compiled to WebAssembly (the open-source JASSUB project) in a web worker, drawing to a canvas over the video. Uses the bundled font (and fonts embedded in the file when present). Falls back to the DOM renderer with styles stripped if it fails to start or the device is weak (≤ 3 GB device memory or more than 15% dropped frames).
- **Native text tracks:** every selected track is also attached as a `<track>` (WebVTT, offsets baked in, regenerated when timing changes) with mode `hidden`. When the browser takes the video into its own full-screen player — iPhone full screen, or a Chinese browser's video takeover (section 15) — the app switches the track to `showing` so subtitles still appear, and back when it returns.
- **Bundled font:** a rounded sans-serif with full Simplified and Traditional Chinese coverage, served as subsetted WOFF2 files (Chinese characters split into ranges so only needed pieces download), cached by the service worker.
- **Burned:** image subtitles only (9.2).

### 9.10 Subtitle UI

The CC button opens a panel with three tabs:

- **Tracks:** grouped by language; each row shows label, origin badge ("Embedded", "Uploaded by Guest", "Generated", "Translated"), status (with progress for processing tracks), and a check for the selected one. A second check column selects the secondary track. At the bottom: **Add subtitles** (Upload a file · Paste a link · Search online · Generate · Translate from…).
- **Timing:** offset slider, *Sync to this line*, two-point status, personal fine-tune, export.
- **Style:** the settings in 9.8 with a live preview line.

On a phone the panel is a bottom sheet; on desktop a popover above the CC button.

### 9.11 Acceptance

- A GBK-encoded SRT, a Big5 SRT, a UTF-16 SRT, and a UTF-8-with-BOM SRT all display correctly (fixture tests).
- A 25 fps subtitle on a 23.976 fps video is correct across the whole film after two-point sync (error ≤ 0.1 s at start, middle and end).
- Subtitles appear in iPhone native full screen and in a simulated video takeover.
- Dual subtitles render without overlapping on a 360 × 640 screen.
- Changing a shared offset updates the other viewer's display within 1 s.

---

### 9.10 The subtitle plan: the best combination (0.29)

The guest always prefers Chinese and the host English. Subtitles should simply be there, in the right language, without anyone looking for them. The combination, from cheapest and most exact to most general:

| # | Source | State | Notes |
|---|---|---|---|
| 1 | Text subtitles inside the file (library) | ✅ automatic | Imported the first time a title plays |
| 2 | The stream's own tracks (HLS links) | ✅ automatic | |
| 3 | Links and files given by the host: when adding a stream, for any title later, or in the room by either person | ✅ | `.vtt/.srt/.ass/.ssa/.sub`, any text encoding |
| 4 | **OpenSubtitles.com**, matched by the file's hash first (exact timing), then by title, season and episode | ✅ (D-103) | Server-side, with the host's free API key in `.env` (`OPENSUBTITLES_API_KEY`, optional username and password for a higher download quota). Languages `en`, `zh-cn`, `zh-tw`. Results show the release name, downloads and a ✓ for hash matches. The app container already mounts the library read-only, so the hash (size + 64 KB head + 64 KB tail) can be computed. |
| 5 | **Machine translation** of an English track into Chinese (local LibreTranslate) | ✅ (D-102) | Free, unlimited, private; labelled as machine-translated |
| 6 | Better translation by a local LLM (Qwen2.5-7B-Instruct on the RTX 4060), translating whole scenes with context | ✅ optional (`./enable-ai.sh`, D-104) | Replaces 5 when available; much more natural Chinese |
| 7 | **AI transcription** (faster-whisper large-v3 turbo on the GPU) when there are no subtitles at all, then 6/5 | ✅ optional (`./enable-ai.sh`, D-106) | Any film gets subtitles |

**Automation (✅, D-103).** When a title starts and the guest's rules want Chinese but none exists, the server works down the list by itself: OpenSubtitles Chinese (hash match), then OpenSubtitles English plus translation, then the file's English plus translation, then transcription. The host can turn it off (Settings → Room → "Find Chinese subtitles for your guest automatically"). Each step is shown in the subtitle sheet ("Looking for Chinese subtitles… found on OpenSubtitles").

**Display.** Netflix style by default (0.10). Dual subtitles (Chinese with English below) stay available. Traditional→Simplified conversion is done (OpenCC, D-108); styled ASS (JASSUB, bundled) remains to do.

## 10. Automatic subtitles

### 10.1 Behavior

- On any title without Chinese subtitles, the CC menu offers **Generate Chinese subtitles**. The host can also turn on *Automatically generate for new titles*.
- The job appears with a progress bar ("Listening… 34%", then "Translating… 60%"). The first part becomes usable as soon as it's done, so you can start watching right away; the track fills in as it goes.
- A generated English track is kept too (useful on its own, and as the source for translation).
- If generation is too slow or poor, manual subtitles (section 9) are always available, and generated tracks can be deleted or hidden.

### 10.2 Transcription

- **Engine:** faster-whisper (open source) in the `whisper` container with CUDA. Default model: Whisper *large-v3-turbo* with 8-bit weights (fits alongside other work in 8 GB); *medium* as a faster option. Voice-activity detection on (skips silence and music, the main source of made-up text).
- **Input:** ffmpeg extracts the selected audio track as 16 kHz mono.
- **Output → readable cues:** at most 2 lines and about 42 characters per line for English; 1–7 s per cue; at least 80 ms between cues; splits at sentence punctuation first, then at pauses (word timestamps).
- **Speed:** expected to be several times faster than real time on this GPU; *measure on the host's machine* and record here.

### 10.3 Translation

- **Engine:** Ollama (open source) running a Qwen instruction model in the 7–8B size range, 4-bit quantized (about 5 GB). Qwen is developed by Alibaba and is strong at Chinese. Falls back to LibreTranslate when Ollama isn't installed.
- **Method:** translate in batches of about 30 cues, sending the previous 10 cues as context, asking for a JSON array of exactly the same length. Validate (same count, no empty lines, mostly Chinese characters) and retry once on failure; if it still fails, translate that batch cue-by-cue.
- **Style rules in the prompt:** natural spoken Simplified Chinese; concise (≈ 16 Chinese characters per line, at most 2 lines); keep names consistent using a glossary built from a first pass over the text; keep the original line breaks only where meaningful.
- **Also used for:** translating any existing track (English → Chinese for the guest; Chinese → English for the host).

### 10.4 Jobs and GPU sharing

- One queue for all background work (transcription, translation, preparing files, uploads' post-processing), visible on the status page with progress, logs, cancel and retry.
- The GPU has 8 GB of memory: Whisper and the translation model are never loaded at the same time — transcription finishes and unloads before translation starts.
- Video encoding (NVENC) uses separate hardware and little memory, so jobs may run while watching. If an encode ever fails for lack of memory, the job queue pauses automatically and the status page says so.
- At most one GPU job at a time.

### 10.5 Better chat translation

If Ollama is available, chat messages are translated with it (target: under 1.5 s for short messages). If it hasn't answered in 2 s, LibreTranslate's result is shown instead, so chat never waits.

### 10.6 Quality

- Cues where Whisper's confidence is low are marked; the host can review them in the subtitle editor.
- **Subtitle editor (host, MAY):** tap any cue in the Timing tab to edit its text; edits are saved to the track.

### 10.7 Acceptance

- A 100-minute film gets English and Chinese tracks without manual steps; the first 10 minutes are usable within the time it takes to process them.
- Translated tracks have the same number of cues as their source, every cue non-empty, ≥ 90% Chinese characters.
- With Ollama stopped, translation completes with LibreTranslate and the track is labeled accordingly.

---

## 11. Screen sharing

### 11.1 Behavior

- On the watch page (desktop browsers: Chrome, Edge, Firefox, Safari), the host taps **Share screen**, picks a tab, window or the whole screen, and ticks **Share audio**.
- The guest's player switches to "Host's screen" automatically. Chat, reactions and voice keep working.
- Two presets: **Movie** (smooth motion, 30 fps) and **Sharp text** (15 fps, higher resolution, for reading). The host sees a small preview, the current bitrate, and the guest's delay.
- **Stop sharing** returns both to whatever was playing before (paused where it was).
- Copy-protected sites (Netflix and similar) appear black; that's a restriction of those sites. Capturing system-wide audio works best in Chrome or Edge on Windows; on other browsers, share a tab to include its audio.
- Phones can watch a screen share but can't start one (mobile browsers don't allow screen capture).

### 11.2 Main path: firewall-safe, over HTTPS

1. **Capture:** `getDisplayMedia` with the preset's constraints.
2. **Encode in the browser:** `MediaRecorder`, preferring H.264 + AAC/Opus (MP4 or WebM container depending on what the browser supports), emitting a chunk every 500 ms, at the preset's bitrate (Movie: 3 Mbps; Sharp text: 2.5 Mbps).
3. **Ingest:** the host's browser is on `localhost`, so chunks go straight to the app over a local WebSocket — no upload through Cloudflare for this leg.
4. **Server:** an ffmpeg process reads the chunks, re-encodes with NVENC to H.264 (or copies when it's already H.264), AAC audio, and writes a live HLS playlist with 1-second segments, a 6-segment window, and program date-time tags (so delay can be measured).
5. **Delivery:** the guest plays `/live/<sessionId>/index.m3u8` through the same addresses as any video, with hls.js live settings (target about 3 s behind live).
6. **Delay:** about 3–6 s for the guest. The host sees their own screen live.
7. **Recovery:** if ffmpeg exits, it restarts within 2 s with a discontinuity; the guest's player rides it out. If the host ends the capture (browser's own Stop button), the share ends cleanly for both.

### 11.3 Fast path (optional): WebRTC through Cloudflare Realtime

- Only if Realtime is enabled (free tier, hard cap).
- The host publishes the capture to Cloudflare's media server; the guest receives it over WebRTC, using Cloudflare's relay over TLS on port 443 if UDP is blocked.
- About 1 s of delay; video quality adapts automatically.
- **Automatic fallback:** if no media reaches the guest within 8 s, or the connection fails, the share switches to the main path without the host doing anything.
- Usage is metered and counted against the cap; the status page shows "Realtime: 12 GB of 600 GB this month".

### 11.4 Streaming from OBS or other software

- For high-quality capture of games and desktop apps: the app listens for RTMP on `127.0.0.1:1935` (local only, never through the tunnel), with a per-session stream key shown in the share dialog.
- The stream enters the same pipeline as 11.2 step 4.

**Implemented (0.12):** `lib/live/screenshare.js`, routes `/api/screen/*` and `/live/:id/*`, and the player's Share screen button and sheet (Movie / Sharp text).
- **Ingest.** Chunks are posted over HTTP on localhost, in order, and each recording has a generation number (D-58).
- **Encoding.** ffmpeg uses NVENC when the app container can reach the GPU (probed by a real encode), otherwise libx264 `veryfast`. The app's GPU access is opt-in, because a broken GPU reservation would stop the whole app (D-59).
- **The host's view.** The host sees its own capture directly. The guest plays the live HLS about 3 s behind, with no timeline; its delay is shown on the host's sharing bar.
- **Ending a share.** Stop, the browser's own Stop button, or 15 s without chunks all return the room to the previous title, paused where it was.
- **Recovery.** If ffmpeg dies, a new recording continues the same playlist after a discontinuity (tested: within 5 s).
- **Found in testing:** ffmpeg's `nobuffer` flag discarded the recording's first keyframe, so nothing played until the browser happened to send another. The flag is removed, and analysis is capped at 1 s (D-60).
- **Not built:** the WebRTC fast path (11.3, Phase 9) and RTMP/OBS ingest (11.4).

### 11.5 Acceptance

- A 30-minute screen share with tab audio plays for the guest in the browser test with delay ≤ 6 s and no stalls on the "Normal" network profile.
- Killing the ffmpeg process mid-share recovers within 5 s.
- With Realtime disabled, no Realtime code path is touched.

---

## 12. Talking while watching

### 12.1 Text chat

Kept from 2.0 (bilingual, translated, typing indicator, floating messages over the video in full screen, unread badges), plus:

- **Chinese keyboards:** while a pinyin (or any) input method is composing, Enter does not send. The app listens for `compositionstart`/`compositionend` and the `isComposing` flag, and handles Android keyboards that report key code 229.
- **Nothing is stored** (decision D-07): as in 2.0, messages are relayed between the two of you and never written to disk. A reload starts with an empty chat. Within a session, messages are kept in the page only.
- **Moment links:** each message records the media position when it was sent. A small time label ("1:02:10") under the message jumps there when tapped (for whoever is allowed to seek; for a guest without control it's shown but not tappable).
- **Replies:** swipe or long-press to reply; the reply shows a quote of the original.
- **Photos:** pick a photo; it's resized in the browser to at most 1600 px and about 500 KB and sent over HTTPS. The server keeps it only until both people have left the room (never longer than 24 hours).
- **Seen indicator:** "Seen" under your last message once the other person's chat has been visible since it arrived.
- **Implemented (0.9):** moment links, replies (a reply button on desktop, long-press on phones; tapping the quote scrolls to the original) and Seen. Messages get ids from the server and are relayed, never stored. **Photos (0.13):**
  - They're resized in the browser to at most 1600 px and re-encoded as JPEG, at most about 500 KB. The re-encode also drops metadata such as location.
  - The server recognises them by content and caps them at 2 MB.
  - They're served with signed, room-scoped URLs and follow the same lifecycle as voice messages (D-55).
  - Tapping one opens it full screen.

### 12.2 Voice messages

- **Record:** on a phone, hold the microphone button to record and release to send (slide away to cancel); on a desktop, click to start and click to send. Up to 60 s.
- **Format:** whatever the browser records natively (Opus in WebM on Android and desktop; AAC in MP4 on iPhone), uploaded over HTTPS. Kept only until both people have left the room (never longer than 24 hours), like photos.
- **Playback:** inline with a waveform and duration. While a voice message plays, the movie's volume dips to 30% (ducking) and returns afterwards.
- **Transcript and translation (when Whisper is available):** each voice message is transcribed and translated in the background, and the text appears under it — so the host can read what the guest said in English, and vice versa.
- The first use asks for microphone permission with a short explanation in the viewer's language.
- **Implemented (0.9):** `lib/voice.js`.
  - Clips are recognised by content (WebM, MP4/AAC or Ogg) and capped at 3 MB and about 60 s.
  - They're served with signed, room-scoped URLs.
  - They're deleted 2 minutes after the room empties (so a phone switching networks doesn't lose them), after 24 hours, and on every restart.
  - The movie dips to 30% while a clip plays.
  - There's a progress bar instead of a drawn waveform. Transcripts wait for Phase 7.

### 12.3 Live voice (optional)

- Requires Cloudflare Realtime (the host's home IP is blocked, so a direct peer-to-peer call isn't possible; Cloudflare's relay carries it).
- **Talk** button: tap to toggle the microphone (or hold for push-to-talk). Echo cancellation and noise suppression on. Movie volume ducks to 40% while either person is talking.
- Audio only (about 32 kbps), so usage is tiny: well under 1 GB for 50 hours.
- If Realtime isn't available, the button isn't shown; voice messages remain.

### 12.4 Reactions

Kept from 2.0. Holding the heart sends a burst (up to 8 hearts over 2 s). Reactions also show as small marks on the host's timeline for the session, so you can find "the funny part" later.

### 12.5 Acceptance

- Typing 你好 with a pinyin keyboard and pressing Enter to confirm the characters sends nothing until a separate Enter (browser test with simulated composition events).
- A 30-second voice message recorded on iPhone plays on Android and vice versa (format fixtures).
- After both people leave a room, no chat text, photos or voice messages remain on disk (the test inspects `data/`).

---

## 13. Rooms, library, watchlist, history

### 13.1 The host's sign-in

- The host enters the password once per device; the app keeps them signed in for 90 days (a random session token stored in the browser and sent as a header, so it works across all addresses).
- The status page lists signed-in devices and can sign any of them out.
- Brute-force protection: after 5 wrong passwords from one address in 15 minutes, further attempts are refused for 15 minutes, with a clear message.
- The setup wizard warns if the password is shorter than 10 characters.
- **Implemented (0.8):** `lib/auth.js`. The session token travels in an `X-Host-Session` header; only its SHA-256 is stored. The older password-in-the-request form is still accepted, under the same lockout. A password saved in the browser by 2.0 is exchanged for a session once and then deleted (D-45). Signed-in devices are listed on the start page until the status page exists.

### 13.2 The permanent room ("Our room")

- Created automatically at setup. It never expires and has one guest link: **the link the guest bookmarks**.
- The host can **reset the guest link** (new token) if it ever leaks; the old link then shows "This link was replaced — ask for the new one".
- **Names instead of roles:** each person sets a display name and color in Settings (defaults: "Host" in pink and "Guest" in lilac). Names appear in chat, presence, notices and reactions instead of the words Host/Guest.
- Extra temporary rooms remain possible (for testing or a one-off), with the 2.0 behavior: forgotten after 48 hours empty.
- **Implemented (0.8):** created on the first start (`rooms.kind = 'permanent'`), starts with nothing playing, never swept. Links keep the proven `player.html?room=…&role=…&token=…` form so a bookmark can never break (D-43). `start.sh` prints them from `data/our-room.txt`. A reset remembers the hashes of the last 5 old guest tokens, so the old link is answered with `link_replaced` instead of a generic error. A room always opens, even when its title is gone or still loading (D-41). Colors are not built yet; names are.

### 13.3 Library

**Home** (both viewers; the guest's is read-only with **Request**):

| Row | Contents |
|---|---|
| Continue watching | Titles with saved progress, newest first, with a progress bar |
| Up next | The watchlist (13.4) |
| Recently added | Newest library items |
| Movies, Shows | Full lists, sortable, with search |
| Links | Pasted links (7.5) |

**What the guest can see.** Because the library is the host's Downloads folder, the guest does **not** browse the full library by default. The guest sees only: what's playing, the watchlist, and titles watched together before. The host can turn on *Let the guest browse the library* (host setting), and can **Hide** any title from the guest either way.

**Title page:** poster, title, year, runtime, overview, genres; available subtitle languages as badges (a "中字" badge when Chinese subtitles exist or are being generated); seasons and episodes for shows. Actions (host): **Watch together now**, **Add to watchlist**, **Generate Chinese subtitles**, **Prepare for smooth playback**. Guest: **Request**. The overview comes from Jellyfin in English; a **翻译简介** button translates it for the guest (cached).

**In the watch page:** the host doesn't need to leave the room to change what's playing. A **Library** tab in the sidebar (and a bottom sheet on phones) offers search and the same rows; picking a title starts it for both (13.6).

**Implemented (0.8):**
- **Watch page.** The Library tab has search, Continue watching and everything else, newest first, with posters. The host plays a title or adds it with +; a guest who is allowed to browse requests it.
- **Start page.** Pick a title, then **Watch in our room**.
- **Shows.** Episodes in the Downloads library are grouped by file name (`S01E02`, `1x02`, `EP02`, `第02集`; at least two files), which enables the episode list, next-episode button and autoplay (D-46).
- **Done (0.16):** the room's Library tab is in sections (Recently added, Shows, Films, Links, Prepared videos).
- **Title pages and Hide (implemented 0.11):** a sheet on the watch page. It shows:
  - the poster, year, length and Jellyfin's overview, with **翻译简介** for a Chinese reader (translated via LibreTranslate and cached);
  - subtitle-language badges, including 中字;
  - where you left off;
  - the episodes of a show;
  - actions: for the host, **Watch together now** / **Resume from …**, **From the beginning**, **Add to the watchlist** and **Hide from guest**; for the guest, **Request**.

  Hiding is enforced by the server: hidden titles are left out of the guest's library, show and episode lists, and the guest can't open their pages. The guest can only open pages for what's playing, what you watched together, what's on the watchlist, or everything if browsing is allowed (D-57).

### 13.4 Watchlist and requests

- One shared list per room. Either person can add (the guest's additions are marked "Requested by …" with an optional note).
- The host can reorder (drag on desktop, move buttons on phones), remove, or **Play now**.
- Watched items move to history automatically.
- **Implemented (0.8):** the **Up next** tab (episodes and the watchlist), with a typed request box for both people, because by default the guest can't browse the library to pick from (D-48). Finished titles leave the list. The host's tab shows a badge for new requests. Reordering uses move buttons everywhere; there's no drag yet.

### 13.5 History and continue watching

- For each title watched in the room: last position, percentage, finished flag (at 92% or the credits marker if Jellyfin provides one), last watched time.
- **Continue** resumes both viewers at the last position with a synchronized start.
- For shows: after an episode finishes, the next one is suggested; with *Autoplay next episode* on (host setting), a 10-second countdown starts for both, cancellable by the host.
- **Implemented (0.8):** `lib/history.js`.
  - Position is recorded on every pause, seek and title change, and at least every 10 s while playing.
  - Length comes from the host's player (or Jellyfin).
  - Resume rewinds 3 s for context. Under 30 s, or a finished title, starts from the beginning (D-49).
  - Autoplay is driven by the host's player and relayed to the guest as `upnext`. Any host action cancels it (D-50).

### 13.6 Changing what's playing

1. The host picks a title (library, watchlist, episode list, a link, or **Share screen**).
2. Both players load it, each with its own preferred tracks (7.2). The room is paused at the start (or at the resume position) until both have loaded or 10 s have passed.
3. If the host chose **Watch together now**, playback starts with a synchronized start (8.12.2).
4. Both see a notice with the poster: "Now playing: …".

### 13.7 Acceptance

*Status 0.8:*
- A request reaches the host in 0.05 s in the browser test.
- The link surviving a restart is tested on the real `server.js`. An update and an address change are still to verify on the host.
- Continue is tested at the server level; the "within 1 s after closing both apps" check is still to be written.

- The guest's bookmarked link still works after a server restart, an update, and an address change.
- Requesting a title as the guest makes it appear on the host's watchlist within 1 s.
- **Continue** after closing both apps resumes within 1 s of the saved position.

---

## 14. User interface

### 14.1 Pages

| Page | Who | Purpose |
|---|---|---|
| Start (`/`) | Host: full console; Guest: "Our room" button + library to browse and request | Library, rooms, links, uploads |
| Watch (`/watch?room=…`) | Both | Playback, chat, everything in sections 8–12 |
| Check (`/check`) | Both (meant for the guest) | Diagnostics (6.10) |
| Status (`/status`) | Host | Health of every part (18.3) |
| Settings (sheet, from any page) | Both | Name, color, language, subtitle style, quality cap, data saver; host: room settings |
| Setup (`/setup`) | Host, from the laptop only | First-run wizard (18.2) |

The 2.0 URL `player.html?room=…&role=…&token=…` keeps working and redirects.

### 14.2 Watch page

The 2.0 layout stays (large player, details row, sidebar on desktop; player pinned on top on phones; immersive player sideways and in full screen), with these additions:

- **Sidebar tabs:** Chat · Up next (watchlist + episodes) · Library (both; the guest's shows only titles watched together unless browsing is allowed). *Implemented 0.8.*
- **Controls, left to right:** play/pause · back 10 · forward 10 · next episode · volume · time · *(spacer)* · sync chip · quality badge · reactions · voice · CC · share screen (host, desktop) · settings · theater · full screen.
- **Phones:** less-used controls move into the settings sheet (quality, stats, share). Double-tap the sides to skip 10 s. Swipe up on the details area to expand chat.
- **Details row:** title and episode line; the "together" orbs with both names; subtitle chips for quick switching (primary only); host switches for guest control and *Wait for each other*.

### 14.3 States and messages

Every state has a designed screen or notice in both languages. Messages say what happened and what to do; they never apologize and are never vague.

| State | Where | Message (English) | Action |
|---|---|---|---|
| Joining | Player cover | Joining the room… | — |
| No address reachable | Full screen | Can't reach the server. Check your connection — the host's computer may be off. | Try again (auto every 15 s) |
| Host not here (guest) | Player cover | {Host} isn't here yet. You'll start automatically when they press play. | — |
| Nothing playing | Player | Nothing's playing yet. {Host} will pick something. (Host: "Pick something to watch" + Library) | Library (host) |
| Autoplay blocked | Player | Tap to start watching. You'll jump straight to where {Host} is. | Big play button |
| Started muted | Pill | Tap for sound | Unmute |
| Host buffering | OSD | {Host}'s video is loading — waiting | — |
| Waiting for each other | OSD | Waiting for {Guest}'s video to load… | Host: Don't wait |
| Media blocked by network | Player | Video can't get through right now. {Broadcast mode offer if available} | Try broadcast mode / Retry |
| Link expired | Player | This link stopped working. | Host: Paste a new link |
| Library offline | Library | The library is offline. Links, prepared videos and screen sharing still work. | Host: Open status |
| Subtitles processing | CC menu | Generating… 34% | — |
| Opened elsewhere | Player cover | This room is open in another tab or device. | Use it here |
| Guest link replaced | Full screen | This link was replaced. Ask {Host} for the new one. | — |
| Update available | Toast | Baby Streams was updated. | Reload |

### 14.4 Controls and gestures

| Input | Action |
|---|---|
| Tap video (phone) | Show/hide controls |
| Double-tap left/right third | Back/forward 10 s (if allowed to control) |
| Click video (desktop) | Play/pause (or pause for me) |
| Double-click | Full screen |
| `k` / space | Play/pause |
| `j` / `l` | −10 s / +10 s |
| ← / → | −5 s / +5 s |
| ↑ / ↓ | Volume |
| `f` / `t` / `m` | Full screen / theater / mute |
| `c` | Subtitles menu |
| `/` | Focus chat |
| `i` | Stats overlay |
| `n` | Next episode (host) |
| Lock screen, headset buttons | Play/pause/skip via Media Session |

### 14.5 Visual design

The 2.0 system stays: plum night `#15101A`, surfaces `#1F1624`/`#2A1C32`/`#33223D`, hairline `#3C2846`, blush text `#F7EDF3`, lavender secondary `#B49AC0`, bubblegum `#FF6FA3` for the host, lilac `#C9A3F0` for the guest, mint/honey/coral for good/warning/error; rounded system type on a 1.2 scale from 14 px; radii 8/12/16/22 px; the sparkle mark; the two-orb "together" motif as the one expressive element. New components (bottom sheets, library rows, title page, subtitle panels, recorder, status cards) MUST use the same tokens. Posters get a 12 px radius and a subtle inner border.

On weak devices (≤ 3 GB device memory or `prefers-reduced-transparency`), translucent blur effects are replaced by solid surfaces.

### 14.6 Accessibility

- Text contrast meets WCAG 2.2 AA; focus is always visible for keyboard users; every control has a label in the viewer's language; the timeline is an ARIA slider; announcements (OSD) use a polite live region.
- Reduced motion: no floating reactions animation (a static flash instead), no orb breathing.
- Subtitles default to large on phones.

### 14.7 Languages

- English and Simplified Chinese are complete for every string (including new ones). Traditional Chinese MAY be generated with OpenCC.
- Each viewer's language is independent; defaults: host English, guest Chinese.
- Layouts are checked in both languages (English is usually longer; Chinese needs more line height).

### 14.8 Installing to the home screen

- A complete web app manifest with **PNG icons** (192 px, 512 px, maskable) and an `apple-touch-icon` (180 px). iOS ignores SVG icons for home-screen apps, which is why 2.0's SVG-only icon isn't enough.
- Launches full screen (`display: standalone`), any orientation, theme color matching the app.
- A bilingual **How to add to your home screen** guide with steps for Safari, Chrome, Xiaomi, Huawei, OPPO/vivo browsers, and WeChat ("open in browser first"). Offered once to the guest after their first watch session.

### 14.9 Notifications

- Web push depends on Google's servers for Chrome and most Android browsers, which are unreachable from China, so **there are no push notifications for the guest**.
- The host (in the US) MAY enable push notifications for "Guest joined" and "New request".
- Inside the app, a tab title badge ("(2) Baby Streams") and a short sound (off by default) signal new messages when the tab isn't focused.

---

## 15. Devices and browsers

### 15.1 Support tiers

| Tier | Meaning | Platforms |
|---|---|---|
| 1 — must work fully | Tested before every release | **The guest's setup: WeChat's in-app browser and the Huawei Browser (with its home-screen app) on a Huawei phone — HarmonyOS 2–4 and HarmonyOS NEXT**; the Xiaomi browser; iPhone Safari (iOS 16+) and home-screen app; Android Chrome (current and two prior versions); Xiaomi/Redmi browser (HyperOS/MIUI); Huawei Browser (EMUI/HarmonyOS); desktop Chrome and Edge (host) |
| 2 — must work, minor gaps allowed | Tested via `/check` on the guest's device and emulation | QQ in-app browser (no in-page full screen); UC Browser; QQ Browser; OPPO/OnePlus (HeyTap) and vivo browsers; Samsung Internet; HarmonyOS NEXT; Firefox; desktop Safari |
| 3 — best effort | | Older Android WebViews, older iOS |

### 15.2 Known quirks and how the app handles them

| Platform | Quirk | Handling |
|---|---|---|
| iPhone Safari | Only the video itself can go full screen (`webkitEnterFullscreen`), using Apple's player | Native text tracks for subtitles (9.9); sync keeps running on the element; native controls detected (8.7) |
| iPhone Safari | No MediaSource before iOS 17.1 | Native HLS (E2) is the default on iOS |
| iPhone Safari | Autoplay only muted and inline | `playsinline` + muted fallback + Tap for sound |
| iPhone Safari | Website storage may be cleared after weeks unused | Home-screen install encouraged; spare links on the host's page |
| iPhone Safari | Video pauses when the phone locks | Media Session shows controls; on unlock the app re-syncs (8.9) |
| Android Chrome | — | Reference behavior: element full screen with orientation lock, wake lock, MediaSource |
| Tencent X5/XWeb (WeChat, QQ, QQ Browser) | Replaces in-page video with its own player; in-page full screen unreliable | Attributes `x5-playsinline`, `x5-video-player-type="h5-page"`, `x5-video-player-fullscreen="false"`, `webkit-playsinline`; MP4 engine (E3) by default; detect takeover and use native tracks for subtitles; "Open in browser" banner |
| UC Browser | May take over video with its own player | Same detection and native-track subtitles; `/check` result recommends another browser if sync controls are lost |
| Xiaomi browser | Floating/"small window" video features can take over playback | Inline attributes; takeover detection; `/check` recommends Chrome if needed |
| Huawei / HarmonyOS | No Google services (we use none) | Treated like Chrome; verify with `/check` |
| OPPO / vivo / Xiaomi / Huawei (power saving) | Background tabs killed quickly | Fast reconnect and re-sync on return; wake lock while playing |
| Any Android with an on-screen keyboard | Pinyin composition; key code 229 | 12.1 |
| Older WebViews | Unreliable MediaSource | Fallback ladder to E3 |
| All | `100dvh` support varies; notches | Measured viewport height variable (2.0) and safe-area padding |

**Codecs for the guest are always H.264 (High profile, level ≤ 4.1) + AAC-LC stereo** — the combination every phone can decode in hardware. HEVC and AV1 are never sent to the guest.

### 15.3 Detection

The app detects the engine from the user agent (MicroMessenger, MQQBrowser, TBS/XWEB, UCBrowser, MiuiBrowser/XiaoMi, HuaweiBrowser, HeyTapBrowser, VivoBrowser, SamsungBrowser, ArkWeb) and from features. Detection only chooses defaults; no browser is ever refused. The device's verified engine (6.10) overrides the defaults.

### 15.4 Verification

- Automated: layout tests at 360×640, 390×844, 412×915 and their landscape forms in Chromium and WebKit (Playwright), in both languages.
- On real devices: the guest runs `/check` once per phone or browser; the report is the record. The checklist in Appendix D is run before each release on whatever real devices are available (at minimum the host's own phone and the guest's).

### 15.5 The guest's primary setup: Huawei phone, WeChat first

The guest's phone is a Huawei. Which kind matters, and the first `/check` report will say:

| | HarmonyOS 2–4 (2021–2024 phones, and older ones updated) | HarmonyOS NEXT / HarmonyOS 5+ ("纯血鸿蒙") |
|---|---|---|
| Runs Android apps | Yes (Android underneath) | No |
| Built-in browser | Huawei Browser (华为浏览器), Chromium-based | Huawei Browser on **ArkWeb**, Huawei's Chromium-based engine |
| WeChat's web pages | Tencent XWeb (like other Android phones) | ArkWeb (WeChat is a native HarmonyOS app) |
| User agent | contains `HarmonyOS` **and** `Android` | contains `OpenHarmony` and `ArkWeb`; the browser may send another platform's identifier on some sites, so `OpenHarmony` is checked first (Huawei's own guidance) |
| Google services | Usually absent | Absent |

Neither lacks anything the app needs (it uses no Google services). The playback engine follows from the table: hls.js on MediaSource for the Huawei Browser on both versions and for WeChat on NEXT; the MP4-first default for WeChat on HarmonyOS 2–4 (Tencent XWeb).

**Goal:** WeChat is only the doorway. The real experience is the app installed from the Huawei Browser's home-screen shortcut.

1. **First contact in WeChat.** The guest taps the link in a WeChat chat. If WeChat shows its warning page, the copy-as-text message (6.6) tells them what to do. If it opens, the room MUST work inside WeChat for watching and chat.
2. **Move to the browser.** A Chinese banner shows how: tap **•••** in WeChat's top-right corner, then **在浏览器中打开**.
3. **Install.** In the Huawei Browser, a one-time guide (shown during a real break, D-21) explains adding the app to the home screen (menu → 添加到桌面). Whether HarmonyOS NEXT's browser offers this for web apps is to be confirmed by the guest; `/check` reports whether the offline app shell installed.
4. **Check both.** The guest runs `/check` once in WeChat and once in the Huawei Browser. The reports show the engine (ArkWeb or XWeb, with version), HarmonyOS version, and which playback engine works; this section is updated with the facts.

**Huawei-browser specifics to handle:**

- *Video takeover:* the Huawei Browser has its own video overlay/floating-window features. Treated like the Xiaomi browser: inline attributes, takeover detection, native-track subtitles (9.9).
- *Background suspension:* HarmonyOS suspends background web pages aggressively; reconnect and re-sync on return (8.9) covers it.
- *Autoplay:* expect sound to require a tap; muted start with **Tap for sound** is the normal path.

**Xiaomi** (the earlier assumption) stays in tier 1 support, since the work for it is done and costs nothing to keep.

---

## 16. Security and privacy

### 16.1 What we protect against

| Threat | Control |
|---|---|
| Someone finds the site | Nothing works without a room token, a host session, or a signed media URL |
| Guessing tokens | 192-bit random tokens; constant-time comparison |
| Leaked guest link | Reset guest link (13.2) |
| Password guessing | Rate limiting and lockout (13.1) |
| Server-side request forgery through the link relay | Rules in 7.5 |
| Using the server as a proxy | 6.9 |
| Malicious uploads | Size limits; content sniffing; stored outside the web root; ffprobe/ffmpeg run with time and memory limits |
| Script injection through chat, subtitles, titles, names | Text only, inserted with DOM text APIs; subtitle tags rebuilt from a whitelist; strict Content Security Policy |
| Cross-site requests | Token headers (not cookies) for host actions; CORS limited to our addresses |
| Exposure of internal services | Only the app is reachable through the tunnels; the setup wizard is refused for any request that came through a tunnel (detected by Cloudflare's headers) |

### 16.2 Content Security Policy

`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: <our addresses>; connect-src 'self' <our addresses> wss:; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`

`'wasm-unsafe-eval'` is needed only for the ASS subtitle renderer.

### 16.3 Signed media URLs

- `sig = HMAC-SHA256(MEDIA_SIGNING_KEY, path | roomId | viewerRole | expiresAt)`, base64url, compared in constant time.
- Playlists and stream URLs expire after 6 hours and are renewed over the socket; segment URLs inside rewritten playlists carry the same signature.
- Signatures are scoped to one room and one viewer, so a copied segment URL is useless elsewhere and stops working after expiry.

### 16.4 Privacy

- Everything stays on the host's computer: no analytics, no third-party scripts.
- Chat text is never stored (D-07). Photos and voice messages are kept only until both people have left the room, and never longer than 24 hours (12.1–12.2).
- Logs never contain message text, tokens, or passwords.
- Traffic is encrypted between each viewer and Cloudflare and between Cloudflare and the host; Cloudflare itself terminates TLS (a known property of using its tunnels).

### 16.5 Secrets

`.env` is never committed; the setup wizard generates `MEDIA_SIGNING_KEY` and the room tokens; the status page warns about a weak host password or a missing signing key.

---

## 17. Performance budgets

| Item | Budget |
|---|---|
| App shell, compressed (excluding font and ASS renderer) | ≤ 600 KB |
| Reopen from the installed app to interactive | ≤ 1 s |
| Time to first frame (guest, Normal profile): prepared / Jellyfin remux / Jellyfin transcode / relayed link | ≤ 3 s / ≤ 6 s / ≤ 10 s / ≤ 8 s |
| Seek: prepared / transcode | ≤ 1 s / ≤ 3 s |
| UI on a mid-range phone | 60 fps for scrolling, menus and the timeline |
| Guest CPU during playback | ≤ 30% of one core on a mid-range phone (excluding video decoding) |
| Memory: app / Jellyfin / Ollama (loaded) | ≤ 200 MB / ≤ 700 MB / ≈ 6 GB (only while translating) |
| Timers while the page is hidden | Only the socket, the 15 s clock ping, and the follow controller at 1 Hz |

---

## 18. Operations

### 18.1 Starting and stopping

- `./start.sh` and `./stop.sh` (from a WSL2 shell) remain the primary way, as the host prefers scripts.
- `start.sh` waits until every enabled service is healthy, then prints the local address, the permanent guest link, and any problems. *(Implemented 0.8: it waits for `/api/health`, then prints the links from `data/our-room.txt`; the app container also has a Docker health check.)*
- A Windows desktop shortcut and "start when I sign in" are optional extras (the host has said scripts are fine).
- The host watches on the server laptop, which stays plugged in and awake during sessions, so a keep-awake helper is low priority. The status page still warns if Windows is set to sleep while plugged in.

### 18.2 Setup wizard

`./setup.sh` stays for the basics (password, tunnel mode). A browser-based wizard at `http://localhost:3000/setup` (refused from any tunnel address) adds:

1. **Addresses:** step-by-step, with screenshots, for getting a free DigitalPlat domain and an EU.org domain, adding them to a free Cloudflare account (no payment method), creating a named tunnel, and pasting its token. Then it turns off HTTP/3 and 0-RTT for each zone (instructions; the API can't be used without extra permissions) and verifies each hostname from the server.
2. **Library:** choose folders; the wizard mounts them, runs Jellyfin's first-time setup through its API, creates the `babystreams` user and API key, enables NVENC, and runs a test transcode.
3. **Optional parts:** Ollama (shows the download size, about 5 GB), Whisper (about 1.5 GB), OpenSubtitles account, Cloudflare Realtime (with the note about payment methods and the cap).
4. **The room:** names, colors, the permanent guest link with Copy/Share for each address.

### 18.3 Status page

Cards, each green/amber/red with a one-line explanation:

- **Addresses:** each address's state from the server, and when the guest last connected through it.
- **Guest:** connected or not, device, browser, playback engine, last `/check` report.
- **Library:** Jellyfin state, last scan, active transcodes.
- **GPU:** encoder sessions, memory use, temperature (from `nvidia-smi` in a container).
- **Jobs:** queue with progress.
- **Usage:** Realtime and relay data this month against caps.
- **Storage:** free disk space; sizes of caches, subtitles and backups.
- **Recent problems:** last 50 warnings and errors, in plain language.
- **Copy debug report:** versions, settings (without secrets), recent errors.
- **Implemented (0.11):** `/status.html` (host, linked from the start page) and `/api/status`, built by `lib/status.js`. It refreshes every 5 s.
  - **Cards:** Addresses (including when and through which address the guest last connected); Guest (live player state, quality, gap, round trip, latest device check); Library; Storage (free space and the sizes of the database, subtitles, voice and backups); Rooms and sign-in (a missing or short password); Recent problems (the last 50 warnings and errors, captured from the log); Versions.
  - **Library card.** It reads Jellyfin's own encoding setting and its active conversions, so it shows whether the GPU is really converting (NVENC) or Jellyfin fell back to the CPU.
  - **Secrets.** Token-like strings are masked in problems and in the debug report, and no token or password is ever included (tested).
  - **Not built yet:** the GPU card (`nvidia-smi` isn't available inside the app container; the Library card covers whether NVENC is used) and the Jobs and Usage cards (nothing to show until those features exist).

### 18.4 Logs

- Docker log rotation for every service (`max-size: 10m`, `max-file: 3`).
- The quick tunnel's log file grows forever (fact 2.6.3); the app truncates it when it exceeds 5 MB, which is safe because cloudflared appends. The shared volume becomes writable for the app for this reason. *(Both implemented 0.8.)*

### 18.5 Backups

Nightly online backup of the database and the subtitles directory to `data/backups/` (14 days kept). Restoring is a documented two-step procedure. *(0.8: the database is backed up; the subtitles folder isn't yet. Restoring is described in the README.)*

### 18.6 Updates

`./update.sh` replaces the code, rebuilds, migrates the database, and keeps `data/`, `.env`, and media. The installed app on phones picks up the new version on its next launch (6.3).

### 18.7 Housekeeping

Transcode cache cleanup (Jellyfin), relay cache size limit, voice/photo expiry, finished job logs after 30 days, upload leftovers after 24 hours.

### 18.8 What happens when things fail

| Failure | Automatic response | What people see |
|---|---|---|
| One address blocked or down | Clients fail over | Nothing (status page notes it) |
| Quick tunnel restarts | New address published to clients | Nothing |
| All addresses down | Clients retry every 15 s | Guest: "Can't reach the server"; host: status page |
| Jellyfin down | Library hidden; other sources work | "Library offline" |
| A transcode fails | Retry once; then software encoding for that session | Brief buffering |
| GPU unavailable | Software encoding at lower quality; jobs paused | Status page warning |
| Ollama or Whisper down | Fallbacks (LibreTranslate; manual subtitles) | Labels show the fallback |
| Cloudflare interferes with video | `media_blocked` reported; broadcast mode offered if enabled | Message with options (14.3) |
| Realtime cap reached | Realtime disabled until next month | Fast paths fall back silently |
| Disk nearly full | Uploads and prepare jobs refused; caches trimmed | Status page warning |
| Server restart | Rooms restored paused; clients reconnect | "Back online" |

---

## 19. Testing strategy

| Layer | What | Tooling | When |
|---|---|---|---|
| Unit | Room state machine, signing, relay URL rules (SSRF), playlist rewriting, subtitle parsing/encoding/timing math, OpenCC conversion, ABR decisions, address failover logic, IME handling | `node --test` | Every change |
| Simulation | Full sync loop with network profiles 1–4 (8.15), live sources, holds, synchronized start, adaptive threshold, track reloads | `tests/sync-sim.test.js` (extended) | Every change to sync |
| Browser end-to-end | Two real browser instances against the real `lib/` code via the harness; HLS via hls.js with ffmpeg-generated streams; MP4; native HLS in WebKit; failover by blocking an address; muted autoplay; subtitles in all renderers; chat with simulated pinyin composition; screen share with a synthetic capture stream | Playwright (Chromium + WebKit), `tests/e2e/` | Before each phase is called done |
| Provider contract | Jellyfin adapter against recorded API responses (fixtures captured from the host's real Jellyfin once it's running) | `node --test` | When the adapter changes or Jellyfin is upgraded |
| Layout | All pages at phone/tablet/desktop sizes, both languages, screenshots reviewed | Playwright screenshots | Each UI change |
| On the host's machine | GPU transcoding in Jellyfin, Whisper, Ollama, real tunnels, real media | Checklists per phase (section 20) | Each phase |
| On the guest's phone | `/check` report, plus Appendix D | Built-in diagnostics | Each phase that touches playback |

The build sandbox cannot install npm packages from the internet, run Docker, reach Cloudflare or China, or use a GPU. Tests that need those are written to run on the host's machine (`npm run test:host`) and their results are recorded in the change log.

---

## 20. Roadmap

### 20.0 Audit and next steps (0.20, 2026-10-24)

This section replaces the phase list below as the working plan; the phases stay as the record of the original design.

#### What the audit checked and fixed

- **Stale code after updates (fixed, D-84).** The service worker served scripts and styles from its cache first and refreshed them in the background, and its cache version hadn't changed for several releases. So after an update, pages ran the previous version's code against the new server and new HTML. Code is now network-first (cache only when offline), and the server stamps the cache version from the app's own files.
- **Unbounded maps (fixed).** The per-title duration and history throttle maps are now capped.
- **Translation was invisible (fixed).** The status page gains a Chat translation card: ready, still loading models, or not answering.
- **Tunnel address on update (checked).** `start.sh` and `update.sh` use `up -d --build`, which leaves an unchanged `cloudflared-quick` running. So an update keeps the guest's link working; only `stop.sh`, a Docker restart or a reboot gives a new address. Stated in the README.

#### Risk register (unverified on real hardware)

| # | Risk | Why it matters | How it gets verified |
|---|---|---|---|
| R1 | hls.js through Managed Media Source on iOS 17.1+ (D-79): full screen and AirPlay behave differently from the native player | The guest's or host's iPhone | On an iPhone: play, go full screen, rotate; stats should say `hls.js (managed)` |
| R2 | Screen share playback on a real guest (D-81) | Not playable in the sandbox (no H.264) | The sharing bar should say "is watching" |
| R3 | Jellyfin 12 against the real API: MaxHeight/MaxWidth (D-80), BreakOnNonKeyFrames per engine (D-79) | Built against documentation and a fake | Status → Library → "Converting now" shows the size and GPU use |
| R4 | NVENC inside WSL2 for Jellyfin | CPU fallback is slower and hotter | Status → Library: "Hardware conversion: nvenc" |
| R5 | Sync smoothness on real phones | The sandbox has one CPU core, so browser measurements vary widely | Guest stats: speed changes and stalls per minute |
| R6 | The quick tunnel's address changes on reboot | The guest's saved link stops working | Design work: 20.0.3 item 2 |

#### Ideas, by value to the two of you

1. **Automatic Chinese subtitles (Phase 7).** faster-whisper on the RTX 4060 (large-v3, many times faster than real time), then translation by a local model (Qwen2.5-7B-Instruct, quantised, fits 8 GB) with LibreTranslate as the fallback. Any film gets Chinese subtitles even when none exist. Runs as a queued job with progress on the status page; results become normal subtitle tracks.
2. **A permanent address, cheaply.** A named Cloudflare tunnel on a low-cost domain (a few dollars a year), set up by a guided `./setup.sh` option. The guest's link and home-screen icon then never change; "Add to home screen" comes back (D-76).
3. **Plan a time.** "Watch Saturday 21:00 Beijing", shown to each person in their own time (the US–China difference is 12–13 hours), with a countdown in Our room. No push notifications (Google's push service is blocked in China); the room page shows it.
4. **A quick connection probe for Auto quality.** *Done in 0.20:* a 1.5 MB download right after joining measures the real throughput. Auto steps down at once if the link can't carry the starting level (only downwards, never over a quality picked by hand), and the result seeds the next session's starting level.
5. **Watched together.** A dated list of everything you've watched, from the history table, with reactions-per-minute highlights. Cheap, and personal.
6. **Show artwork.** Generated tiles for shows (title initials on a colour from the title) instead of a generic icon, because Jellyfin can't match loose episode files online.
7. **Simplified/Traditional conversion and ASS styling for subtitles (9).** OpenCC tables and JASSUB, bundled at image build (no CDN).
8. **Seamless switching (8.8).** A hidden second video element, so quality changes don't pause.
9. **Real-time screen sharing over WebRTC (11.3).** Sub-second delay and the browser's own adaptive video, instead of record → re-encode → HLS (several seconds behind, compressed twice). This is the real fix if screen sharing turns out to matter; it needs a TURN relay reachable from China.
10. **Talk while watching (Phase 9).** A small video or voice call overlay over WebRTC with a TURN relay; Cloudflare Realtime is the candidate.
10. **Picture-in-picture for the guest,** to chat on the phone while the film keeps playing in a corner.
11. **Skip intros and recaps** for shows, if a Jellyfin 12 intro-detection plugin is available.
12. **Browser uploads (7.7).** Lowest priority: the host's files are already on the laptop.

#### The ordered plan (updated 0.53)

Part 22, in its build order (22.12):

1. M1 the modes shell;
2. M2 the radio catalogue builder;
3. M3 YouTube in Cinema;
4. M4 Music;
5. M5 radio's screens and tuner;
6. M6 lyrics;
7. M7 Karaoke core;
8. M8 the karaoke show;
9. M9 polish on real devices.

### 20.1 The original phases (record)

Each phase ends in a working, releasable product. Acceptance criteria refer to the sections above.

### Phase 1 — Foundations

- Node 24 base image; SQLite storage with migration from `rooms.json` (5.4).
- Player media engine with the fallback ladder (E1–E4) and bundled hls.js (7.3); track model (7.2).
- Signed media URLs (16.3).
- Service worker app shell; client address book and failover logic (6.3–6.4).
- Chinese-browser compatibility layer and detection (15.2–15.3), starting with **WeChat's in-app browser and the Huawei Browser** (15.5; the guest's phone was first thought to be a Xiaomi), including the open-in-browser banner, the install guide, and copy-as-text links.
- `/check` diagnostics page with reporting to the host (6.10).
- Sync improvements: synchronized start (8.12.2), adaptive hard threshold (8.6), clock outlier rejection (8.4), stats overlay (8.12.4).
- Chat: IME fix and moment links (12.1); chat stays unstored. Display names and colors (13.2).
- Manifest with PNG icons; install guide (14.8).
- **Acceptance:** all 2.0 tests still pass; new invariants tests pass; failover test passes (6.11); `/check` runs on the guest's phone **both in WeChat and in the installed Huawei Browser app**, and both reports reach the host.

### Phase 2 — Permanent addresses

- Named tunnel serving A1 and A2; quick tunnel as A3; address discovery and push (6.2, 6.5).
- Cloudflare settings guide; HTTP/3 off (6.7).
- Status page, first version (18.3).
- **Acceptance:** the guest connects through A1 from China; with A1 deliberately removed from the tunnel, the guest's installed app moves to A2 without a new link.

### Phase 3 — Links and subtitles

- Add a link: probing, relay with all safety rules, direct mode, shared segment cache, link refresh (7.5).
- Live sync (8.10).
- Subtitle ingest pipeline, track storage, timing tools, dual subtitles, styling, DOM/ASS/native renderers, bundled font (section 9).
- **Acceptance:** 9.11 and the link-relay unit tests; a pasted HLS stream with an uploaded GBK subtitle plays in sync on the guest's phone.

### Phase 4 — Jellyfin

- Jellyfin service with NVENC on WSL2; automated first-time setup (7.4, 18.2).
- Jellyfin provider, playback sessions, playlist proxy, subtitle extraction, PGS burn.
- Own adaptive quality for transcodes (7.8); seamless switching (8.8).
- **Acceptance:** a 4K HEVC MKV with DTS audio and PGS subtitles plays on the guest's phone within 10 s, in sync, with Chinese text subtitles switchable instantly.

### Phase 5 — Our room and the library

- Permanent room, guest link reset, sign-in sessions (13.1–13.2).
- Library home, title pages, in-room library, watchlist and requests, history and continue watching, autoplay next (13.3–13.6).
- Uploads (7.7).
- **Acceptance:** 13.7.
- **Status (0.8):** everything above except title pages, Hide, uploads and colors. Moved here from Phase 1 and done: SQLite storage with migration (D-19, D-44). Also done: framework-free HTTP (D-42), log rotation, quick-tunnel log trimming, nightly backups (from Phase 10), and links printed by `start.sh`.

### Phase 6 — Screen sharing and voice messages

- HTTPS screen share pipeline with presets; OBS ingest (11.2, 11.4).
- Voice messages, with transcripts once Phase 7 lands (12.2).
- **Acceptance:** 11.5 and 12.5.

### Phase 7 — Automatic subtitles

- Whisper worker, Ollama translation, job queue, GPU sharing rules, chat translation upgrade (section 10).
- **Acceptance:** 10.7, with measured speed recorded in 10.2.

### Phase 8 — Quality for China

- Prepared pipeline produces HLS packages (7.6).
- *Wait for each other* (8.12.1); peak-hour start level (7.8).
- **Acceptance:** two weeks of real evenings with no unrecovered stalls reported, or the reasons recorded.

### Phase 9 — Optional Cloudflare Realtime

- Only if no payment method is required. Fast screen share, live voice, broadcast mode, usage meter and cap (11.3, 12.3, 8.11).
- **Acceptance:** cap enforcement test (a simulated meter at the cap disables every Realtime path).

### Phase 10 — Day-to-day polish

- Web setup wizard, `update.sh`, backups, log rotation, quick-tunnel log trimming, keep-awake helper (18).
- **Acceptance:** a fresh machine goes from download to watching with only the wizard, and a full update keeps every room, subtitle and setting.

---

## 21. Risks, open questions, decisions

### 21.1 Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Cloudflare restricts video through the tunnel | Medium | High | Bitrate cap, no caching, detection, broadcast mode fallback (6.8, 8.11) |
| R2 | A free domain is blocked in China or breaks | Medium | Medium | Two domains from different providers + quick tunnel + installed app failover (6.2–6.4) |
| R3 | The guest's browser takes over video and breaks sync or subtitles | High (WeChat and the Xiaomi browser both do this) | High | Inline attributes, native tracks, MP4 engine, `/check`, recommend another browser (15.2) |
| R4 | Jellyfin can't use NVENC inside WSL2 | Medium | Medium | Same library mount as our own container (fact 2.6.1); software transcoding at lower quality as fallback |
| R5 | Seeks during live transcoding are slow over the China link | High | Low–Medium | Seek-cost learning, adaptive threshold, seamless switching, "Prepare for smooth playback" |
| R6 | 8 GB of GPU memory isn't enough for everything at once | Medium | Low | Sequential jobs, automatic pause (10.4) |
| R7 | iOS clears the installed app's storage | Low | Medium | Spare links on the host's page; home-screen install |
| R8 | The laptop sleeps or the lid closes, taking the server offline | Low (the host watches on it, plugged in and awake) | High | Status page warns about sleep settings; keep-awake helper is optional (Phase 10) |
| R9 | The host's home upload speed limits quality | Medium | Medium | Measure at setup; set `MAX_GUEST_BITRATE_KBPS` from it |
| R10 | Evening congestion between China and Cloudflare | High | Medium | Adaptive quality, large buffers, peak-hour start level (7.8) |
| R11 | Jellyfin's API changes in an update | Low | Medium | One adapter file, contract tests with fixtures, pinned Jellyfin version |
| R12 | Cloudflare Realtime requires a payment method | Unknown | Low | Realtime stays off; every Realtime feature has an HTTPS equivalent |
| R13 | OpenSubtitles free limits are too small | Medium | Low | Upload, link, generation remain |
| R14 | Pasted links to content the host has no right to | — | — | Host-only feature with a plain reminder (7.5); not something the app can or should police beyond that |
| R15 | WeChat warns about or blocks the free domain when the link is tapped in a chat | High | Medium | Copy-as-text links; guide to open in the browser; installed home-screen app bypasses WeChat (6.6, 15.5) |
| R16 | Unfinished downloads or private files show up in the library | Medium | Medium | Partial-file filtering; guest doesn't browse the library by default; Hide per title (7.4, 13.3) |

### 21.2 Open questions

| # | Question | Why it matters | Status |
|---|---|---|---|
| Q1 | What phone (brand, model) and browser does the guest use? Do they open links in WeChat? | Order of compatibility work (Phase 1) | Answered 2026-10-23: a Huawei phone (corrected from Xiaomi), probably via WeChat; model and HarmonyOS version still to come from `/check` → D-14, D-27 |
| Q2 | Does enabling Cloudflare Realtime require a payment method? | Whether Phase 9 happens | Deferred: the host is staying on the quick tunnel for now (D-18) |
| Q3 | Where does the host keep media (folders/drives)? | Jellyfin mounts (Phase 4) | Answered 2026-10-23: the Downloads folder → D-15 |
| Q4 | Keep chat history? | Changes 2.0's "never stored" | Answered 2026-10-23: no, never store chat → D-07 |
| Q5 | What display names and colors should the two people have? | Defaults in Phase 1 | Answered 2026-10-23: each person edits their own name at any time → D-17 |
| Q6 | What is the host's home upload speed? | Guest bitrate ceiling | Deferred: the host is staying on the quick tunnel for now (D-18) |
| Q7 | Is the laptop usually plugged in and awake during watch sessions? | R8 | Answered 2026-10-23: yes; the host watches on it → D-16 |
| Q8 | Preferred names for the two free domains? | Phase 2 | Deferred: the host is staying on the quick tunnel for now (D-18) |

### 21.3 Decision log

| # | Date | Decision | Reason |
|---|---|---|---|
| D-01 | 2026-10 | The host is the single source of truth; the host is never corrected by sync | Root cause of 2.0's "jumps back" bug was the host being corrected by stale server state |
| D-02 | 2026-10 | All traffic, including video, goes through Cloudflare | The host's home IP is blocked from China; the tunnel played smoothly in practice |
| D-03 | 2026-10 | No DuckDNS/port forwarding/IPv6/direct peer-to-peer in the China setup | Same reason as D-02 |
| D-04 | 2026-10 | Jellyfin is the media engine; Baby Streams keeps its own sync, chat and UI | Free GPU transcoding and library management; our sync and China-specific work are better than SyncPlay for this use |
| D-05 | 2026-10 | Cloudflare Realtime is optional, capped in code, and only used if no payment method is needed | Constraint 1.3.1 |
| D-06 | 2026-10 | The guest only ever receives H.264 + AAC | Universally hardware-decodable on phones |
| D-07 | 2026-10-23 | Chat is never stored, as in 2.0. Photos and voice messages are kept only until both people have left the room, at most 24 hours | The host doesn't want chat kept (Q4) |
| D-08 | 2026-10 | SQLite via `node:sqlite`; Node 24 | Node 20 end of life; transactional storage without native modules |
| D-09 | 2026-10 | iPhone defaults to native HLS; Tencent X5/XWeb defaults to MP4 | Reliability and full-screen behavior (15.2) |
| D-10 | 2026-10 | The offline pipeline produces HLS packages instead of one burned file per subtitle | One encode regardless of subtitle count; instant switching |
| D-11 | 2026-10 | Subtitles are rendered by the client; only image subtitles are burned | Instant switching, styling, timing fixes, dual subtitles |
| D-12 | 2026-10 | No push notifications for the guest | Push services are unreachable from China |
| D-13 | 2026-10 | Scripts stay the primary way to run the server | Host's stated preference |
| D-14 | 2026-10-23 | *(Superseded by D-27: the phone is a Huawei.)* The guest's primary targets are WeChat's in-app browser and the Xiaomi browser on a Xiaomi phone; WeChat is treated as the doorway and the installed Xiaomi-browser app as the main experience | Q1; WeChat can block free domains and restricts video (15.5) |
| D-15 | 2026-10-23 | The library is the host's Downloads folder, with partial-download filtering; the guest doesn't browse the library by default | Q3; Downloads contains unfinished and personal files (7.4, 13.3) |
| D-16 | 2026-10-23 | The host watches on the server laptop via `localhost`; keep-awake tooling is low priority | Q7 |
| D-17 | 2026-10-23 | Display names are editable by each person at any time (Settings); role words are the fallback | Q5 |
| D-18 | 2026-10-23 | The quick tunnel stays the only address for now. No pointer service is used to find a changed address (free options are unreliable from China or can't be read by a web page); the installed app explains and the host re-sends the invite | Host preference; it worked smoothly in practice |
| D-19 | 2026-10-23 | SQLite migration moves from Phase 1 to Phase 5 | JSON storage is sufficient until library/watchlist tables exist |
| D-20 | 2026-10-23 | hls.js is an npm dependency installed at image build and served from `/vendor/hls/`; the HLS engine ships with the first HLS source (Phase 3) | No CDN (China); hls.js can't be exercised in the build sandbox |
| D-21 | 2026-10-23 | The add-to-home-screen guide appears only after the video has been paused for ≥ 8 s, and closes if playback resumes | Found in testing: showing it at every pause covered the screen during quick pauses |
| D-22 | 2026-10-23 | A host seek into undownloaded video is reported as a stall and resumes with a synchronized start | Traced in testing: the guest ran ahead by the host's fetch time |
| D-23 | 2026-10-23 | Buffered-seek cost is learned separately from network seek cost; the first play is never measured | A fixed "instant" assumption overshot; autoplay retries poisoned the estimate |
| D-24 | 2026-10-23 | Paused tolerance 0.1 s; exact (0.04 s) alignment while waiting for a synchronized start; start lead margin 250 ms | Synchronized start was only as precise as the previous pause |
| D-25 | 2026-10-23 | Subtitles are stored as JSON per title under `data/subtitles/` until the SQLite move (Phase 5); Traditional→Simplified conversion waits for OpenCC as a package | No database yet; OpenCC can't be installed in the build sandbox |
| D-26 | 2026-10-23 | The link fetcher checks literal IP addresses in the URL itself, not only DNS results | Found in testing: Node skips DNS lookup for literal IPs, which bypassed the private-address check |
| D-27 | 2026-10-23 | The guest's phone is a Huawei: HarmonyOS NEXT is detected first by `OpenHarmony` (never mistaken for Android even if the string says so); WeChat on NEXT is ArkWeb, not Tencent's engine; Huawei Browser treated as taking over video | Q1 corrected; Huawei's ArkWeb user-agent guidance |
| D-28 | 2026-10-23 | The link relay signs every upstream URL it writes into a playlist (HMAC over link id and URL); only signed URLs are fetched | Stronger than a host allow-list: nothing the server didn't write can be fetched |
| D-29 | 2026-10-23 | *(Superseded: live links are synced since 0.6, 8.10.)* Live links play together but are not frame-synced yet; the start page says so | Shipping on-demand links first |
| D-30 | 2026-10-23 | An HLS playlist with no streams and no segments is rejected as empty, not treated as live | Found in testing: a broken ffmpeg export was mislabeled "live" |
| D-31 | 2026-10-23 | Live titles use wall-clock seconds as the shared timeline (`liveZero` mapping, 8.10); position limit raised to 1e10 | Reuses the whole sync engine unchanged; exact whenever the stream carries date stamps |
| D-32 | 2026-10-23 | A replaced link keeps its id, so title, subtitles and room position carry over; every room watching it reloads at its current position | Expired stream tokens are common; replacing must be one step |
| D-33 | 2026-10-23 | A stream's own WebVTT subtitle renditions are imported into the subtitle system in the background after the link is added (on-demand streams) | Gives them timing tools, dual display and styling like any other track |
| D-34 | 2026-10-23 | Guest device detection is for defaults and troubleshooting only; the guest never needs to know or report their phone model | Host's point: it should simply work from the link |
| D-35 | 2026-10-23 | Jellyfin 12 (pinned `jellyfin/jellyfin:12`), header-only authentication; keys embedded in Jellyfin's URLs are stripped | Jellyfin 12 refuses legacy auth |
| D-36 | 2026-10-23 | Jellyfin first-run setup is fully automatic and idempotent (wizard, admin, API key, NVENC settings, Downloads library); credentials saved to `data/jellyfin.json` | No manual Jellyfin configuration for the host |
| D-37 | 2026-10-23 | Library streams are always HLS from Jellyfin with direct play off; stream copy is allowed, so already-compatible files are remuxed, not re-encoded | One playback path for every library file; cheap when possible |
| D-38 | 2026-10-23 | The catalog (`/api/videos`) requires the host password; posters use signed URLs | The library is the host's Downloads folder — file names are private |
| D-39 | 2026-10-23 | The Downloads library is a single "movies" library for now; episodes are titled "Series — Episode" | Jellyfin's mixed-content library type is deprecated; a separate shows folder can be added later |
| D-40 | 2026-10-24 | Title keys keep their existing forms (`jf-…`, `link-…`, `<slug>`) rather than `jf:…` | Subtitle folders are named after keys and live on the Windows drive, where `:` is not allowed; renaming bought nothing |
| D-41 | 2026-10-24 | A title cache remembers every title's description. A library title is shown as *pending* while Jellyfin starts and plays by itself when it's ready. A room always opens, even if its title is gone | After every restart, library rooms used to say "the video was removed" until Jellyfin connected |
| D-42 | 2026-10-24 | Express and express-rate-limit are removed. All routes are in `lib/app.js` on plain Node HTTP, with a small router, body limits, static files with ETags, rate limits and security headers | The end-to-end harness kept a hand-copied duplicate of the routes, so the tests didn't exercise the shipping code. Now it runs the real handler |
| D-43 | 2026-10-24 | Guest links keep the `player.html?room=…&role=…&token=…` form; no `/watch` path | A bookmarked link must never break. This form is the one proven through WeChat and the installed app |
| D-44 | 2026-10-24 | SQLite holds rooms, sessions, history, the watchlist, the title cache and device reports. Links and subtitles stay files for now. The database uses EXCLUSIVE locking plus WAL | Windows-drive bind mounts don't support SQLite's shared-memory WAL index. Moving the other stores waits until their features next change |
| D-45 | 2026-10-24 | Host sessions use an `X-Host-Session` header and last 90 days. Only a hash is stored. The password-in-request form stays, under the same lockout. 2.0's saved password is traded for a session and deleted | 2.0 kept the password itself in the browser's storage |
| D-46 | 2026-10-24 | Shows in the Downloads library are grouped from file-name patterns (at least two episodes) | The library is a movies library (D-39), so Jellyfin doesn't group them |
| D-47 | 2026-10-24 | Sidebar tabs: Chat · Up next (episodes and the watchlist) · Library, for both people | 14.2. The guest's Library shows titles watched together unless browsing is allowed (13.3) |
| D-48 | 2026-10-24 | Watchlist entries may be typed requests with no title | The guest can't browse the library by default, so typing is how they ask |
| D-49 | 2026-10-24 | History: finished at 92%; resume rewinds 3 s; a title under 30 s in, or finished, starts from the beginning; finished titles leave the watchlist | 13.5 |
| D-50 | 2026-10-24 | The next-episode countdown is run by the host's player when a video ends, relayed to the guest (`upnext`), and cancelled by any host action | Keeps the host the single source of truth (D-01) |
| D-51 | 2026-10-24 | Adaptive quality runs for the guest, and for the host only when it isn't on the server's own machine | On localhost the full-quality stream costs nothing and should never be reduced |
| D-53 | 2026-10-24 | One immediate correcting jump after a buffered jump that landed ≥ 0.1 s off (within 1.5 s; never chained) | The first skip of a session is led by a guessed decode cost; correcting by speed took > 5 s |
| D-54 | 2026-10-24 | The host reports its position 250 ms and 900 ms after its own jump lands | The shared timeline ran ahead of the host while its jump decoded, so the guest landed ahead |
| D-55 | 2026-10-24 | Voice clips are kept until 2 minutes after the room empties, at most 24 h, and are deleted on every restart | D-07, with a grace period for phones switching networks |
| D-56 | 2026-10-24 | A hold also ends when the guest is ready to play with ≥ 2 s buffered | Found in testing: a paused browser never buffered the full 5 s, so holds always ran to the 30 s limit |
| D-57 | 2026-10-24 | Tapping a library title opens its page; **Watch together now** starts it with a synchronized start once both have loaded | 13.3, 13.6; quick adding stays on the + button |
| D-58 | 2026-10-24 | Screen-share chunks go over HTTP POST, not a WebSocket, numbered by generation and sequence; a gap or a stale generation answers "restart" | Works through the test harness, and a restart can never loop |
| D-59 | 2026-10-24 | Screen-share encoding uses NVENC only when the app container can reach the GPU (probed); otherwise libx264. App GPU access is opt-in | One share costs about one CPU core; a failed GPU reservation would stop the app |
| D-60 | 2026-10-24 | No `-fflags nobuffer`; `-analyzeduration` / `-probesize` capped at 1 s / 1 MB | `nobuffer` dropped the first keyframe; the default analysis delayed the first picture by 5 s |
| D-61 | 2026-10-24 | Every host jump while playing is announced as a brief stall; the host reports at the moment its jump lands (and again 600 ms later, and on the confirmation if that comes later) | Measured: the guest was 0.2-0.3 s ahead in half the runs after the host skipped back; now 0.04-0.07 s in every run, and the sync suites pass on both networks |
| D-62 | 2026-10-24 | Switches hold the last picture on a canvas; the two-element swap waits | Most of the visible benefit, with no risk to the sync engine |
| D-63 | 2026-10-24 | Sync engine stays v3 (proportional speed, 80 ms band, every report re-anchors). A v4 redesign (median filter, fixed speeds, clock slewing, re-anchoring only beyond 0.12 s) was built and measured, then withdrawn | The sandbox has one CPU core, so browser smoothness measurements varied wildly (the same engine scored 0 and 56 speed changes a minute). The redesign could not be shown to be better, and one run showed it worse. Field data comes first: the guest's stats now show speed changes and stalls per minute |
| D-64 | 2026-10-24 | Jellyfin HLS segments start on keyframes (`BreakOnNonKeyFrames: false`); hls.js steps over small gaps (`maxBufferHole` 0.5, nudging) | The likeliest cause of "small freezes every few seconds with plenty of buffer": a repackaged stream cut mid-GOP makes the decoder stall at every boundary |
| D-65 | 2026-10-24 | Shows in the library are recognised from anime-style names (`[Group] Show - 03`), from season folders (files named `01.mkv`), in natural order. An episode never shows Jellyfin's online match (its title, poster, year or overview) | Reported: three episodes of one show appeared as three different films, because Jellyfin matched each file online to a different movie |
| D-66 | 2026-10-24 | Quality levels are one per resolution (360p, 480p, 720p, 1080p), never above the source; Auto starts at 720p; the default guest ceiling is 8 Mbps | Reported: a 1080p source offered only "720p+"; YouTube's menu is the model |
| D-67 | 2026-10-24 | Only keyboard focus (`:focus-visible`) keeps the player controls up, and a mouse click never leaves focus on a control | Reported: in full screen on a laptop the controls never hid, because clicking the full-screen button left focus on it |
| D-68 | 2026-10-24 | Chat groups messages from one person within 2 minutes: the name and video moment once at the top (another only for a moment 60 s or more away), the clock time once at the bottom, joined corners; a time divider after 15 minutes | Reported: a time pill under every message |
| D-69 | 2026-10-24 | Settings: grouped cards (You, Video quality, Room, Invite, Help, Guest's device check), every room switch in one place, a panel under the gear on laptops and a sheet on phones; Invite opens a sheet with a QR code | Reported: the settings button and menu looked odd |
| D-70 | 2026-10-24 | The QR code comes from an encoder in the app (`public/js/qr.js`), using masks 3-7 only. It's verified by decoding with WeChat's own engine (OpenCV `wechat_qrcode`) and OpenCV's detectors | No CDN (China). Masks 0-2 (stripes, checkers) were misread by detectors in testing even though they're valid |
| D-71 | 2026-10-24 | Screen share keeps each frame's own timing (variable frame rate), capped by the capture: Movie is 1080p at up to 60 fps, plus Light (720p30) and Sharp text (1080p15) | Asked: is 30 fps enough for a movie? Films are 24 fps, and a fixed 30 judders because 24 doesn't divide 30 |
| D-72 | 2026-10-24 | Screen share: a master playlist with the real codecs (probed), a 10 s playlist window with segments kept 60 s longer, fault-tolerant guest playback (reconnects for 40 s with an explanation), stray errors during a source change ignored, an ffmpeg start failure handled | Reported: the guest saw "Can't join" |
| D-73 | 2026-10-24 | After a reload at the same spot (link replaced, quality change), a guest that started ahead holds still for exactly that long | Measured: 0.4-0.6 s ahead 5 s after a link replacement, on this and the two previous versions |
| D-74 | 2026-10-24 | The host can add a stream link (with Referer / User-Agent) from the room's Library tab; a room's host token proves the host for link routes | Reported: links could only be added on the start page |
| D-75 | 2026-10-24 | The app's Jellyfin login is also kept inside Jellyfin's own volume (`jellyfin_config`, mounted into the app); a refused login on a set-up Jellyfin is reported as `login_failed` with the fix (`./reset-library.sh`), not "starting"; `./update.sh` installs a new version keeping data/, .env and videos/ | Reported: after replacing the folder, the library said "starting" forever. The new copy had lost data/jellyfin.json, so its new random password didn't match the Jellyfin that survived in its Docker volume |
| D-76 | 2026-10-24 | No "Add to home screen" offer (prompt, banner or Settings entry) on a quick-tunnel address | Reported: the address changes, so an installed icon soon points nowhere |
| D-77 | 2026-10-24 | Removing a link clears its history, watchlist entries and cached details; Continue watching lists only titles that still exist | Reported: a removed HLS link stayed in Continue watching |
| D-78 | 2026-10-24 | The room's Library tab has Scan for new files; the empty room cover offers Share your screen; a title change's acknowledgement carries the room's resulting title and state, applied if the broadcast was missed | Reported (scan, share). The last fixes an intermittent host left on the old title after an automatic episode change (2 in ~6 runs) |
| D-79 | 2026-10-24 | Replaces D-64. Segment cuts follow Jellyfin's own web player: anywhere for hls.js, keyframe-aligned for Apple's native player (the player says which). Throttling off. iOS 17.1+ uses hls.js through Managed Media Source | Reported, with stats from an iPhone on the native player: freezes every few seconds, a 2.4 s buffer, 0 stalls and 0 speed changes (not sync) |
| D-80 | 2026-10-24 | The chosen quality is passed to Jellyfin as MaxHeight/MaxWidth on the stream; the source size is the larger of its height and its width × 9/16; the China evening rule applies only on devices set to China time | Reported: "720p" played 1920×1080; no 1080p for a 1080p file (a wide-screen 1920×800 film); Auto started at 480p in the US during Beijing's evening |
| D-81 | 2026-10-24 | Screen share: 2 s segments; the guest drops the old picture at once, shows "Connecting…", and a 12 s watchdog reconnects after a silent stall; the host's sharing bar shows whether the guest is receiving it | Reported: the guest stayed on the previous film. The full server path was verified end to end on the real server.js with real ffmpeg |
| D-82 | 2026-10-24 | Previous episode, Next episode and Stop playing by the title, for the host; late load events from a video that's no longer current are ignored | Requested. The second fixes the intermittent "host back to watching after Stop" (found in testing) |
| D-83 | 2026-10-24 | Videos always start with sound: mute isn't remembered between visits (the volume level is). A browser-forced muted start is marked and ends on the first tap or key press anywhere; the mute icon is re-checked against the player every second | Reported: "starts as muted but the audio is still playing until you click". The host asked for sound by default |
| D-84 | 2026-10-24 | The service worker fetches code and styles network-first (cache only offline); the server stamps its cache version from the app's files | Audit: after an update, pages ran the previous version's code against the new server |
| D-85 | 2026-10-24 | The plan in 20.0 supersedes the phase list as the working order | The original phases are mostly done; real-device findings and the host's priorities now drive the order |
| D-86 | 2026-10-24 | When a quality below the source is chosen, Jellyfin must convert (no video copy), so the size really changes; the quality badge shows the resolution actually playing | Reported: "720p" shown while a 1080p film played (a copy can't be resized), probably at the file's full bitrate, heavy for the phone |
| D-87 | 2026-10-24 | Screen share: the host's page checks in every 4 s (a still screen produces almost no data); the reason a share ends (and ffmpeg's last error) is shown to the host and logged; a startup self-test runs a synthetic recording through the exact encoder command and its result is on the status page | Reported: the share fell back to the film. A still screen tripped the 15 s idle stop; encoder failures were silent |
| D-88 | 2026-10-24 | hls.js gap handling back to its defaults (D-64's maxBufferHole 0.5, nudges and the 2 s watchdog are withdrawn); the stats count hls.js skips and stalls | Reported: "small skips". Jumping holes of up to 0.5 s is a visible skip |
| D-89 | 2026-10-24 | The library's compose default for the guest ceiling is 8 Mbps (it was still 4.5 there, overriding the code's 8); the join probe may also step Auto up within the first 15 s | Reported, with stats (throughput 1,833 Mbps, Auto 720p, no 1080p in the menu): 1080p needs about 5.1 Mbps |
| D-90 | 2026-10-24 | The screen-share encoder tries progressively simpler input settings and remembers the first that works; at launch, a rejected argument (exit 234) moves to the next; errors report the line naming the cause | Reported, from the debug report: the latest ffmpeg build rejected an input option ("Error opening input files: Invalid argument", exit 234), in the self-test too |
| D-91 | 2026-10-24 | Translation asks LibreTranslate which code it uses for Simplified Chinese (`zh-Hans` in newer versions, `zh` in older) | The status card said the models weren't loaded; with a `zh-Hans` server, chat translation to `zh` would fail too |
| D-92 | 2026-10-24 | A scan waits for Jellyfin's own scan task to finish, then refreshes; every open room updates when titles or posters change; while recent titles lack posters, Jellyfin is checked every 20 s | Reported: scans sometimes missed titles or posters |
| D-93 | 2026-10-24 | 1080p is sent at up to 9 Mbps (720p at 3) and the guest ceiling default is 10 Mbps; the quality badge is rechecked every second; stats show "asked … · playing …" | Reported: the badge always said 720p. Jellyfin picks the output size from the bitrate, and at ~5 Mbps a HEVC source comes out at 720p |
| D-94 | 2026-10-24 | Screen share: the picker opens on the entire screen (never this tab), at 1920×1080, with system audio; 1 s keyframes from the recorder where supported; quality-first encoding (no `zerolatency`, B-frames, look-ahead; NVENC `hq`); Movie at 6 Mbps; 1 s segments; the guest 2 s behind live, catching up at up to 1.1× | Reported: slow, laggy, low bitrate; a whole screen looked much better than a tab |
| D-95 | 2026-10-24 | Nothing animates or blurs over a playing film: hidden elements don't animate, no backdrop blur inside the player, the sync dots pulse only while paused (no blend mode); the timeline updates 4× a second (every frame only while dragged) and writes only what changed; the stats count the sync engine's own jumps | Reported: stutter on the guest's phone with plenty of buffer and no stalls. Measured: 379 page changes a second with the controls up and 4 always-running animations, now 16 and 0 (`render_e2e.py`) |
| D-96 | 2026-10-24 | Replaces D-79's cut-anywhere rule. Library streams for hls.js use fragmented-MP4 segments (played by the browser directly, no repackaging in the page), and every segment starts on a keyframe for every player; Apple's own player keeps MPEG-TS. The guest's stats add a freeze detector: the picture not advancing for over 250 ms with at most 2 frames presented, so a busy page doesn't count, noting freezes at segment boundaries | Reported: a freeze every 4–5 s regardless of quality or buffer, the rhythm of segment boundaries |
| D-97 | 2026-10-24 | Gentle sync on Safari and touch devices. It acts on the median of 5 readings (1.25 s), leaves gaps under 0.25 s alone, corrects with one fixed ±5% speed held at least 3 s, jumps only for confirmed gaps of 1.5 s or more, and makes no cheap refine-jumps. Desktop keeps the precise mode. The stats show the mode | Measured on the host's iPhone (Safari, hls.js): 16 speed changes, 4 sync jumps and 12 freezes a minute, 0 at segment edges, with a 48 ms clock spread. On Safari each speed change hitches the picture. The stream was fine: no stalls, skips or dropped frames |
| D-98 | 2026-10-24 | Smooth (gentle) sync is chosen in this order: the guest's choice (Settings → Sync style: Automatic, Smooth, Precise); learned on the device (two freezes within 600 ms of our own speed change, remembered); known browser kinds (`Compat.gentleSyncReason`: every iOS browser, Safari on the Mac, iPads posing as Macs, every Android browser including Samsung, Firefox, Huawei, WeChat, UC and Quark, HarmonyOS, touch screens); otherwise precise. A rejected speed change, or a correction that hasn't shrunk the gap after 8 s, switches to small jumps. 3% steps where pitch can't be preserved | Host: "that seems to be working quite well; make sure it works with many browsers". Detection by name alone misses some browsers; learning and the fallbacks cover the rest. Real UA strings are tested (`syncmode.test.js`), and so is learning, with a simulated hitching browser (`syncmode_e2e.py`) |
| D-99 | 2026-10-24 | Library video is always converted (on the GPU), never copied. Phones and Managed Media Source get phone-sized buffers (30 s ahead, 15 s behind). Each freeze in the stats is attributed (segment edge, sync, low buffer, quality/reload, other), and the first 2.5 s after a (re)load don't count | Reported: freezes rising from 2 to 7 a minute, 4 at segment edges. A copied stream is cut at the film's irregular keyframes while Jellyfin's playlist is written in advance with even lengths, so the player's segment map drifts from the real video; 60 s + 60 s of buffer at 1080p strains a phone's media memory |
| D-100 | 2026-10-24 | Audio and subtitles are chosen per person by fixed rules (`lang-prefs.js`, 0.10): the host prefers English, the guest Chinese; hand-made choices win and are remembered per title | Asked for by the host, with the exact rules |
| D-101 | 2026-10-24 | The host can add subtitles to any title by link or file; links and files can be given when adding a stream; subtitles look Netflix-style by default (sized to the picture) | Asked for by the host |
| D-102 | 2026-10-24 | Machine-translated Chinese subtitles from an English track, by the local LibreTranslate, offered when there are none | Free, private and unlimited; the fastest way to give the guest Chinese for any film with English subtitles |
| D-103 | 2026-10-24 | OpenSubtitles.com support (search by hash and name, add, automatic Chinese for the guest), server-side with the host's free API key; the automatic job waits for the file's own subtitles first and only takes hash matches or popular human-made results | The biggest subtitle source; automatic picks must not cost quota or pick badly timed files |
| D-104 | 2026-10-24 | Optional AI translation with a local LLM (Ollama, Qwen2.5-7B-Instruct, on the GPU), with LibreTranslate as the per-batch fallback | Much more natural Chinese, still private and free |
| D-105 | 2026-10-24 | No permanent-address assistant: the quick tunnel's address stays the way to connect | The host: "I don't need a permanent address" |
| D-106 | 2026-10-24 | Subtitles from speech: an optional speaches (faster-whisper large-v3 turbo) container; audio extracted by the app; a one-at-a-time GPU job queue with a Jobs card; the last step of the automatic chain | Any film gets subtitles. Turbo is close to large-v3 at a fraction of the time and fits beside the translation model in 8 GB |
| D-107 | 2026-10-24 | Plan a time (both local times, a countdown), Watched together on the start page, generated artwork | Small, personal, visible |
| D-108 | 2026-10-24 | Traditional → Simplified with opencc-js (installed in the image), by hand or automatically for the guest | Many Chinese subtitles online are Traditional; the guest reads Simplified |
| D-109 | 2026-10-24 | Seamless switches by warming: a second Jellyfin session and the first segments fetched before the switch, then the same playlist served again | Most of the benefit of a second video element, with none of the risk to the sync engine (one element stays) |
| D-110 | 2026-10-24 | Skip intro / credits / recap from Jellyfin media segments or chapter names; optional auto-skip; picture-in-picture | Netflix-style conveniences |
| D-111 | 2026-10-24 | Talk while watching: a WebRTC call relayed only by signalling; STUN always, TURN optional (own server or Cloudflare TURN) | Direct, private, free; TURN is often needed on China's mobile networks |
| D-112 | 2026-10-24 | Baby Streams finds intros and credits itself, by audio fingerprints compared across a show's episodes, once per show in the background | Intro Skipper only analyses Jellyfin TV libraries; Baby Streams' Downloads library is a films library with shows grouped by the app |
| D-113 | 2026-10-24 | Screen sharing also goes over a direct WebRTC connection, with the HLS share as the fallback | Under a second behind and sharp, where the browsers can connect; the HLS share still works everywhere |
| D-114 | 2026-10-24 | A device where speed changes freeze the picture stops using them (remembered); it corrects only gaps over 0.4 s, by one jump at most every 6 s, aimed by the downloaded-video cost | Reported, with stats: 24 hitches after speed changes, 8 freezes a minute (7 from sync), the guest 0.56 s behind at 1.05×. Each freeze put the guest further behind, a self-feeding loop. Automatic and Smooth ran the same engine; the loop's onset varies |
| D-115 | 2026-10-24 | Transcription waits for the speech service; the status page tells "not running" from "starting", with the command to see why; WSL2 GPU library bridge for the AI containers; `enable-ai.sh` waits and prints logs | Reported: AI speech and subtitles failing ("fetch failed" 5 minutes after start) |
| D-116 | 2026-10-24 | The AI containers (`ollama`, `whisper`) are on the `internal` network with the app; `enable-ai.sh` tells "can't find it" (reported after 30 s) from "still starting"; `tests/compose.test.js` checks every service the app calls is on its network | Reported: `enable-ai.sh` waited forever. The containers ran on Docker's default network, where the app (only on `internal`) couldn't resolve their names. This was also the real cause of the AI features failing (D-115) |
| D-117 | 2026-10-24 | Jumps are checked after they land; a miss widens the tolerance past it, and jumping stops | Reported: 10 jumps a minute with the guest still 0.5 s behind after each (Safari lands at the keyframe before the target). Automatic and Smooth were confirmed identical in code |
| D-118 | 2026-10-24 | Transcription in pieces from the playing position (2 min first, then 5), subtitles and their Chinese growing as it goes, then the next episode in advance; a priority job queue | Asked by the host: subtitles while watching, the next episode next |
| D-119–D-124 | 2026-10-25 | See Part 0, "Changes in 0.37" | Reported by the host, with screenshots: formatting codes and repeated lines in subtitles, inconsistent "I", subtitles early, no Skip intro seen, Skip credits ending on a paused last frame, calls echoing and badly placed, a guest's first join not starting, the phone keyboard jumping |
| D-125–D-126 | 2026-10-25 | See Part 0, "Changes in 0.38" | Reported: the phone layout became unusable during calls (the details and pictures squeezed the chat and library), call buttons took room, removed subtitles lingered for the guest. The host asked for a production-grade rebuild in the same theme |
| D-127–D-128 | 2026-10-25 | See Part 0, "Changes in 0.39" | Reported: opening the chat box on a phone made things disappear and move about while typing. Asked: no ducking when muted, since a muted mic can't carry an echo |
| D-129 | 2026-10-25 | See Part 0, "Changes in 0.40" | Reported: after minimising the app on a phone and coming back to a new episode, it sometimes buffered forever and never synced |
| D-130 | 2026-10-25 | Picture subtitles burned into a single viewer's stream on request, or automatically for the guest's language | Blu-ray rips carry PGS, which couldn't be shown at all; per viewer, so the host's picture stays clean |
| D-131 | 2026-10-25 | Own styled-ASS renderer covering positions, styles and colours, not JASSUB | JASSUB can't be installed from the build environment; this covers what fansubs use most, and the rest is listed in Part 0 |
| D-132–D-134 | 2026-10-25 | See Part 0, "Changes in 0.42" | From the ordered plan; the host confirmed a bare link can't be renewed, so the flow asks for a fresh address |
| D-135–D-137 | 2026-10-26 | See Part 0, "Changes in 0.43" | JASSUB supplied by the host for testing; job controls and uploads from the plan |
| D-138–D-139 | 2026-10-26 | See Part 0, "Changes in 0.44" | The plan's "Prepare for smooth playback": the most reliable playback in China, with truly seamless quality changes |
| D-140 | 2026-10-26 | The screen share's HLS backup rests while the guest has had the direct picture for 5 s, and resumes at once otherwise | The plan's CPU saving: ffmpeg was converting a stream nobody watched |
| D-141–D-143 | 2026-10-26 | See Part 0, "Changes in 0.46" | The remaining spec items 13.3 (title page), 13.2 (colours) and 11.4 (OBS) |
| D-144–D-145 | 2026-10-26 | See Part 0, "Changes in 0.47" | Reported: 2 Broke Girls' intro not detected; job logs asked for |
| D-146 | 2026-10-26 | Specified (Part 22): room modes (Cinema, Music, Karaoke), YouTube via yt-dlp, music from YouTube Music / a local folder / Spotify-as-catalogue, karaoke with GPU vocal separation, synced lyrics, readings, translation, a low-latency mic and listener-side latency compensation | Asked by the host; shaped by what Spotify, YouTube and the lyrics sources allow (22.2) |
| D-147 | 2026-10-26 | Specified (22.6.4): internet radio from a folder of `.m3u` playlists. An incremental full-text index (one row per unique station address, genres merged across sources), paged browsing views, one server tuner per room making live HLS with wall-clock timestamps, and both players following now minus 8 s on the shared clock | Asked by the host; a million stations can't be loaded by a page, and live audio has no position to share: the wall clock is the position |
| D-148 | 2026-10-26 | Dead radio stations: failing at once on errors; 2.5 s to answer and 4 s for the first audio otherwise; known-dead ones skipped; three candidates raced after a failure; visible rows checked ahead (6 at a time, kept 24 h); 8 s cap | The host: "6 seconds across 5 tries seems like a long time" |
| D-149 | 2026-10-26 | The radio becomes a self-checking catalogue, organised like music; no folders or files shown. The collection is kept current by git; one station per address with normalised tags and popularity; a polite background checker over all of it (20 at once, one per server, weekly or monthly re-checks, three strikes); the list a playing station came from is cleaned first; only working stations shown. Supersedes the folder browsing of D-147 | The host's ideas: hide the file structure, check for dead links, a static list updated with the repository |
| D-150 | 2026-10-26 | Radio updates and re-checks are manual: Refresh radio (update the collection, check new stations and those not checked in 7 days) and Re-check every station, on the Status page. Only the first full check runs by itself. Stations stay listed while their last check succeeded; checks from use (a failure on play, cleaning the playing list, the visible rows) continue | The host: a refresh button instead of a daily check |
| D-151 | 2026-10-26 | Part 22 finalised with the host's answers (22.14). No Spotify; YouTube at the host's risk, with optional cookies; lyrics from QQ Music, Kugou, NetEase and LRCLIB (word-timed preferred); one shared performance per song (local takes mixed in song time, download for 15 minutes, then deleted; a collaborative score with casino effects; scores kept); the guest an equal in Music; mode requests; per-mode tints and particles; Audio settings; idle cats; build order M1–M9 | The host's answers |
| D-152 | 2026-10-26 | The radio's compact copy (GitHub tree listing plus changed raw files, no clone) and a batched worker with transactional save points, kept through updates; 20 checks at once, or 4 while in use | The host: save space, work in batches, survive stops, do it once |
| D-153 | 2026-10-26 | Karaoke sounds only on the score card, after the song. The cats are one cast of three (Mochi, Boba, Sesame) with a written style sheet, acting out each context | The host |
| D-154 | 2026-10-27 | Built: room modes and switching (22.3) | Part 22, M1 |
| D-155–D-157 | 2026-10-27 | Built: the cat cast, Audio settings, lock-screen controls (M1 complete) | Part 22, M1 |
| D-158 | 2026-10-27 | Built: the radio catalogue builder (M2). GitHub listings too big for one request are done folder by folder, within the hourly limit, and never remove files while partial | Part 22, M2; a real risk with a collection this big |
| D-159–D-160 | 2026-10-27 | Built: YouTube in Cinema (M3); title ids stored case-safely on disk | Part 22, M3; the host's drive is case-insensitive |
| D-161–D-163 | 2026-10-27 | YouTube downloads by yt-dlp (403) and fast search; the radio collection as one archive (99,031 lists); episode names with underscores; Status buttons wrap; the search box; the phone top bar; the screen-sharing note | The host's report |
| D-164 | 2026-10-27 | Intro detection and the radio catalogue on worker threads; the server's responsiveness measured and shown | Reported: the whole site very slow (measured: 299 ms stalls during intro detection) |
| D-165–D-166 | 2026-10-27 | YouTube: instant plays from search, lookups on hover, subtitles by yt-dlp; the radio collection by git (a shallow clone, deleted after) | The host's second report: YouTube slow, captions 429, the radio downloading at 64 KB/s |
| D-167 | 2026-10-27 | YouTube: the original audio by default and an audio menu (other languages, for both); "play now" kept until ready; playlists in search, played as series | Reported: a dubbed language, starting paused, no audio choice; asked: playlists as series |
| D-168 | 2026-10-27 | YouTube kept compact: by use (playing, Up next, unfinished 3 days, finished 12 h), one copy per video, a 5 GB cap, details kept | The host: no need to keep videos unlikely to be played again |
| D-169 | 2026-10-27 | Playlist rows tidied; update.sh backs up, removes dropped files and shows versions; write-heavy parts on Docker's own volume | Reported: sloppy playlist rows; asked: make sure updating handles the new parts |
| D-170 | 2026-10-27 | Music's foundations: each mode its own title; audio-only YouTube packages with loudness | Part 22, M4 begun |
| D-171 | 2026-10-27 | Music's shared queue (server-kept, server-advanced, synchronised starts) and its screen (stage, transport, Search, Queue, lock screen); the guest an equal in Music | Part 22, M4 |
| D-172–D-173 | 2026-10-27 | Two people at once (first pick plays, the second plays next; stale Next/Previous ignored); the visualizer and even loudness; sleep timer; dedications; Radio | The host's idea about simultaneous picks; Part 22, M4 |
| D-174 | 2026-10-27 | Chat translation by the text's own language, once on the server, with context, strict prompting, checked answers and chat-first priority | Reported: translations missing, inaccurate or made up |
| D-175–D-177 | 2026-10-27 | Music's polish; likes and Ours; YouTube Music's song search; the host's own music folder; tests tidy their temporary folders | Part 22 (M4); a full test disk |
| D-178 | 2026-10-27 | Resources on the Status page; leaner defaults (radio checks, idle AI models unload); a WSL2 memory cap helper | The host: VmmemWSL near 16 GB |
| D-179 | 2026-10-27 | Internet radio: the Radio tab; the server's tuner (one connection per station; HLS with the wall clock; ICY titles); both pages at now − 10 s | Part 22, M5 |
| D-180–D-181 | 2026-10-27 | Album-art fallback; Radio off by default; the audio chain only once it runs; translucent surfaces; lyrics (LRCLIB, NetEase) and the Lyrics stage | The host's report; Part 22, M6 |
| D-182–D-183 | 2026-10-27 | Kugou's word-timed lyrics, readings, translation for the reader, the word wipe; Karaoke: the sing queue, the karaoke track (centre cancelled, bass kept), guide vocals, the lyrics stage | Part 22, M6 and M7 |
| D-184 | 2026-10-27 | Singing in Karaoke: the mic and its level, hearing yourself, takes recorded in song time and mixed on the server (delay taken off), for both, kept 15 minutes; a wording guard | Part 22, M7 |
| D-185 | 2026-10-27 | Pinyin for every Chinese lyric line (Unihan, with everyday words and tone changes); Karaoke's speaker mode (no echo loops without headphones) | The host: the Unihan file; singing without headphones |
| D-186 | 2026-10-27 | Server-made visualizer envelopes (every phone); radio read in real time, a 2-minute window, now − 20 s, gentler sync; Karaoke's stage: the music video, no-lyrics, countdown, who sings | The host's report |
| D-187 | 2026-10-27 | The queue moves on at a media's end; radio lines up silently and never goes back; envelopes on demand; lyrics timing and other versions; Karaoke: the guest an equal, the screen on, labelled controls, Try again, a settings sheet | The host's report |
| D-188 | 2026-10-27 | Cinema's audio: the chosen track on the stream; smooth copies' track enforced; switches that recover; the guest waits during a reload; a sync regression fixed; a sweep of the platform | The host's report |
| D-189 | 2026-10-27 | The song's singing analysed (when, and the melody); lyrics that sync themselves; karaoke scoring with its show; the Hall of fame | Part 22, M8 |
| D-190 | 2026-10-28 | Karaoke's key change (made once per key, tempo kept; both pages move at the same spot; per song; scoring and takes follow it) | Part 22 |
| D-191 | 2026-10-28 | Duets: both scored at once, the duet's card and score, both voices in one recording, the Hall of fame | Part 22 |
| D-192 | 2026-10-28 | Specified (Part 23): Play (games for two), Explore (travel together on a self-hosted map), Learn (each other's language from their own words, FSRS, tone feedback, learning together) | Chosen by the host from four proposals (Sleep set aside); shaped by what comparable products do (23.2) |
| D-193 | 2026-10-28 | Play's foundations: the mode, the server-side engine (sequence numbers, per-seat views, deadlines, results), the shelf and rivalry, Would You Rather; the host's answers to 23.10 | Part 23 (P1) |
| D-194 | 2026-10-28 | Draw & Guess (bilingual, toneless pinyin, close for the guesser, hints, scores, turns) and Draw together; strokes streamed and kept; the gallery; our words; versioned views | Part 23 (P2) |
| D-195 | 2026-10-28 | How Well Do You Know Me; the Daily Question (hidden until both, translated, each one's 4 a.m.); Gomoku, Connect Four, Reversi (undo, draw, resign, a clock that waits while away); setting a board game aside | Part 23 (P3, P4) |
| D-196 | 2026-10-28 | Chess and Chinese chess, complete (perft-checked), on one board frame with a core per game; each sees their own side; more games proposed | Part 23 (P4) |
| D-197 | 2026-10-28 | Explore E1: tiles cached by the host's server, a small map viewer (no library), following that glides, outlines, look here, homes with local time and weather; the build plan (23.11) | Part 23 (E1) |
| D-198 | 2026-10-28 | Explore E2–E3: our places (pins, photos, the drawer, our story), search and pasted links (GCJ-02/BD-09 converted), Commons photos credited, Mapillary with a token, Wikipedia in both languages; a general entrance animation | Part 23 (E2, E3) |
| D-200 | 2026-10-28 | Explore Duel: rounds found by the server near a pool's places, the photo by game and round only, health and multipliers, the reveal | Part 23 (E5) |
| D-199 | 2026-10-28 | Trips (days, stops, a route, a checklist an item at a time, a countdown) and tours (stops with notes and voice clips, played for both) | Part 23 (E4) |
| D-201 | 2026-10-28 | Learn L1: the sixth mode; learners; starter courses each way; their own words suggested from chats, drawings and places (CC-CEDICT fetched by the server); FSRS-5 sessions (recognise, recall, type); both progresses | Part 23 (L1) |
| D-202 | 2026-10-28 | Learn L2: Piper's voice fetched once and phrases made once; listening and speaking cards (Whisper with the word as its prompt; toneless pinyin; "I said it right"); a ladder of exercises by review; 🔊 on chat messages; songs' words | Part 23 (L2) |
| D-204 | 2026-10-28 | Learn L4: corrections in chat, a word a day, the language swap, eight weeks; a sweep of all browser suites (the column's selector, the phone's chat kept, Learn's stage, Karaoke's reserved note) | Part 23 (L4) |
| D-203 | 2026-10-28 | Mandarin tone feedback in the page (contour, syllables, shape; sandhi; the raw microphone); tone practice | Part 23 (L3) |
| D-205 | 2026-10-30 | A link's subtitles from speech read through the server's own relay (headers, identity, rewriting); disguised segments cleaned; bytes=0- whole; ffmpeg's HLS options | 9.10, links |
| D-52 | 2026-10-24 | Throughput uses segment transfer time without time-to-first-byte. The fast average falls quickly (0.7) and rises slowly (0.3); the estimate is the lower of it and a slow average (0.15) | Found in testing: a symmetric average took too long to notice a drop right after a one-off speed spike. Time to first byte measures Jellyfin's encoder, not the connection |

---

## 22. Modes: Cinema, Music, Karaoke — and YouTube (specified 0.53; not yet built)

The next large step: a room that can be about watching, listening or singing, plus YouTube as a source. This part was written before implementation, from the host's brief and answers (22.14), with the outside services checked on 2026-10-26 (22.2). It is referred to as "22.x".

### 22.1 Summary

- **Modes:** a room has a mode, **Cinema** (today's room, the default), **Music** or **Karaoke**, switched with a segmented pill in the top bar.
  - Only the host switches by default. A guest's tap **asks** the host, who gets a prompt.
  - Each mode keeps its own place, layout and queue, and its own tint and background particles: pink with dots, blue with music notes, or warm yellow with stars.
  - Sync, presence, colours, chat and the call are shared by all three.
- **Music:** listening together in sync, as equals by default: the guest can play, queue, skip and tune in just like the host.
  - Sources: YouTube Music search, an optional local music folder (hidden unless set), pasted YouTube links, and **internet radio** (a self-checking catalogue of working stations built from the junguler `.m3u` collection, browsed like music, never as files).
  - A stage (artwork, visualizer, synced lyrics, or the music video) and music controls.
  - All audio comes through the host's server, so it works from China.
- **Karaoke:** any song becomes a karaoke track:
  - the vocals are removed on the GPU, behind a cute cat loading screen;
  - word-timed lyrics come from QQ Music, Kugou, NetEase or LRCLIB, or the speech AI;
  - readings for Chinese, Cantonese, Japanese and Korean, and a translation for each viewer;
  - a mic, muted by default, with the listener's music delayed by the voice's travel time;
  - **one shared recording and one collaborative score per song**, with casino-style effects, a download for both, then deletion; the scores are kept.
- **YouTube** in Cinema and Music (at the host's own risk): paste or search, fetched with yt-dlp, converted by ffmpeg and served like everything else. It gets fast start, a cache, YouTube's captions, chapters and SponsorBlock, plus an optional cookies file.
- **For every mode:**
  - **Audio settings:** choose the microphone and speakers or headphones, test them, and noise suppression;
  - **lock-screen controls** on phones;
  - **an idle screen of cute looping cats** over a calm visualization whenever nothing plays.

### 22.2 What the outside services allow (checked 2026-10-26)

1. **Spotify isn't used** (the host: skip it for now).
   - A personal app now needs the owner's Spotify Premium, and gets a reduced set of endpoints (search capped at 10).
   - Its audio can never be passed on: it's DRM-protected, the terms forbid it, and Spotify isn't available in China.
   - It could come back later as a catalogue only (22.13).
2. **YouTube through yt-dlp, at the host's own risk** (YouTube's terms forbid downloading outside its apps; the host accepted).
   - yt-dlp needs a JavaScript runtime to solve YouTube's challenges (Node is in the app container), plus its challenge-solver scripts.
   - Sometimes it needs a proof-of-origin token, from an optional helper container.
   - YouTube changes often, so yt-dlp follows its **nightly** channel and updates itself (22.8.4).
   - Cookies (for age-restricted videos) are an **option**, off by default.
3. **Lyrics: a chain of sources, each optional and reorderable in Settings** (22.7.2):
   - **QQ Music** and **Kugou** (unofficial interfaces; Chinese) provide **word-by-word "karaoke" timing** (QRC and KRC), across Chinese, English, Japanese and anime catalogues;
   - **NetEase Cloud Music** (unofficial; best for translations and romaji; sometimes word-timed);
   - **LRCLIB** (free and official; English and international; line-synced, sometimes word-synced; matched by title, artist, album and duration, within 2 s; one request at a time with 200–500 ms between them);
   - the open-source LDDC uses the first three plus LRCLIB, which shows they're workable together;
   - the unofficial ones may break, so a failure moves on to the next source, and the Status page says which source is failing.
4. **Removing vocals: audio-separator** (Ultimate Vocal Remover models) in its ready-made GPU container (`beveradb/audio-separator:gpu`):
   - MDX-Net (fast) by default, RoFormer as "best quality", and a karaoke model that keeps the backing vocals;
   - about a 4 GB download once, and about 10–20 s per song on the RTX 4060;
   - one job at a time through the existing GPU queue (D-136).
5. **The radio collection:** `junguler/m3u-radio-music-playlists`:
   - genre files at the top, about 70 source-website folders, `+checked+` and `+merged+`;
   - giant `---everything-*` files that repeat the rest;
   - over a million unique stream links. Many are dead at any moment.
   - Its file list (with each file's checksum) comes from GitHub's tree listing in one request, and its files can be fetched one by one, so no clone is needed (22.6.4).

### 22.3 Modes

#### 22.3.1 The model

- **`room.mode`:** `cinema` (default), `music` or `karaoke`.
- **Each mode keeps its own state** (`room.modeState[mode]`): its current item, position, playing or paused, and queue.
  - Switching pauses the mode being left, at its position, and restores the target mode paused where it was. Nothing is lost, and nothing starts by surprise.
- **Switching is a timeline event**, so both screens change together.
- **Shared by every mode:** presence and colours, chat, the call, reactions, plan a time, Audio settings, the Status page and sign-in.
- **Cinema only:** subtitles, smooth copies and intro skips.

#### 22.3.2 Switching, and asking to switch

- **Only the host switches by default.**
- **A guest who taps another mode asks for it:**
  - the guest's pill shows a soft pulse on that mode, and "Asked [host]…";
  - the host sees a card at the top of the stage: "[Guest] would like to switch to 🎤 Karaoke", with **Switch** and **Not now**;
  - **Switch** changes the mode for both; **Not now** (or no answer within 30 s) clears it, and the guest sees "[host] said not now", or nothing on a timeout;
  - one request at a time, at most one every 15 s.
- **The room setting "Guest can switch modes"** (off by default) lets the guest switch directly.

#### 22.3.3 The switch (top bar)

- **A segmented pill next to the logo,** with three segments and a round icon and label each: 🎬 **Cinema**, ♪ **Music**, 🎤 **Karaoke**.
  - The active segment's soft fill slides between segments (200 ms). Alt+1, Alt+2 and Alt+3 work on a laptop.
- **On phones:** icons only (36 px circles); the label shows briefly on a change.
- **The transition:** the old layout fades out and the new one fades in, 180 ms each. A playing film is paused first. Nothing flashes.

#### 22.3.4 Each mode's tint and background

The theme stays the same: dark, cute, with round shapes. Each mode just shifts the accent, and the soft background particles change shape:

| Mode | Accent | Background particles |
|---|---|---|
| Cinema | pink (as now) | soft round dots (as now) |
| Music | **blue**: sky to lilac-blue, within the palette | small **music notes** (♪ ♫), drifting slowly upward |
| Karaoke | **warm yellow**: the palette's golden "lemon" (`#f2cf5b`), softened to sit with the pinks | small **stars** (✦), twinkling |

- **The tint applies to:** active controls, focus rings, the progress bar and the mode pill. Text stays as it is.
- **The particles:**
  - one shared canvas behind everything, at most 30 fps (60 on fast laptops);
  - 18–40 particles depending on the screen, paused when hidden;
  - none over a playing video (D-95);
  - off with "reduce motion".

### 22.4 Foundations

#### 22.4.1 A track

One item type, wherever it comes from:
- `kind: 'track'`, `source: 'youtube' | 'local' | 'radio'`;
- title, artist(s), album, artwork, duration, ISRC when known, and the ids per source;
- language (from the lyrics or metadata).

#### 22.4.2 The audio path (China-friendly)

1. **Fetch:** the server fetches the audio at full speed (YouTube's best audio-only format, or the local file).
2. **Measure loudness:** `loudnorm`'s first pass measures it (EBU R128) and stores a gain, for equal loudness from song to song (switchable).
3. **Package:** AAC at 256 kbps in fMP4 HLS (6 s segments), always converted.
4. **Cache:** `videos/music-cache` (`MUSIC_CACHE_GB`, default 20, least recently used removed first).
5. **Prefetch:** the next track in the queue is fetched and packaged ahead, so a change is instant.
6. **Delivery:** both phones fetch the package through the tunnel like video. At 256 kbps it starts almost at once, even on a bad evening.

#### 22.4.3 Sync for music

- **The same engine and modes** (D-97/D-114/D-117) on an `<audio>` element, or `<video>` for a music video.
- **A track change is a synchronised start** (8.12.2), so both start the next song together.
- **Crossfade (0–12 s)** is played locally on each side over the same moment.
- **Gapless:** with crossfade at 0 and the album's next track coming up, the next track is pre-buffered and started on the same frame.

#### 22.4.4 Permissions

- **Music:** the guest is **an equal by default** (the host: listening isn't "orderly" like Cinema). They can play, pause, seek and skip, add, reorder and remove, tune the radio, and change repeat, shuffle and the sleep timer. The host can turn any of these off in Settings → Room → Music.
- **Karaoke:** the guest can add songs and sing by default; starting and skipping songs follows the guest-control setting.
- **Cinema:** as now.
- **Mode switching:** the host only, with requests from the guest (22.3.2).

#### 22.4.5 Audio settings (every mode)

Settings → **Audio**, per device and remembered:
- **Microphone:** choose the input (`enumerateDevices`), with a live level meter, and **Test my mic**: record 3 s, then play it back.
- **Speakers or headphones:**
  - choose the output where the browser allows it (`setSinkId`: Chrome and Edge on laptops). On iPhones the system chooses, and the page says so.
  - **Test**: a gentle chime left, then right, then both, so you can check the headphones are on the right way round.
- **I'm using headphones** (on or off): with headphones, echo cancellation is off for karaoke (a natural voice). Without, it's on.
- **Noise suppression** (on by default for calls, off for karaoke singing), **echo cancellation** (automatic, following the above), and **automatic gain** (on for calls, off for singing).
- These apply to the call, voice messages and the karaoke mic.

#### 22.4.6 Lock-screen controls

- **On phones, the song or station shows on the lock screen,** with its artwork, play/pause and next. That's the Media Session API, as Spotify and podcast apps do.
- **Headphone buttons work too:** play/pause, and a double-press for next.
- Music keeps playing with the screen off (an audio element, not video).
- In Cinema, the film's title shows, with play/pause.

#### 22.4.7 The idle screen: cats

- **When nothing is playing in any mode,** the stage shows a calm, slowly moving visualization in the mode's tint:
  - soft aurora waves and bokeh;
  - with **a randomly chosen looping cat animation** in front.
- **The cats are always the same three (22.4.8)**, doing the idle actions that fit the mode, chosen at random, never the same one twice in a row:
  - **Cinema:** Mochi asleep on a popcorn bucket, breathing, with drifting "z"s; Boba and Sesame sharing a blanket in front of a tiny glowing screen.
  - **Music:** Boba bobbing in oversized headphones; Mochi batting at a drifting music note.
  - **Karaoke:** Sesame swaying with a tiny microphone; Mochi and Boba waving glow sticks.
  - **Any mode:** Boba peeking out of a box; Mochi stretching and yawning; all three sharing a long scarf.
- **Gentle on the machine:** transforms only, 30 fps, paused when hidden, and still with "reduce motion".


#### 22.4.8 The cats: one small cast, one style

The cats aren't random pictures. **The same three characters appear everywhere,** each doing whatever fits the moment, so they feel like part of the app.

| Cat | Look | Character |
|---|---|---|
| **Mochi** | round cream cat, pink cheeks, a small pink bow | sleepy and cuddly; naps, stretches, cheers |
| **Boba** | grey tabby with lilac stripes and a lilac scarf | curious and busy; carries things, turns dials, wears the headphones |
| **Sesame** | small black cat with golden eyes and a yellow bell collar | the performer; holds the mic, dances, leads the celebrations |

- **One style for all of them,** written down as a style sheet the art follows:
  - the same soft rounded silhouettes and head-to-body proportions (big heads, short legs);
  - the same line weight (2 px at 1×, in a darker shade of each fill, never black);
  - the same eyes (round, with one highlight) and blush;
  - the same palette, taken from the theme's own colours.
- **The same movement:** easing in and out, a little squash and stretch, loops of 4–8 s that join seamlessly, and **no sudden motion**.
- **Built as original SVG** (layered body, head, tail, eyes and props, animated with CSS and SVG transforms), so it stays crisp at any size and is light on phones. The same props are reused wherever they appear (the microphone, headphones, music notes, the yarn ball).
- **Where they appear** (always this cast):
  - the idle screens (22.4.7);
  - the karaoke loading steps (22.7.1);
  - tuning the radio (22.6.4);
  - the score card (22.7.6).

### 22.5 Finding songs (Music and Karaoke)

#### 22.5.1 Sources

1. **YouTube Music** (through the server):
   - search with clean metadata (song, artist, album and art);
   - albums, artists, and playlists by link;
   - **Radio**: endless similar songs;
   - plain YouTube search as the fallback.
2. **Your music folder** (`MUSIC_DIR`, optional): a Jellyfin music library like the video one, lossless and instant. **When it isn't set, nothing about it is shown anywhere** (the host).
3. **A pasted YouTube link:** a video or a playlist.
4. **Internet radio** (22.6.4): live stations, in their own tab.

(Spotify: not used, 22.2. It could be added later as a catalogue that matches its songs to these sources.)

#### 22.5.2 The search panel

- **One box,** searched as you type (after 300 ms). Results are grouped into Songs, Albums, Artists, Playlists and Videos, with chips to limit them to one source.
- **Each result:** **Play now**, **Play next** and **Add to queue** (in Karaoke: **Sing now** and **Add to sing queue**).
- **Before you type:** Recent, and "Played most together".
- **The guest's searches also go through the server.** Nothing is ever fetched from China directly.

### 22.6 Music mode

#### 22.6.1 Layout

- **Laptop:**
  - **left, large:** the **stage**, with the **now-playing bar** under it: artwork thumbnail, title, artist and source; prev / play-pause / next; the seek bar with times; shuffle, repeat (off / all / one), loop A–B, volume, ♥ and the stage picker;
  - **right:** the side panel, full height, with the tabs **Search · Queue · Radio · Lyrics · Chat**;
  - **the call** keeps its place (D-125).
- **Phone:** the stage on top (square for artwork and the visualizer, 16:9 for a video), then the compact now-playing bar, then the tabs.
  - **A one-line mini-player** (artwork, title, play/pause) stays at the top while you scroll a long panel.
  - **Chat focus** (D-127) works as now.

#### 22.6.2 The stage (each person picks; remembered)

1. **Artwork:**
   - the cover, large and rounded, gently floating;
   - a blurred, darkened copy as the backdrop, with the cover's dominant colour folded softly into the blue tint;
   - when paused, it slowly breathes.
2. **Visualizer** (Web Audio's analyser on each listener's own playback), in four styles:
   - **Aurora** (flowing ribbons following the spectrum);
   - **Particles** (soft music-note-shaped particles pulsing on detected beats);
   - **Rings** (wavelength rings around a small cover);
   - **Bars** (rounded).
   
   One canvas, 60 fps on laptops and 30 on phones; it scales to the device, pauses when hidden, and honours "reduce motion".
3. **Lyrics:** synced lyrics (22.7.2), the current line big and centred, with that viewer's reading and translation. Unsynced lyrics scroll slowly.
4. **Video:** the music video, when there is one, synced like a film.

The idle cats (22.4.7) appear whenever nothing plays.

#### 22.6.3 Features

- **The queue:**
  - drag to reorder, with a dot in the colour of whoever added each song;
  - swipe or ✕ to remove, Play next, Clear, and **Save as playlist**.
- **When the queue ends:** **Radio** (YouTube Music's, on by default) continues with similar songs, marked "Radio".
- **Playback:**
  - shuffle, reshuffled once and visibly;
  - repeat all or one;
  - **loop A–B** (two taps on the seek bar);
  - crossfade 0–12 s, gapless, and volume normalisation.
- **Sleep timer:** 15 / 30 / 60 min or "end of this song". It fades out over the last 30 s, for both of you.
- **Dedicate this song** ♥: add a note, and the other person sees a soft card when it starts.
- **♥ likes and history:** "Liked" and "Played most together", by month.
- **Lock-screen and headphone controls** (22.4.6).

#### 22.6.4 Internet radio: a station catalogue built from the `.m3u` collection

**Nobody sees a folder or a file.** The server turns the junguler collection (22.2.5) into a **catalogue of working stations, organised like music**: genres, moods, languages and regions, decades, and search. It checks the stations itself, in **batches with save points** (D-149, D-150, D-152).

##### The server's own compact copy

- **No clone, no raw files kept** (the host: a differently formatted copy, to save space).
- **Updating:**
  - one request to GitHub's tree listing gives every file's path and checksum;
  - only new or changed `.m3u` files are downloaded (from `raw.githubusercontent.com`), parsed straight into the catalogue, then thrown away;
  - the giant `---everything-*` files are skipped, since they only repeat the rest.
- **What's stored** is `data/radio.db` alone: one row per unique station, the source file checksums seen, and the check results. Roughly 200–300 MB for a million stations, with its search index; no copy of the files.
- **Refreshing is manual:** **Refresh radio** on the Status page (D-150). The first build runs by itself.
- **Kept through updates:** `data/` survives `./update.sh`, so the first pass only ever happens once.

##### The catalogue

- **One station per unique stream address,** wherever it appears. Each station has:
  - **a name:** the most common one across the lists, tidied;
  - **tags:** the union across all its lists, normalised to one vocabulary: genre from the file name (`drum_and_bass` and `dnb` → **Drum & Bass**), mood families (Chill: ambient, chillout, lounge, lo-fi, downtempo; Focus; Party; Sleep; Workout), decade, language and region (from the region and language lists and `group-title`), and Anime, Soundtrack, News and Talk;
  - **popularity:** its best position across the lists (they're sorted by popularity) and how many lists contain it, with **a boost if it's in `+checked+`** (the collection verified it), plus what the two of you play;
  - **health** (below), format and bitrate once known, and a logo (`tvg-logo`, or a generated round tile, D-107).
- **Search:** a full-text index over names and tags (SQLite FTS5).
- **The source website, folder and file names are never shown.** The checker's Log keeps them, for diagnosis only.

##### Building and checking it: in batches, with save points (the host)

- **One background worker** does two kinds of work, a batch at a time:
  - **reading** new or changed files: 50 files per batch;
  - **checking** stations: 1,000 per batch.
  
  **Each batch ends with a save point:** a single database transaction that writes its results and its place in the work, atomically.
- **If the app stops** (a restart, an update, a crash), at most the batch in progress is lost. On the next start the worker resumes from the last save point, so work is never repeated and never corrupted.
- **Usable from the first minutes:** stations join the catalogue as each batch passes them. Within about 10 minutes of the first start there are thousands of working stations to browse, all genres fill in over the day, and search covers what's been read so far ("still checking: 34%" in the Radio tab's footer).
- **The order of work:**
  1. reading `+checked+` and the genre files at the top;
  2. checking `+checked+` stations by popularity;
  3. the rest by popularity.
  
  **Whatever you're browsing or playing always goes first** (22.6.4, "Checks from use").
- **Running alongside you:** the worker runs whenever the app does.
  - It uses **20 checks at once** when nobody is watching or listening, and **4** when someone is, so streams always come first.
  - Never more than one check at a time per station server.
  - A complete first pass of about a million addresses takes roughly half a day of the app running; spread over a few evenings is fine.
- **A check:**
  - opens the station, reads its first few kilobytes, and decides:
    - **working** (real MP3, AAC or Ogg frames, or a valid HLS playlist; the format and bitrate noted);
    - or **dead** (unreachable, an error, no audio);
  - an unknown address, a refused connection or an HTTP error ends it at once; otherwise there are 2.5 s for an answer and 4 s for audio.
- **After the first pass,** checks happen only:
  - when **Refresh radio** is pressed (new stations, plus those not checked in 7 days);
  - when **Re-check every station** is pressed;
  - from use (below).
  
  Three failed checks in a row take a station out of the catalogue; it comes back after a later success.
- **What you see:** stations whose last check succeeded. Unchecked ones appear only in search, marked "not checked yet", after the working ones.
- **The Status page's Radio card:**
  - "182,340 working stations · 1,04x,xxx checked · first pass 34% · last refreshed 3 days ago";
  - **Refresh radio** and **Re-check every station**, each with progress and Cancel;
  - the Log (D-145).

##### Checks from use (fast)

- **On play:** a failure marks the station dead straight away, and the **next three stations from the same view** are raced. The first to deliver audio plays, capped at 8 s, then "None of these are answering", with Surprise me.
- **The playing list is cleaned:** when a station plays, the other stations from the lists it came from jump the checking queue, so its neighbours are known before you skip to them.
- **The screen is checked ahead:** stations visible in a list or results that are unchecked, or not checked in 7 days, are tested as you look (they share the 20 or 4 limit). Dead ones are dimmed and moved down.

##### Browsing: like music

The **Radio** tab:
- **Home:**
  - Search at the top;
  - **For you:** favourites ♥ (shared), recently played, and played most together;
  - **Genres** (a scrolling row of round tinted chips, largest first);
  - **Moods** (Chill, Focus, Party, Sleep, Workout);
  - **Languages & regions** (中文, English, 日本語, 한국어, Español, Français, …);
  - **Decades**.
- **Tapping a chip** opens a **generated list** of the matching working stations, best first: popularity, then how recently it worked, then bitrate.
  - **Chips combine:** "Jazz + 日本語".
  - Lists load as you scroll (100 rows at a time; only visible rows on the page).
- **Search as you type** (after 250 ms) across station names and tags, giving stations plus the matching genres and moods.
- **Each row:** the logo or tile, the name, two or three tags, the format and bitrate, ♥, and Play.
- **Surprise me 🎲,** in any view.
- **Phones:** full-width rows, swipeable chip rows, and the mini-player at the top.

##### Tuning in, and staying in sync (live)

- **One tuner per room, on the server.** Neither phone connects to the station, which matters because many use plain `http`, block other countries, or are slow from China. The checks run from the same US connection that's used.
- **The server's ffmpeg reads the station once,** for both of you, and makes a live HLS audio stream:
  - AAC 128 kbps, 2 s segments, the last 30 s;
  - each segment stamped with `EXT-X-PROGRAM-DATE-TIME`, its real start time.
- **Both players play the same wall-clock moment,** *now minus 8 s* on the shared room clock (8.3).
  - The sync engine follows it like a film's position, so the two of you are within about 0.1 s of each other.
  - The 8 s absorb a slow evening in China, and Settings can set 4 s.
- **Changing station:** the old one plays until the new one is ready, then fades over 0.5 s. The stage shows "Tuning…" with a soft shimmer, and Boba turning an old radio dial if it takes more than a second.
- **Now playing:** the station's song titles (ICY `StreamTitle`) go to both of you as they change. Each station keeps a list of the songs you heard on it.
  - **♥ a song** to find it on YouTube Music: add it to the queue, or **Sing it** in Karaoke.
- **Safety:** only `http`, `https` and `icy` addresses are accepted, and private and loopback networks are refused (D-55). One station per room at a time; the tuner stops 30 s after nobody is listening.
- **Who can tune in:** either of you by default (Music is equal, 22.4.4). A station plays "instead" of the queue, and **Back to the queue** returns to it.
- **Works with:** the stage (the logo, the visualizer, the idle cats), the sleep timer, lock-screen controls (the station and now-playing title), the call, and dedications.

### 22.7 Karaoke mode

#### 22.7.1 Preparing a song, behind a cat loading screen

**Server side** (one GPU job at a time; everything cached in `videos/karaoke-cache`, `KARAOKE_CACHE_GB`, default 20):
1. **Fetch the audio** (22.4.2).
2. **Separate** the vocals and the instrumental (audio-separator; 22.2.4).
3. **Find the lyrics** (22.7.2).
4. **Time every word:**
   - with word-timed lyrics: their timing, re-anchored to this version of the song by matching the vocal stem's onsets (the overall offset, and any drift);
   - with line-timed lyrics: Whisper's word timestamps on the clean vocal stem, aligned to the known text (monotonic, by text similarity), with the lines as anchors;
   - with no lyrics: Whisper transcribes the vocal stem (D-106/D-120).
   - Chinese is timed per character, others per word.
5. **The reference melody:** the vocal stem's pitch every 20 ms, for scoring (22.7.6).
6. **Readings** (all four, the host):
   - **pinyin** for Mandarin, with tone marks, each character's reading chosen from its context;
   - **jyutping** for Cantonese;
   - **romaji** for Japanese (a human version from the lyrics source when there is one, else a morphological romaniser);
   - **revised romanisation** for Korean.
7. **Translation:**
   - a human translation from the lyrics source when there is one (NetEase and QQ often have them), else the AI translator with the whole song as context, keeping each line's meaning and feel;
   - into each viewer's language: Chinese for the guest, English for the host.
8. **Each key** on request (22.7.7).

**On screen** (the host: a fun little loading screen):
- **The cast (22.4.8) acts out each step,** in the stage card, changing as the work moves on:
  - **Fetching the song:** Boba carrying a vinyl record bigger than himself;
  - **Removing the vocals:** Mochi gently snipping a waveform ribbon with tiny scissors, as the pieces float off;
  - **Finding lyrics:** Sesame unrolling a long scroll;
  - **Timing every word:** Boba's tail swinging like a metronome;
  - **Adding pinyin or romaji:** Mochi writing with a little brush;
  - **Translating:** Sesame passing a folded note to Boba.
- **A checklist that ticks itself off:** Fetching the song ✓ · Removing the vocals · Finding lyrics · Timing every word · Adding pinyin (or romaji) · Translating. It has a real progress bar and a tip below ("Headphones make you sound much better").
- **When it's ready,** all three hop and a sparkle bursts, and **"Ready!"** leads into the song's countdown.
- **Songs in the sing queue are prepared ahead,** so they usually start with no loading at all.

#### 22.7.2 Lyrics: the sources, in order

- **Settings → Karaoke → Lyrics sources:** each source can be switched off, and dragged to reorder (the host: backups and options).
- **The defaults, by the song's language:**

| Language | Order |
|---|---|
| Chinese (Mandarin or Cantonese) | QQ Music → Kugou → NetEase → LRCLIB |
| Japanese, Korean, anime | QQ Music → NetEase → Kugou → LRCLIB |
| English and others | LRCLIB → QQ Music → NetEase → Kugou |

- **Matching:** by title, artist and duration (within 2 s). **Word-timed lyrics win** over line-timed ones from a later source.
- **Translations** are taken from whichever source has one.
- **When none has it:** speech-to-text (22.7.1, step 4).
- **Fix lyrics:** the host can pick another candidate (each shown with its source and timing type, "word-timed" or "lines"). The choice is remembered for that song.
- **A failing source** is skipped. The Status page's Karaoke card says which source is failing, and since when.

#### 22.7.3 The stage

- **The current line** is big and centred, with a **word-by-word colour wipe**: each word fills from left to right over exactly its sung time.
  - Readings sit above as ruby text, and the viewer's translation below, smaller.
  - The next line shows dimmed below it, and the previous one fades away.
- **The countdown:** three dots empty to the beat before vocals start, and after long instrumental breaks.
- **The title card:** song, artist, and "Sung by …" in each singer's colour, for 4 s.
- **Duets:** lines can belong to **you**, **your guest** or **both**, each wiped in that person's colour. "Auto duet" alternates verses, and the host can tap a line to reassign it.
- **What each person sees** (toggles: Original / Reading / Translation):
  - a Chinese song: the host sees characters, pinyin and English; the guest sees characters, with pinyin optional;
  - an English song: the host sees English; the guest sees English and Chinese;
  - Japanese, Korean or Cantonese: the original, its reading, and the viewer's translation.
- **The frame:** the stage sits in a **marquee frame** of small round bulbs in the karaoke yellow, which chase gently while a song plays (22.7.6).
- **Size** follows each person's subtitle-size choice.
- **Rendering:** only transforms and colour change during a line, at 60 fps with no layout jank.

#### 22.7.4 The microphone

- **A large round mic button centred under the stage,** muted by default.
  - A soft ring shows your level. It glows in your colour while open, and a slash shows when it's muted.
  - Space works too (laptop).
- **It follows Audio settings** (22.4.5): headphones means a natural voice (echo cancellation, noise suppression and auto gain off); speakers means echo cancellation on, plus a tip.
- **Hearing yourself (with headphones, optional):** an AudioWorklet with light effects (None / Room / Hall / Echo), at the lowest latency the device allows (about 10–30 ms on laptops; phones are higher, and say so).
- **To the other person:** over the call's WebRTC connection, opened automatically as voice-only if no call is running. Opus is tuned for singing: 128 kbps, full band, no silence suppression.

#### 22.7.5 In time for the listener

- **The problem:** the singer's voice reaches the listener about 100–300 ms late. That's measured continuously from WebRTC's statistics: the network delay plus the jitter buffer.
- **The fix:** while one person sings, **the listener's music is played that much behind** (a target offset in the sync engine). The voice lands on the beat for them, and the singer hears the music on time.
- **A duet:** each person's voice is late for the other, and no network can avoid that. Both are delayed by half the latency, and the stage says "Duet: a small delay is normal".
- **The recording and the score don't depend on any of this:** each person's voice is measured on their own device (22.7.6).

#### 22.7.6 One shared performance: the recording and the score (the host)

**One performance per song, shared by the two of you.** The recording and the score capture whatever the two of you sing together. It's collaborative, not a contest.

- **When it runs:**
  - **it starts** when the song is fully prepared and actually begins (the synchronised start);
  - **it ends** with the song's last note.
  - If the song is **skipped, stopped, switched or left part-way**, the performance is **discarded**: no score, and the recording is deleted at once.
- **The recording:**
  - **each open mic is recorded on its own device** (MediaRecorder, about 128 kbps), stamped in *song time*, so the network's delay never enters it;
  - when the song ends, each device sends its take to the server: a few MB, through the tunnel like an upload;
  - **the server mixes the instrumental** (in the key and tempo used) **with both takes, aligned exactly** (ffmpeg; levels balanced), into one `.m4a`;
  - **"Download our performance"** appears on the score card for **both** of you. It's kept for **15 minutes**, then deleted, along with the takes (deleted right after mixing). Recordings are never stored beyond that.
  - A singer whose mic stayed muted adds nothing. With both mics muted, there's no recording.
- **The score:**
  - **each open mic's pitch** is tracked on its device (YIN in an AudioWorklet; 20 ms frames, with loudness), stamped in song time, and sent to the server in small batches (4 a second, a few hundred bytes);
  - **the server scores the two of you together** against the reference melody (22.7.1, step 5). For every voiced reference frame, the best of the singers' frames within ±100 ms counts:
    - **pitch accuracy** (folded across octaves, so anyone can sing in their own range): within 50 cents is perfect, within 100 good, partial credit beyond;
    - **coverage**: how much of the line someone sang;
  - **each line:** 70% pitch and 30% coverage, judged **PERFECT** (90+), **GREAT** (75+), **GOOD** (55+), **OK** (35+) or **MISS**;
  - **a combo** counts consecutive GREAT-or-better lines;
  - **the final score** (0–100) is the average of the lines, weighted by length, plus a small combo bonus (at most +5). It also earns **1–5 stars**.
  - **The server sends each line's judgment to both screens at the same moment**, about 0.3 s after the line ends, so you both see the same thing.
- **Scores are kept** (small): for every completed performance, the date, song, score, stars, best combo, and who sang (you, your guest, or both).
  - Shown as "Our best: 92 ★★★★★" on the song, a history, and a **Hall of fame** (best-scored songs) on the Karaoke home.
  - Deleting a song from history deletes its scores.

**The effects: flashy, casino-machine style, production grade** (the host):
- **During the song** (kept to the edges, so the lyrics stay readable):
  - the **marquee bulbs** around the stage chase faster as the combo grows, and flash gold on a PERFECT;
  - each line's judgment **pops** beside it with a glow and a springy scale: "PERFECT!" in gold, "GREAT" in pink, "GOOD" in blue, "OK" in white, "MISS" in a soft grey that fades fast;
  - a burst of coins and stars flies from the end of the line;
  - a **combo meter** at the side ("×4 COMBO") grows a sparkle aura at ×5 and a golden flame at ×10;
  - a **running score** ticks up like an odometer.
- **At the end, the score card:**
  - **slot-machine reels:** the score's digits spin and stop one by one, left to right, with ticks and a light bounce;
  - then the **stars** fill one at a time;
  - **90 and above: JACKPOT** 🎰, a coin shower, confetti, a golden shimmer across the card, the bulbs flashing in waves, and **all three cats leaping**, with Sesame holding the mic high;
  - **75–89:** "Big win!", with stars and sparkles, and Sesame doing a little dance;
  - **55–74:** "Nice!", with gentle sparkles, and Mochi clapping;
  - **below 55:** "Good try!", with Boba patting Sesame's head;
  - the card also shows the lines' judgments as a strip of coloured pips, the best combo, "Our best" (with a "New best!" ribbon when beaten), **Download our performance**, **Again** and **Next song**.
- **Sounds: only after the song** (the host). **Nothing makes a sound while a song plays:** the judgments, coins, combo and bulbs are visual only, so the music and your voices are all you hear.
  - On the **score card**, with the setting on (on by default, quiet; Settings → Karaoke → Effect sounds), there are:
    - reel ticks as the digits stop;
    - a chime per star;
    - a short fanfare for JACKPOT or "Big win!";
    - a soft "aww" chord for "Good try!".
  - All of it is **synthesised in the browser** (Web Audio), with no recorded or copyrighted sounds, and it stops the moment the next song starts.
- **Quality:**
  - the particles (coins, stars, confetti) run on one WebGL canvas, with a canvas-2D fallback, at 60 fps on laptops and 30 on phones;
  - nothing causes layout during a line;
  - "reduce motion" gives a calm version: no shower, and static bulbs.

#### 22.7.7 Mixer and extras

- **Levels:** music, guide vocal (the original vocals mixed back in, 0–100%, default 0), your monitor, and your partner's voice.
- **Key change:** ±6 semitones (ffmpeg `rubberband` on the server, cached per key; a few seconds the first time).
- **Tempo:** 80–120%, pitch kept. A performance in a changed key or tempo is scored and recorded in that key and tempo.
- **Practice:** loop one line (tap it), or slow it to 80%. Practice is never scored or recorded.
- **The sing queue:** each song says who sings it ("You", "[Guest]" or "Duet"), with **Alternate** (automatic) or by hand.
- **Applause** 👏 and reactions float over the stage, as reactions do now.

#### 22.7.8 Finding songs to sing

- **Search** (22.5). Each result shows its readiness: "Lyrics ✓ word-timed", "Lyrics ✓ (we'll time them)", or "No lyrics found (we'll transcribe)".
- **Filters:**
  - language: 中文 / English / 日本語 / 한국어 / 粤语;
  - genre: Pop / Anime / C-pop / Mandopop / Cantopop / J-pop / K-pop / Rock / Ballad / Duet / Classic;
  - decade, length, and Duet-friendly.
- **Collections shipped with the app** (artist, title, language and genre; resolved and prepared on demand): **Anime openings**, **Mandopop classics**, **English pop hits** and **Duets**.
- **Surprise me 🎲:** a random song from the current filters and collections, prepared behind the cat loading screen.
- **Favourites**, **history** ("Sung 3 times · our best 88") and **Hall of fame**.

### 22.8 YouTube in Cinema and Music (at the host's own risk)

#### 22.8.1 Adding

- **Paste a link** into Add a link (a video, a playlist or a live stream), or **search YouTube** from the Library tab's new "YouTube" chip (Cinema) or the Music search.
- **A playlist** offers "Add all to Up next / the queue".

#### 22.8.2 Fetching and serving

- **Formats:**
  - **Cinema:** the best video up to 1080p plus the best audio. H.264 with AAC is copied; VP9 and AV1 are converted to H.264 (NVENC when available).
  - **Music:** the best audio only.
- **Fast start:** the server downloads at full speed (usually 10–50× real time) while ffmpeg builds an HLS package as it goes (an EVENT playlist, made VOD at the end).
  - Playback starts once the first 10 s are ready. A jump beyond what's converted waits briefly, usually under a second.
- **The cache:** `YOUTUBE_CACHE_GB`, default 30, least recently used removed first, so replays are instant. A finished Cinema package is a smooth copy (D-138), at 1080p and 540p.
- **Live streams:** relayed like a pasted live link (D-55).

#### 22.8.3 Extras

- **Captions:** the creator's and the automatic ones (English, Chinese) go into the subtitle system. Automatic ones are labelled "YouTube auto", and the guest's Chinese chain (D-103) uses them.
- **Chapters** appear as timeline markers. Chapters named Intro, Outro or Credits become skip segments (D-110).
- **SponsorBlock** (free; room setting, on): community-marked sponsor, intro, outro and self-promotion segments are shown on the timeline and skipped automatically, with "Skipped sponsor ↩" to undo.
- The title, channel, description and thumbnail fill the title page.

#### 22.8.4 Keeping it working

- **yt-dlp is in the app image,** with its challenge-solver scripts and Node as its JavaScript runtime. It uses the **nightly** channel and updates itself at start and once a day. This is the one automatic update: an outdated yt-dlp stops working within weeks.
- **An optional proof-of-origin token helper** container, for when YouTube asks.
- **An optional cookies file** (`YTDLP_COOKIES`, exported from the host's browser; off by default) for age-restricted videos. The README explains how to export it.
- **The Status page's YouTube card:** the yt-dlp version, the last self-test (a known public video's details are fetched every 6 h) and the last error, in plain words.

### 22.9 Set aside (the host)

- **Not doing:** Our memories (karaoke performances can be downloaded instead) and "Our year" (it would take storage).
- **Not now:** Spotify (22.2.1).

### 22.10 Data and interfaces (outline)

- **Tables:**
  - `tracks` (metadata, source ids, loudness gain, lyrics state);
  - `playlists` and `playlist_items` (Liked, saved queues);
  - `karaoke_assets` (per track: stems, lyrics with their source, timing, readings, translations, the reference melody and keys; files under `karaoke-cache`);
  - `karaoke_scores` (date, track, score, stars, best combo, singers);
  - `room.mode` and `room.modeState` (JSON).
- **Radio:** `data/radio.db`, separate, with stations, tags, the source checksums seen, health, and the worker's save point.
- **Realtime events:**
  - `mode:set`, `mode:request` and `mode:answer`;
  - `queue:add | move | remove | clear | save`;
  - `track:play | next | prev | seek | shuffle | repeat | loopAB`;
  - `sleep:set`, `dedicate`;
  - `radio:tune | status | stop | fav`;
  - `karaoke:prepare` (progress), `karaoke:sing` (who sings), `karaoke:mic`, `karaoke:offset` (the listener's compensation), `karaoke:pitch` (singers' pitch frames, to the server), `karaoke:judge` (each line's judgment, to both), `karaoke:result` (the score card).
- **HTTP:**
  - `/api/search?q=&src=&kind=`;
  - `/api/tracks/:id`;
  - `/api/audio/:token/:track/…` (the HLS package);
  - `/api/karaoke/:track/stems|lyrics|key/:n`;
  - `PUT /api/karaoke/take/:session?offset=` (a singer's take, in pieces like uploads);
  - `/api/karaoke/performance/:session.m4a` (15 minutes only);
  - the radio's `home`, `list`, `search`, `stations/:id`, `live/:token/…` and `POST refresh {full}`;
  - `/api/youtube/resolve`.
- **`.env`:**
  - `MUSIC_DIR` (optional);
  - `MUSIC_CACHE_GB` (20), `KARAOKE_CACHE_GB` (20), `YOUTUBE_CACHE_GB` (5; D-168);
  - `YTDLP_CHANNEL` (nightly), `YTDLP_COOKIES` (optional), `POT_PROVIDER` (optional);
  - `SEPARATOR` (on with `./enable-ai.sh`);
  - `RADIO_GIT` (the junguler repository; empty means off), `RADIO_SKIP` (`---everything-*`), `RADIO_CHECK_CONCURRENCY` (20, and 4 while in use).

### 22.11 Resources

- **The graphics card:** the separator uses 2–4 GB while separating. Whisper, the translator and NVENC already share the card, and the GPU queue runs one job at a time and pauses on out-of-memory (D-136).
- **Disk:**
  - the three caches have caps and remove the least recently used first;
  - the radio catalogue takes about 200–300 MB;
  - karaoke takes are deleted after mixing, and performances after 15 minutes.
  
  The Storage card lists them all, with Clear buttons.
- **The network (host side):** YouTube and radio fetches use the host's connection, and the radio checker is capped (20 at once, or 4 while in use). The guest only ever receives the packaged result.

### 22.12 Build order (finalised)

Each step is usable on its own and is tested before the next starts. The order follows what each part needs:

1. **M1, The modes shell:**
   - the mode switch, asking to switch, and state kept per mode;
   - tints and background particles;
   - the idle cats;
   - **Audio settings** (devices, mic and headphone tests, noise suppression), which helps calls straight away;
   - lock-screen controls for Cinema.
   
   *Why first:* everything later lives inside this shell.
   - *Accepted when:* both screens switch together, a guest's request reaches the host and is answered, each mode keeps its place, and the device choice and tests work on a laptop and a phone.
2. **M2, The radio catalogue builder** (background only):
   - the compact copy from GitHub's tree listing;
   - the batched reading and checking with save points, the order of work, and the concurrency limits;
   - the Status card with Refresh and Re-check.
   
   *Why this early:* the first pass needs about half a day of the app running. Started now, it fills up in the background while the next steps are built.
   - *Accepted when:* killing the app mid-batch loses at most one batch and resumes cleanly; an update keeps all progress; thousands of working stations exist within 10 minutes; it never exceeds 20 checks at once, or one per station server.
3. **M3, YouTube in Cinema:**
   - yt-dlp (nightly, self-updating, Node, the optional token helper, the optional cookies);
   - the fast-start HLS and the cache;
   - captions, chapters and SponsorBlock;
   - the Status card.
   
   *Why before Music:* Music and Karaoke fetch their audio the same way.
   - *Accepted when:* a pasted link plays on both screens within 5 s, captions reach the guest, and a sponsor segment is skipped.
4. **M4, Music:**
   - the audio path, queue, sync and gapless playback;
   - the stage (artwork and visualizer) and the transport;
   - YouTube Music search, the local folder (only when set), and the guest as an equal;
   - Radio (YouTube Music's), sleep timer, dedications, likes, lock-screen controls.
   - *Accepted when:* songs change on both screens within 100 ms of each other, the guest's lock screen shows the song, and the visualizer stays within budget on a phone.
5. **M5, Internet radio's screens and tuner:**
   - the browsing views and search;
   - the server tuner with live sync on the shared clock;
   - now-playing titles, checks from use, and ♥ a song to the queue.
   - *Accepted when:* both hear a station within 0.15 s of each other; a dead station is replaced within 3 s (median), and the wait never exceeds 8 s; and no folder or file name appears anywhere.
6. **M6, Lyrics:**
   - the source chain (QQ Music, Kugou, NetEase, LRCLIB) with settings, Fix lyrics, and timing;
   - readings (pinyin, jyutping, romaji, Korean) and translation;
   - shown in Music's Lyrics stage and tab.
   
   *Why before Karaoke:* karaoke depends on it, and Music tests it on many songs first.
   - *Accepted when:* a Mandopop, an English, a Japanese anime and a Cantonese song each show correct readings and translations for a checked sample.
7. **M7, Karaoke core:**
   - separation behind the cat loading screen, and preparing ahead;
   - the stage (the wipe, readings, translation, duets, the marquee frame);
   - the mic with monitoring and effects, the voice link, and latency compensation;
   - the sing queue, search, filters, collections, Surprise me.
   - *Accepted when:* the wipe is within 50 ms of the vocal stem's word onsets, measured in a test, and the listener hears the singer on the beat (offset within 30 ms of measured).
8. **M8, The karaoke show:**
   - the shared performance (local takes, the aligned mix, download for 15 minutes, then deletion);
   - the collaborative score with live judgments on both screens;
   - the casino effects and the score card;
   - scores kept and the Hall of fame;
   - key and tempo, guide vocal, practice.
   - *Accepted when:* both screens show each line's judgment at the same moment; the mixed recording lines both voices up within 20 ms; a skipped song leaves no recording and no score; and the effects stay within the frame budget on a phone.
9. **M9, Polish and a full run on real devices:** the laptop, the guest's iPhone and Huawei phone, and an evening in China.

**How each step is tested:** browser tests in the existing style. The outside services are faked with stand-in servers: YouTube, YouTube Music, the four lyrics sources, GitHub (for the radio collection), radio stations (good, dead and silent ones) and the separator, as for Jellyfin, OpenSubtitles and Whisper before.

### 22.13 Later possibilities (not planned)

- Spotify as a catalogue (22.2.1).
- More karaoke collections, shared from the songs you sing most.
- Video karaoke: the song's music video behind the lyrics, when it has one.

### 22.14 The host's answers (2026-10-26)

1. **Spotify:** skip for now.
2. **YouTube with ffmpeg:** yes, at the host's own risk. Cookies: an option, off by default.
3. **Lyrics:** NetEase, plus better sources and backups. Done as QQ Music and Kugou (word-timed), NetEase and LRCLIB, ordered by language and configurable.
4. **Vocal separation:** fine, with a cute cat loading screen.
5. **Readings:** all four.
6. **Recording and scoring:** one shared performance per song.
   - It starts when the song is ready and playing, and ends with it.
   - It's discarded if the song is switched part-way.
   - Both can download it, then it's deleted shortly after.
   - Scores are kept.
   - It scores the two of you together.
   - The effects are flashy and casino-like, production grade.
7. **A local music folder:** settable; hidden when not set.
8. **The radio collection:** the server keeps its own compact copy (the catalogue only), with everything except the "everything" files, and `+checked+` favoured.
9. **The first radio check:** in batches throughout, with save points that survive stops and updates, so it's only done once, and usable before it's complete.
10. **Permissions:** in Music, the guest is an equal. Only the host switches modes; the guest's tap asks the host.
11. **Tints:** blue for Music and warm yellow (from the palette) for Karaoke, with music-note and star particles.
12. **Cache sizes:** fine.
13. **Not doing:** Our memories and Our year.
14. **Added:** Audio settings (input and output, tests, noise suppression), and cats over a calm visualization when nothing plays.
15. **No sounds while a song plays,** only on the score card afterwards.
16. **The cats are one small, consistent cast** (Mochi, Boba and Sesame), doing different actions wherever they appear, not random pictures.

## Appendix A — Protocol and API reference

### A.1 Socket events (namespace `/ws`)

**Client → server**

| Event | Payload | Ack | Notes |
|---|---|---|---|
| `time` | `t0: number` | `serverNow: number` | Clock sync |
| `join` | `{ roomId, role, token, device: { engine, ua, lang } }` | `{ ok, error?, role, title, tracks, state, settings, peer, addresses, names, guestUrls? }` | Takes over the seat |
| `control` | `{ action, position, playing?, sentAt, startAt? }` | `{ ok, state }` | 8.5 |
| `report` | `{ position, playing, stalled, seq, sentAt, duration? }` | — | Host only; `duration` feeds history (13.5) |
| `status` | `{ phase, drift?, buffer?, engine?, quality?, muted?, liveLatency? }` | — | |
| `title` | `{ titleKey \| null, resume?, startNow? }` | `{ ok, resumedAt }` | Host only. `null` stops playing. `resume` (default true) starts at the saved position. `episode { videoId }` is the 2.0 name, still accepted |
| `library` | — | `{ ok, full, items, continueWatching, libraryOnline }` | Host: everything. Guest: watched together, or everything if allowed |
| `watchlist:add` | `{ titleKey? , note? }` | `{ ok, duplicate? }` | Either person; a note alone is a typed request |
| `watchlist:remove`, `watchlist:move` | `{ id }`, `{ id, dir: -1\|1 }` | `{ ok }` | Remove: host or whoever added it. Move: host |
| `upnext` | `{ state: start\|cancel, titleKey?, seconds? }` | — | Host only; relayed to the guest |
| `profile` | `{ name }` | `{ ok, profiles }` | Display names (13.2) |
| `settings` | `{ guestControl?, waitForEachOther?, autoplayNext?, guestBrowsesLibrary? }` | `{ ok, settings }` | Host only |
| `chat` | `{ clientId, kind: text\|photo\|voice, text?, mediaId?, replyTo?, mediaPos? }` | `{ ok, id, at }` | |
| `seen` | `{ upTo: messageId }` | — | |
| `typing` | `boolean` | — | |
| `react` | `{ kind, burst? }` | — | |
| `subtitle:timing` | `{ trackId, offsetMs, stretch }` | `{ ok }` | Shared timing (9.6) |

**Server → client**

| Event | Payload |
|---|---|
| `state` | `RoomState` + `{ cause, action? }` |
| `peer` | `{ role, connected, status?, name?, color? }` |
| `title` | `{ video \| null, state, subtitles, startNow?, resumed?, available? }` (`available`: a waiting library title is ready; also sent as `episode` for 2.0 pages) |
| `watchlist` | `{ items }` |
| `upnext` | as sent by the host |
| `settings` | room settings |
| `addresses` | `[{ origin, kind: permanent\|quick, priority }]` |
| `chat` | message object |
| `seen`, `typing`, `react` | as sent, with `role` |
| `subtitle:timing`, `subtitle:track` | track timing changed / track added or finished processing |
| `job` | `{ id, kind, progress, status }` (host) |
| `kicked` | `{ reason: replaced \| link-reset }` |

### A.2 HTTP endpoints

| Method and path | Who | Purpose |
|---|---|---|
| `GET /api/health` | anyone | Liveness (used by failover) |
| `GET /api/addresses` | anyone with a room token | Address book |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/sessions`, `POST /api/auth/sessions/:id/revoke` | host | Sign-in sessions (implemented 0.8) |
| `GET /api/home` | host | Our room's links and what's playing, plus Continue watching and the watchlist (implemented 0.8) |
| `POST /api/our-room/reset-guest` | host | New guest link (implemented 0.8) |
| `POST /api/rooms/:id/title` | host | Pick what a room plays, from the start page (implemented 0.8) |
| `GET /api/videos` | host | The catalog (implemented; `/api/library` is the planned name) |
| `GET /api/library`, `GET /api/library/search?q=`, `GET /api/titles/:key` | room members | Library and title pages |
| `GET /api/titles/:key/poster` | room members | Posters (proxied, cached) |
| `POST /api/sources` (probe + create), `PUT /api/sources/:id` (refresh link) | host | Pasted links |
| `POST /api/subtitles` (upload or URL), `POST /api/subtitles/search`, `POST /api/subtitles/generate`, `POST /api/subtitles/translate`, `DELETE /api/subtitles/:id` | room members (delete: owner/host) | Section 9–10 |
| `GET /api/subtitles/:id.vtt`, `.ass` | signed | Track files |
| `POST /api/uploads`, `PATCH /api/uploads/:id` (chunks), `HEAD /api/uploads/:id` (resume) | host | Resumable uploads |
| `POST /api/voice`, `GET /api/voice/:id` (signed) | room members | Voice messages |
| `POST /api/photos`, `GET /api/photos/:id` (signed) | room members | Chat photos |
| `GET /api/jobs`, `POST /api/jobs/:id/cancel` | host | Job queue |
| `GET /api/status` | host | Status page data |
| `POST /api/check/report` | room members | Diagnostics results |
| `POST /api/translate` | room members | Chat translation |
| `GET /media/:session/...` | signed | Jellyfin HLS/MP4 proxy |
| `GET /link/:source/...` | signed | Link relay |
| `GET /live/:session/...` | signed | Screen share HLS |
| `GET /api/video/:id/:variant` | signed (was open in 2.0) | Prepared files |

---

## Appendix B — Configuration reference

All keys from 2.0 remain (`HOST_PASSWORD`, `TUNNEL_MODE`, `DOMAIN`, `CLOUDFLARE_TUNNEL_TOKEN`, `USE_DUCKDNS`, `DUCKDNS_*`, `COMPOSE_PROJECT_NAME`, `DATA_DIR`, `ROOM_IDLE_TTL_HOURS`, `QUICK_TUNNEL_LOG_PATH`, `TRANSLATE_URL`), plus those in 5.5. `TUNNEL_MODE` gains `cloudflare-multi` (named tunnel with several hostnames, plus quick tunnel), which becomes the default for the China setup.

---

## Appendix C — Target file layout

```text
baby-streams/
├── server.js
├── lib/
│   ├── app.js                every HTTP route (framework-free, D-42)
│   ├── http/kit.js           router, bodies, static files, rate limits, security headers
│   ├── history.js            history, watchlist, title cache
│   ├── db.js                 SQLite access and migrations
│   ├── rooms.js              room state machine (2.0, extended)
│   ├── realtime.js           socket events
│   ├── addresses.js          address book, quick-tunnel discovery
│   ├── signing.js            signed URLs
│   ├── auth.js               host sessions, rate limiting
│   ├── providers/
│   │   ├── jellyfin.js       Jellyfin adapter
│   │   ├── prepared.js       offline pipeline output
│   │   └── links.js          pasted links: probe, relay, rewrite, SSRF rules
│   ├── live/screenshare.js   ingest → ffmpeg → HLS
│   ├── subtitles/            ingest, encodings, parse, convert, timing, OpenCC
│   ├── jobs/                 queue, whisper, translate, prepare
│   └── status.js
├── public/
│   ├── index.html  watch.html  check.html  status.html  setup.html
│   ├── sw.js                 service worker
│   ├── css/                  base, home, player, panels
│   ├── js/
│   │   ├── sync-core.js      (2.0, extended)
│   │   ├── engine/           hls, native, mp4, ladder, compat
│   │   ├── subtitles/        dom renderer, ass bridge, native tracks, timing UI
│   │   ├── net/              address book, failover
│   │   ├── player.js  home.js  check.js  status.js  i18n.js
│   └── vendor/               hls.js, JASSUB, OpenCC (pinned, with licenses)
├── workers/whisper/          faster-whisper worker image
├── scripts/                  add-video (HLS packages), maintenance
├── tests/                    unit, simulation, e2e harness, fixtures (GBK/Big5 subtitles, playlists, Jellyfin responses)
├── docs/SPEC.md              this document
└── data/                     database, subtitles, voice, photos, backups (not in git)
```

---

## Appendix D — Device test checklist

Run on each real device available (at minimum the host's phone and the guest's phone), in both languages where relevant:

1. Tap the guest link in a WeChat message. If WeChat shows a warning, follow the copy-as-text instructions. Run `/check` inside WeChat; then use ••• → 在浏览器中打开, add to the home screen from the Huawei Browser (or whichever browser the phone has), reopen from the icon, and run `/check` again.
2. `/check` — all green or explained.
3. Start playback while the host is already playing: starts muted and in sync; Tap for sound works.
4. Host seeks forward, back, pauses, resumes: guest follows (watch the stats overlay drift).
5. Switch subtitles, add a second subtitle, change size; enter full screen; subtitles still visible.
6. Rotate to landscape: immersive player; open chat drawer; send a message with a Chinese keyboard.
7. Record and play a voice message.
8. Lock the phone for 30 s, unlock: back in sync within 5 s.
9. Toggle airplane mode for 10 s mid-playback: recovers without a reload.
10. Watch a screen share for 2 minutes.
11. Leave the app in the background for 5 minutes, return: reconnected and in sync.

---

## Appendix E — Notable problems already solved (for reference)

| Problem | Cause | Fix |
|---|---|---|
| Host's seeks jumped back, sometimes stuck | Host reconciled itself against stale or skewed server broadcasts | Host never corrected; seq ordering; host reports |
| Constant small desync | Device clocks compared directly | NTP-style server clock estimate |
| Host's first action after load not broadcast | "Suppress" flags armed but never consumed | Programmatic changes never broadcast; flags removed |
| Guest ran ahead during host buffering | Server assumed perfect playback | Host stall reports freeze the timeline |
| Mobile started at 0 and ignored sync | Corrections skipped while buffering; load races | Follow controller always runs; start at the right spot; muted autoplay fallback |
| Double freeze after slow seeks | Cooldown measured from issue | Measured from landing; first seek cost replaces the guess |
| Guest lagged after play from pause | Play arrives a network delay late | Pre-play alignment (2.0), synchronized start (3.0) |
| Old quick-tunnel address in guest links | Regex without `/g` read the first (oldest) address | Take the last match from the log tail |
| NVENC "Cannot load libnvidia-encode.so.1" | WSL2 GPU library bridge not mounted | Mount `/usr/lib/wsl/lib` + `LD_LIBRARY_PATH` |
| GPU failing only sometimes | Script run from Git Bash, not WSL2 | Detection and a clear message |
| GPU "worked" but encoding was slow | Silent fallback to CPU | Visible checks and messages |
| Container couldn't find `add-video.js` | Zip extracted into a differently named folder → separate Compose project | `COMPOSE_PROJECT_NAME` pinned |
| `.env` values not matching | Windows CRLF line endings | Strip `\r` before parsing |
| Cancelled jobs left files behind | Missing cleanup paths, `process.exit` bypassing handlers | Revert logic + signal handlers + incoming cleanup trap |
| `videos/incoming` filled up | Inputs never removed | Removed on success, failure and cancellation |
| Spinner stuck after seeks | In-buffer seeks don't fire `playing` | Clear on `seeked`/`timeupdate` |
| Second tab fought the first for the seat | Kick notice lost; old socket could still act | Delayed disconnect; seat ownership checked on every event |
| Theater mode overlapped the video | Grid row sized before aspect ratio resolved | Explicit player height |
| Links died on every restart | Rooms only in memory | Persistent rooms |
| New videos needed a restart | Library scanned once | Polling rescans |

---

## Appendix F — Change log

| Version | Date | Changes |
|---|---|---|
| 0.93 | 2026-10-30 | D-205 |
| 0.92 | 2026-10-28 | D-203, D-204 |
| 0.91 | 2026-10-28 | D-202 |
| 0.90 | 2026-10-28 | D-201 |
| 0.89 | 2026-10-28 | D-199, D-200 |
| 0.88 | 2026-10-28 | D-198 |
| 0.87 | 2026-10-28 | D-197 |
| 0.86 | 2026-10-28 | D-196 |
| 0.85 | 2026-10-28 | D-195 |
| 0.84 | 2026-10-28 | D-194 |
| 0.83 | 2026-10-28 | D-193 |
| 0.82 | 2026-10-28 | D-192 (Part 23) |
| 0.81 | 2026-10-28 | D-191 |
| 0.80 | 2026-10-28 | D-190 |
| 0.79 | 2026-10-27 | D-189 |
| 0.78 | 2026-10-27 | D-188 |
| 0.77 | 2026-10-27 | D-187 |
| 0.76 | 2026-10-27 | D-186 |
| 0.75 | 2026-10-27 | D-185 |
| 0.74 | 2026-10-27 | D-184 |
| 0.73 | 2026-10-27 | D-182, D-183 |
| 0.72 | 2026-10-27 | D-180, D-181 |
| 0.71 | 2026-10-27 | M5 (D-179) |
| 0.70 | 2026-10-27 | D-178 |
| 0.69 | 2026-10-27 | D-175–D-177 |
| 0.68 | 2026-10-27 | D-174; the sleep timer confirmed |
| 0.67 | 2026-10-27 | D-172, D-173 |
| 0.66 | 2026-10-27 | Music's queue and screen (D-171) |
| 0.65 | 2026-10-27 | M4 begun (D-170) |
| 0.64 | 2026-10-27 | D-169 |
| 0.63 | 2026-10-27 | YouTube kept compact (D-168) |
| 0.62 | 2026-10-27 | D-167 |
| 0.61 | 2026-10-27 | Fixes from the host's second report (D-165–D-166) |
| 0.60 | 2026-10-27 | Heavy work off the main thread (D-164) |
| 0.59 | 2026-10-27 | Fixes from the host's report (D-161–D-163) |
| 0.58 | 2026-10-27 | M3: YouTube in Cinema; case-safe names on disk |
| 0.57 | 2026-10-27 | M2: the radio catalogue builder |
| 0.56 | 2026-10-27 | M1 complete: the cat cast, Audio settings, lock-screen controls |
| 0.55 | 2026-10-27 | M1 begun: modes, requests, tints, particles; the colour-restart fix |
| 0.54 | 2026-10-26 | Sounds only after the song; the cat cast and its style (D-153) |
| 0.53 | 2026-10-26 | Part 22 rewritten with the host's answers; build order finalised (M1–M9) |
| 0.52 | 2026-10-26 | Radio updates and re-checks on demand (D-150) |
| 0.51 | 2026-10-26 | 22.6.4 rewritten: a self-checking station catalogue browsed like music (D-149) |
| 0.50 | 2026-10-26 | Faster dead-station handling (D-148) |
| 0.49 | 2026-10-26 | 22.6.4 internet radio specified (index, browsing, the server tuner, live sync on the shared clock) |
| 0.48 | 2026-10-26 | Part 22 specified: room modes (Cinema, Music, Karaoke), YouTube in Cinema and Music, the karaoke pipeline and microphone, more ideas; decisions for the host in 22.13 |
| 0.1 | 2026-10-23 | First full draft: situation, 2.0 record, research, 3.0 design for reachability, media, sync, subtitles, automatic subtitles, screen sharing, communication, rooms, UI, devices, security, performance, operations, tests, roadmap, risks and decisions |
| 0.2 | 2026-10-23 | Answered Q1, Q3, Q4, Q7. Added 15.5 (Xiaomi + WeChat primary setup), WeChat link handling (6.6), Downloads library rules and guest library privacy (7.4, 13.3), risks R15–R16, decisions D-14–D-16; chat stays unstored (D-07); R8 lowered |
| 0.3 | 2026-10-23 | D-17–D-21; synchronized-start lead counts both network legs (8.12.2, 8.14); quick-tunnel-only behavior (6.2); progress tracked in `docs/PROGRESS.md` |
| 0.4 | 2026-10-23 | Subtitle system built; sync refinements D-22–D-24; fetcher fix D-26; parameter table updated |
| 0.5 | 2026-10-23 | Huawei is the guest's phone (15.5 rewritten, tier 1); pasted links implemented (D-28–D-30); stats overlay built |
| 0.6 | 2026-10-23 | Live-stream sync (8.10 implemented), link replacement, stream subtitle import; D-31–D-34 |
| 0.7 | 2026-10-23 | Phase 4 Jellyfin implemented (D-35–D-39); Jellyfin 12 facts recorded in 7.4 |
| 0.8 | 2026-10-24 | Phase 5 core implemented: SQLite storage, host sign-in sessions, Our room, in-room library, watchlist and requests, history and Continue watching, show grouping, next-episode autoplay; framework-free HTTP; title cache (D-40–D-50). Fixed contradictions: chat retention in 16.4 (now matches D-07); Xiaomi→Huawei in 6.6, Phase 1, Appendix D; D-14 marked superseded; title-key format in 7.1 |
| 0.9 | 2026-10-24 | Adaptive quality for library streams implemented (7.8, D-51–D-52) |
| 0.10 | 2026-10-24 | Chat moment links, replies, Seen; voice messages (12.1–12.2); sync: correcting jump and host report after a jump (8.6–8.7); Wait for each other (8.12.1); D-53–D-56 |
| 0.11 | 2026-10-24 | Title pages and Hide from guest (13.3, D-57); status page (18.3) |
| 0.12 | 2026-10-24 | Screen sharing over HTTPS (11.2, D-58–D-60) |
| 0.13 | 2026-10-24 | Chat photos (12.1); held picture during switches (8.8, D-62); host jumps are brief stalls (8.7, D-61) |
| 0.36 | 2026-10-24 | D-117–D-118 |
| 0.35 | 2026-10-24 | D-116: the AI containers joined the app's network |
| 0.34 | 2026-10-24 | D-114–D-115 |
| 0.33 | 2026-10-24 | D-112–D-113 |
| 0.32 | 2026-10-24 | D-109–D-111 |
| 0.31 | 2026-10-24 | D-106–D-108 |
| 0.30 | 2026-10-24 | D-103–D-105: OpenSubtitles, automatic Chinese for the guest, optional AI translation; the permanent address dropped |
| 0.29 | 2026-10-24 | Part 0: the system as built, exactly. D-100–D-102: per-person audio and subtitles, subtitles for any title and with links, Netflix style, machine-translated Chinese. 9.10 subtitle plan; 20.0 plan updated |
| 0.28 | 2026-10-24 | D-99 |
| 0.27 | 2026-10-24 | D-98 |
| 0.26 | 2026-10-24 | D-97 |
| 0.25 | 2026-10-24 | D-96 |
| 0.24 | 2026-10-24 | D-95 |
| 0.23 | 2026-10-24 | D-93–D-94 |
| 0.22 | 2026-10-24 | D-89–D-92 |
| 0.21 | 2026-10-24 | D-86–D-88 |
| 0.20 | 2026-10-24 | Audit: network-first service worker (D-84), bounded maps, translation status; risk register, ideas and working plan (20.0, D-85) |
| 0.19 | 2026-10-24 | D-83: audio starts on, honest muted start |
| 0.18 | 2026-10-24 | D-79–D-82 |
| 0.17 | 2026-10-24 | Jellyfin login kept with Jellyfin, login failure explained, reset and update scripts (D-75); no home-screen offers on temporary addresses (D-76); removed links leave no trace (D-77); scan and share from the room, title-change safety net (D-78) |
| 0.16 | 2026-10-24 | Screen share: frame timing, presets and robustness (D-71, D-72); settle after reloads (D-73); links from the room (D-74); Library tab sections |
| 0.15 | 2026-10-24 | Controls hide in full screen (D-67); chat grouping (D-68); settings redesign and Invite sheet (D-69); QR codes (D-70) |
| 0.14 | 2026-10-24 | From the first real test: keyframe-aligned Jellyfin segments and hls.js gap handling (D-64); show recognition (D-65); YouTube-style quality menu (D-66); sync v4 measured and withdrawn (D-63) |

---

## Appendix G — Glossary

| Term | Meaning |
|---|---|
| **HLS** | HTTP Live Streaming: video split into short files ("segments") listed in a playlist (`.m3u8`). Works over plain HTTPS. |
| **Master playlist** | An `.m3u8` listing the available qualities, audio tracks and subtitle tracks. |
| **MediaSource (MSE) / ManagedMediaSource** | Browser features that let a script (hls.js) feed video data to the player. iPhone has the managed variant from iOS 17.1. |
| **Transcode / remux** | Re-encoding video into another format / just repackaging it without re-encoding (much cheaper). |
| **NVENC / NVDEC** | NVIDIA's hardware video encoder / decoder. |
| **ABR** | Adaptive bitrate: switching quality to match the connection. |
| **Canonical time** | The shared timeline position that both viewers sync to, independent of tracks or quality. |
| **Drift** | How far a viewer is from where the shared timeline says they should be. |
| **Seek cost** | How long a seek actually freezes playback on a given connection; learned by measuring. |
| **seq** | The number that increases with every playback action; used to discard late messages. |
| **Program date-time (PDT)** | Wall-clock timestamps inside a live HLS stream; allows exact live sync. |
| **Quick tunnel / named tunnel** | Cloudflare tunnels with a random temporary address / a permanent address on your own (free) domain. |
| **WebRTC, TURN, SFU** | Real-time media in browsers; a relay server for connections that can't go direct; a media server that forwards streams. |
| **X5 / XWeb** | Tencent's browser engines used inside WeChat, QQ and QQ Browser. |
| **Video takeover** | When a phone browser replaces a web page's video with its own built-in player. |
| **Service worker** | A script a website installs on the device so the site can open even without a connection. |
| **GFW** | The Great Firewall: mainland China's network filtering. |

## 23. Modes: Play, Explore, Learn (specified 0.82; not yet built)

Three more ways to spend time together, chosen by the host on 2026-10-28 from four proposals (Sleep was set aside). They're written before building, from the host's brief and from what comparable products do (23.2). Everything here MUST work for a guest in mainland China: **every outside service is reached by the host's server, never by the browser** (section 6).

### 23.1 Summary

- **Play** (games for two, green with confetti):
  - **Draw & Guess** (你画我猜): bilingual, answers in either language accepted, a gallery of drawings, and a free "draw together" canvas.
  - **How Well Do You Know Me** (默契问答) and a **Daily Question** whose answers stay hidden until both have answered.
  - **Board games:** Gomoku (五子棋), Connect Four, Reversi, Chinese chess (象棋) and chess. They can be played live or a move at a time across the time difference.
  - **Card games:** Crazy Eights, a bilingual Go Fish, and Memory with their own photos.
  - **Quick games:** Would You Rather (二选一), Truth or Dare (with levels), Word Match (English ↔ Chinese).
  - **A rivalry:** head-to-head records and streaks, plus a shared **game night** record.
- **Explore** (travel together, teal with a compass):
  - **A shared map** served by the host's own server, labelled in each viewer's language, that both can fly around: **follow me**, or side by side with each other's view outlined.
  - **Our places:** homes, places they've been together, places they want to go, memories with photos.
  - **Street-level photos** (Mapillary), and **place guides** (Wikipedia and Wikivoyage, in both languages).
  - **Their two cities' local time and weather**, side by side.
  - **Trip plans** with days, a checklist and a countdown, and **tours** ("show me your city": a recorded walk with notes and voice clips).
  - **Explore Duel:** a two-player "where in the world is this?" game.
- **Learn** (each other's language, purple with drifting characters):
  - Each learns the other's language (host: Mandarin; guest: English) from **their own words**: their chats, the songs they sang, the places they pinned, plus a core course (HSK 1–3; a common-English list).
  - **Spaced repetition** (FSRS) and varied exercises: flashcards, choice, typing, listening, speaking.
  - **Mandarin tone feedback** drawn over the right shape, from the pitch detection Karaoke already has.
  - **Partner features no app has:** "say it for me" (the partner records the word, and their voice becomes the card's audio), message corrections in chat, a daily word exchange with a shared streak, and a language-swap timer on calls.

### 23.2 What similar products do (researched 2026-10-28)

- **Draw-and-guess games (skribbl.io and its kind):**
  - The drawer chooses from **three words**; guessers type guesses in a chat.
  - Hints appear as **blanks for the letters**, filled in as time runs out.
  - Private rooms can have **custom word lists**; writing letters or numbers in the drawing is against the rules.
  - Almost-right guesses are part of the fun.
  - We keep all of that, and add both languages, a "close!" for near misses, and a saved gallery.
- **Couple apps (Paired and its kind):**
  - Built for exactly two people, around **daily questions**, quizzes, and games that test **how well you predict your partner's answers**.
  - Long-distance users value them because they keep "real talks" going beyond a daily recap.
  - One reviewer asked for "**both**" and "**neither**" always to be visible on "who is more likely to…" questions. Another found that **five questions per game is too few** and suggested nine.
  - We take nine per round, both/neither always visible, and answers revealed only when both have answered.
- **Map-guessing games (GeoGuessr's Duels):**
  - One-on-one; both players start with **6,000 health**.
  - The farther guess loses the difference in points. One guess per round; a **15-second timer starts once either has guessed**; a pin left on the map counts when time runs out.
  - A healing round at round 5 (reduced to 50 % after feedback), then damage **multiplied ×2, ×3, ×4…**.
  - Our Explore Duel follows that shape with our own scoring and photos.
- **Self-hosted maps (Protomaps / PMTiles):**
  - An OpenStreetMap basemap as **one file** that a plain web server serves by **range requests**, with no API keys.
  - The whole planet to zoom 15 is about **120 GB**; **each zoom level roughly doubles the size**, so a lower `--maxzoom` shrinks it a lot.
  - `pmtiles extract` cuts out regions by bounding box.
  - Rendering is MapLibre GL JS. OpenStreetMap attribution is required.
- **Street-level photos (Mapillary API v4):**
  - More than **2 billion crowdsourced images in 190+ countries**, read with a free client token; images are found by bounding box, with thumbnails up to 2048 px.
  - **Coverage is patchy**, wherever volunteers happened to capture.
- **Language-exchange apps (HelloTalk, Tandem):**
  - Partners **correct each other's messages** by rewriting them.
  - **Transliteration** (romanised readings), translation, text-to-voice and voice messages.
  - A "language exchange mode" that **says when it's time to switch languages**.
- **Spaced repetition (FSRS):**
  - Models each card by **difficulty, stability and retrievability** (the chance of recall now), and schedules the next review when that falls to about **90 %**.
  - Open and benchmarked; better than the old SM-2 with fewer reviews.
- **Mandarin tones:**
  - Tones are told apart mainly by the **shape** of the pitch contour, not its height.
  - Pitch is normalised by the speaker's own mean (in log), onto the 5-point scale used for Mandarin.
  - **Real-time visual feedback** of a learner's pitch helps them stabilise and learn tones.

### 23.3 Foundations shared by the three

#### 23.3.1 Six modes in the pill

- **Laptop:** the segmented pill shows six modes, each with an icon and a short label: Cinema, Music, Karaoke, Play, Explore, Learn.
- **Phone:** the pill shows the three most recently used modes as icons, plus a **"More" button**. It opens a sheet of all six with a sentence each on what they are. The current mode is always among the three visible.
- **Rules as today:** the host switches; the guest's tap asks the host, with the existing prompt and 15-second rate limit.
  - In Play, Explore and Learn, the guest is **an equal inside the mode** (setting `modeGuestEqual`, on by default), as in Music.
- **Each mode keeps its own state** (`room.modeState.play|explore|learn`) when another is used.
- **Tint and particles:**
  - Play: spring green `#7CE0B5`, with confetti;
  - Explore: teal `#5FD0D8`, with tiny drifting compass stars;
  - Learn: lavender `#B49CF5`, with drifting characters (a, 字, あ… from the two target languages).
- **Shared by every mode:** the call, the chat and presence. The call bar SHOULD offer "talk while you play" when a live game starts and no call is on.

#### 23.3.2 One game engine on the server

- **`lib/play/engine.js`:** a server-authoritative state machine per room. Each game is a module with `setup`, `act(state, role, action)`, `view(state, role)` (each player sees only what they may), `timers`, and `summary`.
- **All rules run on the server;** a page only sends intentions. The server validates every action (whose turn, legal move, inside the time), so a stale, doubled or forged action does nothing.
- **Every state has a sequence number.** A page that misses one asks for the current state; a reconnecting page gets the full view and resumes at once.
- **Timers live on the server,** using the existing clock sync (section 8) for countdowns on screen.
  - Timed answers are judged by **when they were sent**: the page's `sentAt`, corrected by its measured clock offset, and capped at 300 ms of credit. The guest in China, with 200–400 ms of extra round trip, isn't disadvantaged.
- **Live and turn-based:**
  - Every board and card game can be played **live** (both present, optional move clock) or **turn-based across time** (no clock; a move whenever).
  - A turn-based move left for the partner posts a quiet system note in chat ("Your move in Gomoku"). A game waits up to 14 days, then MAY be ended by either player.
- **Game history and results** go to SQLite (`games`, `game_moves`, `results`): replays, the rivalry tally, streaks.
- **Undo and rematch:**
  - "Undo" is a request the other accepts (board games).
  - "Rematch" swaps who starts. "Resign" and "Offer draw" are explicit.

#### 23.3.3 Content in two languages, made safely

- **Every prompt, word and card has English and Chinese** (simplified by default; traditional on request).
- **Curated packs ship with the app** (`lib/data/play/*.json`, `lib/data/learn/*.json`):
  - Draw & Guess words, ~1,500 by category and difficulty;
  - 600+ couple questions in categories and levels;
  - Would You Rather 300, Truth or Dare 300 at three levels;
  - HSK 1–3 words; a 2,000-word common-English list from an openly licensed source (NGSL, CC BY-SA).
- **The local AI** (Ollama, as for chat translation) MAY generate more: personal questions, example sentences, mini dialogues.
  - Generation is **strict** (D-174): a schema, examples, a check pass.
  - Anything that fails validation is dropped, never shown. AI content is marked ✨ and can be reported "not good" (it's then never shown again).
- **Personal content** (from their chats, memories and places) is **opt-in per person** (Settings → Privacy → "Use our chats and memories for games and lessons").
  - It never leaves the host's server; only the local AI reads it.

#### 23.3.4 Through the server, for China

- **Tiles, street photos, place guides, weather, geocoding, AI and speech** all go through the host's server, with caching and rate limits.
- **The browser talks only to the host's own origin.** Libraries (MapLibre GL JS, a panorama viewer) are vendored like hls.js.

#### 23.3.5 Phones and accessibility

- **Every screen is designed phone-first at 360 px wide:** touch targets ≥ 44 px; the mode's main surface never scrolls under a fixed bar.
- **Drawing and maps** set `touch-action: none` on their surfaces so a stroke or pan doesn't scroll the page. A two-finger gesture pans the page on a drawing.
- **Reduced motion** turns off confetti and particles and shortens animations.
- **Sounds** (a tick, a chime, a win jingle) are short, quiet, and off with "Sounds" in Settings. They never play while the call is muted for a karaoke take.
- **The screen stays on** (Wake Lock) during a live game, a tour, a duel and a lesson.

### 23.4 Play

#### 23.4.1 The shelf

- **Play opens on a shelf of game cards:** each has its picture, players (always two), length ("5 min", "a move a day"), and how often they've played it.
- **"Tonight's pick"** suggests one they haven't played lately.
- **The rivalry strip** at the top: games won by each overall and per game, the current win streak, and "game nights" together (days both played live).
- **Turn-based games waiting** show at the top: "Your move: Gomoku (2 days)".

#### 23.4.2 Draw & Guess (你画我猜)

**Behavior.**
- **The round:**
  - The drawer sees **three words** (easy, medium, hard: 1, 2 and 3 points), **each in both languages**, and picks one within 15 s (otherwise the easy one).
  - The guesser sees the canvas and a **hint line**: blanks for the word in the guesser's chosen language, `_ _ _ _ _` or `□ □`.
  - After 30 s, 45 s and 60 s one more letter or character is shown. The round lasts **80 s** (settable 60–120).
- **Guessing:**
  - Guesses are typed into the round's own chat, or said with the mic (speech-to-text, as voice messages).
  - **A guess in either language counts:** the English word, the Chinese word, or its **pinyin without tones** ("xiongmao" for 熊猫).
  - The comparison ignores case, spaces, punctuation, plurals, and a set of listed synonyms per word.
  - **Close guesses get "close!"**, privately: edit distance 1–2 for words over 4 letters, the same first character in Chinese, or the local AI judging "nearly". "Close" is never said for the right word in another form; that counts.
- **Scoring:**
  - The guesser scores `points × (1 + seconds left / 80)`; the drawer scores the word's points when it's guessed.
  - Rounds alternate; a game is 3, 5 or 7 rounds each.
- **Tools:**
  - pen in 3 sizes; 12 colours plus the player's own colour; eraser; fill; undo/redo; clear (with confirm).
  - On phones the tools sit in one bottom row; on laptops, a column.
- **The rule:** no letters or numbers in drawings. It's shown when the word is picked. It's on trust; a guesser MAY flag "letters!", which makes that round score zero.
- **When a round ends,** the drawing is revealed with its word in both languages and saved to **the gallery** (Our room → Drawings), with both names and the date. A drawing can be favourited or deleted.
- **Custom words:**
  - **"Our words":** a list they add to (inside jokes, people, places); and categories (food, animals, places, actions, things at home, China, America).
  - A game can be "Our words only".
- **"Draw together":** a free canvas both draw on at once, each in their colour, with the same tools. It can be saved to the gallery.

**Design.**
- **Strokes** are sent as vectors: points in canvas units 0..1 on a fixed 4:3 board, batched every 40 ms, quantised to 1/4096, simplified (Ramer–Douglas–Peucker, ε = 0.5 px at 1080 p).
  - The server keeps the round's stroke log, and a late or reconnecting page replays it at once.
  - The guesser's page draws incoming strokes smoothed (Catmull-Rom) and **slightly behind** (one batch), so lumpy delivery from China still looks like a moving pen.
- **Drawings are stored as their stroke log** (small, sharp at any size) plus a 512-px PNG for the gallery.
- **IME composition is respected** (`compositionend`) so Chinese input isn't sent mid-word.

**Problems and fixes.**
- **The two can't agree what a word means across languages** (the drawer sees "glasses"; the guesser thinks 杯子): each word pair is curated to one meaning, and the drawer sees both forms to draw the right one.
- **A phone screen is small:** the board keeps 4:3 at the top of the screen, and the tools fold into one row.
- **A slow network sends strokes in bursts:** they're smoothed and drawn slightly behind, as described above.

**Acceptance.**
- A guess in English, Chinese or toneless pinyin all win the round.
- A reconnecting guesser sees the whole drawing so far within 1 s.
- Strokes from a 400 ms, jittery link look continuous.
- The gallery keeps every finished drawing.

#### 23.4.3 How Well Do You Know Me (默契问答) and the Daily Question

**Behavior.**
- **A round is 9 questions,** from a chosen category: everyday, food, childhood, dreams, us, would-you, love, and spicy (off by default, enabled per room by both).
- **The format:** for each question, the **subject** answers about themselves, and the **predictor** guesses their answer.
  - Choice questions have 2–4 options. **"Who is more likely to…" always shows Me, You, Both and Neither.**
  - Short-answer questions get a typed answer; the subject then judges the prediction "right", "close" or "no".
- **Roles swap every question.** Answers are revealed **only when both have answered**, together, with a little animation. A "match" scores 1 point for the pair.
- **The pair's score** for the round is a **"in sync" percentage** with a badge (80 %+: "Mind readers"). They're shared scores, not against each other.
- **The Daily Question:**
  - One question a day for both. Each writes an answer; **neither sees the other's until both have answered**.
  - Then both answers show side by side, each with its translation, and a "talk about it" button that posts both into chat.
  - The day turns over at **4 a.m. in each person's own time zone**, so "today" is each one's day. The question of a day stays answerable until the other has answered it too, then the next one comes.
  - A shared streak counts days both answered. A day off doesn't break it if they answer the next day, once a week (a "freeze").
- **"Our story" questions** (opt-in, local AI): "Where did we first video-call?", from their own Our room memories and history, with dates and places. The answer key comes from those records.

**Problems and fixes.**
- **The order of answering can leak an answer** (one sees the other typing): only the fact that the other has answered is shown, never the content.
- **Translation spoils a free answer** (the subject's answer shown translated before the predictor has answered): translations appear only at the reveal.
- **Time zones make "today" differ:** each person's day is their own, as above.

#### 23.4.4 Board games

- **The games:**
  - **Gomoku** 15×15, free rules by default, or Renju-lite (no double three for black);
  - **Connect Four**;
  - **Reversi**;
  - **Chinese chess** (象棋), with pieces labelled in characters and an optional "pictures" set for the learner;
  - **chess**, with standard rules, castling, en passant, promotion, and draws by repetition and the 50-move rule.
- **Each has:**
  - the last move highlighted, legal moves shown on tap (optional), a move list, undo by request, rematch;
  - optional clocks (3, 5 or 10 minutes a side, or none), resign, and offering a draw.
- **Turn-based play** (23.3.2) is the default when the partner isn't in the room.
- **The rules engines** are pure modules (`lib/play/games/*.js`) with full move validation and win detection, unit-tested with known positions (perft counts for chess; Xiangqi flying-general and checks).
- **Problems:**
  - two taps on a phone arriving out of order: actions carry the state's sequence number; a stale one is refused, and the page shows the current board;
  - a lost connection mid-clock: the clock pauses after 10 s offline and says so on both pages.

#### 23.4.5 Card games

- **Crazy Eights:** a classic shedding game, with no brand names or art.
- **Go Fish, bilingual:**
  - the cards are word pairs, one half in each language (猫 / cat), drawn from **each player's Learn deck**;
  - you ask in the language you're learning, and pairs score.
  - It's a game and a lesson at once (it records reviews in Learn, softly).
- **Memory (Concentration):** with their own photos from Our room (opt-in), or picture sets.
- **Hidden hands:** the server deals and keeps hands. Each page sees only its own (`view(state, role)`); a shuffle uses a server-side CSPRNG.

#### 23.4.6 Quick games

- **Would You Rather (二选一):** both pick; reveal together; a "why?" prompt to talk.
- **Truth or Dare:** levels sweet, playful and spicy (spicy off by default). A dare can be "done on camera" with a button that starts the call's video. Skip is always allowed.
- **Word Match:** 8 pairs (English ↔ Chinese) to match against the clock, each from their own Learn deck. Both play the same set at once, and the faster wins.

### 23.5 Explore

#### 23.5.1 The map, served by the host

- **Rendering:** MapLibre GL JS (vendored), with the Protomaps basemap as PMTiles on the host's disk, served by range requests at `/api/map/tiles.pmtiles` (members only; cached).
- **What's downloaded:** chosen in Status → Explore:
  - **the world to zoom 8** (about 1 GB; offered as the default);
  - optionally **to zoom 10** (about 4 GB);
  - plus **detailed cut-outs to zoom 15** around each of "our places" (30 km around each home city; about 50–300 MB each), made by `pmtiles extract` (the go-pmtiles binary, fetched like yt-dlp).
- **Freshness:** it's refreshed at most monthly, on request. Where detail isn't downloaded, the map shows the world layer, with "more detail downloads with Status → Explore".
- **Labels in each viewer's language:**
  - `name:zh` (or `name:zh-Hans`) for a Chinese reader, `name:en` for an English one, falling back to `name`;
  - optionally both ("Paris 巴黎") for a learner, linked to Learn.
- **Attribution** "© OpenStreetMap contributors" is always shown.
- **Phones:** 2D by default; pitch and 3D buildings are laptop-only; the map pauses rendering when hidden.

#### 23.5.2 Looking together

- **Follow me:**
  - One person leads. Their camera (centre, zoom, bearing, pitch) goes to the other ten times a second, and the follower's map **eases** to it rather than jumping.
  - The follower touching the map stops following, with a pill "Following Host · Follow again".
- **Side by side:** each moves freely. The other's view shows as a soft rectangle in their colour, plus their pointer, and "Go to Guest's view" jumps there.
- **"Look here":** a long press drops a ping both see, with a ripple and a sound, and the other's map flies there.
- **Distance and time:**
  - a strip shows both cities' **local time** and **weather now** (Open-Meteo via the server, cached 30 min) and the distance between them ("11,470 km apart");
  - a "midpoint" pin, for fun.
  - **No GPS is used:** the cities come from their profiles.

#### 23.5.3 Our places

- **Pin types:** Home, Together (somewhere they've been together), Want to go, Memory, Food, and Other. Each has its own icon and colour.
- **A pin has:**
  - a name in both languages (from the geocoder or typed), a date or date range, notes, photos;
  - photos are uploaded, or attached from Our room, through the existing upload path, with EXIF location used to suggest the pin;
  - and who added it.
- **Search:** a place search runs on the server (Photon or Nominatim, ≤ 1 request a second, cached 30 days, with an identifying User-Agent as their policies ask), in either language. "Drop a pin here" is always available.
- **Links from Chinese map apps** (Amap, Baidu) carry **GCJ-02 or BD-09** coordinates, offset from WGS-84 by up to ~500 m. They're converted when pasted (the published transforms), so a pin lands where it should.
- **Timeline:** a slider of their relationship's dates shows the pins up to then, and "Play our story" flies from memory to memory in date order, with each one's photo and note.

#### 23.5.4 Street-level photos

- **Opening photos:** a tap anywhere asks the server for the **nearest Mapillary images within 50 m** (falling back to 300 m).
  - It's fetched with the host's client token (`MAPILLARY_TOKEN`).
  - Images are proxied and cached (thumbnail 1024 px on phones, 2048 px on laptops).
- **Viewing:**
  - **The viewer:** a full-stage photo with ◀ ▶ along its sequence, and an arrow showing the direction it faces on a mini-map.
  - 360° images open in a vendored panorama viewer (drag to look). Follow-me carries the photo and direction too.
- **Coverage:**
  - It's crowdsourced and patchy, and especially thin in mainland China. A coverage layer shows where photos exist (Mapillary's coverage tiles, through the server, at low opacity).
  - Where there are none: "No street photos here yet".
- **The token is the host's.** Without one, the feature hides and Status explains how to get one (free).

#### 23.5.5 Place guides

- **A place's card:** a summary, photo and "what to see" from **Wikipedia and Wikivoyage**, in English and Chinese, fetched by the server's REST calls (cached 14 days).
  - Each viewer sees their language, with "show the other language" (for Learn).
  - Wikipedia is blocked in China; through the server it isn't.
- **Its local time and weather**, and "add to a trip".

#### 23.5.6 Trips

- **A trip:**
  - a name, dates, and a **countdown** shown on the home screen ("212 days until Shanghai");
  - **days**, each with ordered stops (pins), shown as numbered markers joined by lines with the distances;
  - a shared **checklist** (passport, gifts…), **notes**, and an optional budget in both currencies (today's rate via the server, cached daily).
- **Both edit live;** changes merge per item (last-writer-wins per field, with an "edited by" mark).
- **Routing:** straight lines and distances only. Proper routes MAY come later (a self-hosted OSRM; public demo servers aren't for apps).

#### 23.5.7 Tours ("show me your city")

- **Recording:** the guide flies to places one by one, and at each adds a note, photos and an optional **voice clip** (the voice-message recorder). The tour is saved with its camera moves.
- **Playing back:** live (the guide narrates on the call, the follower follows) or later, on its own. It's shown as a story: fly, stop, note, voice, next. Tours can be replayed, edited or deleted.

#### 23.5.8 Explore Duel

- **Rounds:**
  - Each round shows **a street-level photo** (from Mapillary, chosen by the server from a pool, 23.5.4); both guess on the map.
  - **One guess each.** When one has guessed, a **15-second** countdown starts for the other. A pin placed but not confirmed counts when time runs out.
  - **The reveal:** the true place, both guesses and their distances, with a line and an animation.
- **Health:**
  - Both start with **5,000 health**. The farther guess loses the difference between the two guesses' points.
  - A round's points are `5000 × e^(−d / 1500 km)`, rounded; within 150 m it's 5000.
  - From round 4, damage is multiplied by ×1.5, ×2, ×2.5…; there's **no healing round**, so games stay short (5–8 rounds).
- **Pools:**
  - "The world" (well-covered places), "Your countries" (the US and China; China has thin coverage, so the pool adds Hong Kong, Taiwan, Macau and well-covered Chinese cities);
  - "Our places" (around their pins), and "Cities" (major cities).
- **How images are chosen:**
  - the server picks **randomly from Mapillary coverage within the pool's areas**;
  - it rejects images that are dark, mostly sky or road, from an indoor sequence, or that show street signs too close (a cheap check: average brightness and edge-density bounds; and no image taken within 200 m of a previous round);
  - it keeps a cache of good candidates per pool.
- **Practice:** solo, the same rounds against the clock, kept as personal bests.
- **Problems:**
  - **a guess that lands at the same moment as the timer's end:** the server's clock decides, with the 300 ms send-time credit (23.3.2);
  - **photos leaking the answer** (a sign in plain words): the guesser MAY skip a round once a game;
  - **slow photos from China:** the next round's photo is fetched during the current one's reveal.

### 23.6 Learn

#### 23.6.1 Each learner

- **A learner profile:**
  - the target language (host: Mandarin, simplified, with pinyin; guest: English);
  - **level** (a 5-minute placement: recognise 30 words of rising frequency, then a few sentences);
  - a daily goal (5, 10 or 20 minutes);
  - **pinyin shown** as tone marks (nǐ hǎo), numbers (ni3 hao3) or hidden;
  - characters simplified or traditional;
  - and a **reminder time** in their own time zone.
- **Both profiles are visible to both.** Each sees the other's progress, and can help (23.6.5).

#### 23.6.2 Their words

- **Where words come from (opt-in, 23.3.3):**
  - **chat messages** that were translated, in the language each is learning;
  - **lyrics of songs they sang** in Karaoke;
  - **places they pinned**;
  - **words from Draw & Guess**;
  - **words added by hand** (from any chat message: long-press → "Learn this").
- **Chinese:**
  - **words are split** by dictionary maximum matching over **CC-CEDICT**: a free Chinese–English dictionary (CC BY-SA), fetched by the server on first use (about 10 MB) and stored locally. Pinyin comes from it, with the tone rules of D-185.
  - **Frequency:** words are ordered by frequency (a public frequency list), and each new word is tagged with its HSK level when it has one.
- **English:** words are lemmatised (simple rules plus an exceptions list), with frequency from the NGSL list; proper names are ignored.
- **Each card has:**
  - the word, its reading, its meaning in the learner's language;
  - **the real sentence it came from** (their own chat line or lyric, with its translation), and an example sentence (the AI's, validated, or the dictionary's);
  - audio: **the partner's recording** if they made one (23.6.5), else a text-to-speech voice.
- **Duplicates** are merged by word and meaning; a word can belong to several sources ("from our chat on 3 May", "from 晴天").

#### 23.6.3 Exercises and a session

- **A session** is the day's goal, mixing due reviews (FSRS) and new words (up to the daily new-word limit, 5–20).
- **Kinds of exercise,** chosen by a card's stability:
  - **Recognise:** the word → choose its meaning (4 choices). New cards start here.
  - **Recall:** the meaning → choose the word, then type it.
    - For Chinese, typing is **pinyin input** (with or without tone numbers) or the device's IME; both are accepted.
  - **Listen:** hear it → pick or type it.
  - **Say it:** read it aloud. Graded by speech-to-text: the recognised text against the word, or its pinyin for Chinese, so a homophone written differently still passes.
  - **Tone check** (Mandarin; 23.6.4).
  - **Sentence:** put a sentence's words in order, then the full sentence typed (for stable cards).
- **Grading:** the learner rates **Again, Hard, Good or Easy** after each card. A wrong answer is Again; a right one, hesitated over (by time), is Hard.
- **Scheduling: FSRS-5 with its published default weights,** and a desired retention of 0.9.
  - The weights can be optimised from the learner's own reviews after 1,000 of them (the published optimiser, run on the server MAY come later).
  - The day starts at **4 a.m. local time**.
- **Short on time:** the session can be closed at any point, and what was done counts. A session can be done offline: due cards for 24 h are prefetched, with reviews sent when online.

#### 23.6.4 Mandarin tone feedback

- **Practising a syllable or word:**
  1. The learner sees the target tones drawn as shapes on the **5-level pitch scale**: 1st 55, 2nd 35, 3rd 214 (a half-third 21 before another tone), 4th 51, neutral short.
  2. They press and say it.
  3. Their voice's pitch (the YIN of Karaoke's `pitch.js`, every 10 ms) is **drawn live over the target**, normalised to their own range.
- **Normalisation:** log-pitch against the learner's own mean and spread, from a 3-second calibration ("say 'a' low to high"), refined over time. Height doesn't matter, only shape, per 23.2.
- **The syllables** are split by speech-to-text word timing when available, else by energy dips. Each syllable's contour is resampled to 10 points and compared with the target shape:
  - by its direction (rise or fall), its curvature (the 3rd's dip) and its start;
  - with tone sandhi applied first (3-3 → 2-3; 不 and 一 changes, D-185).
- **The verdict per syllable:** ✓, "nearly" (a shape within tolerance but weak), or "sounds like 2nd tone" (the closest other shape). It's shown under each character, with a replay of the target audio and their own.
- **Problems:**
  - **a noisy room:** only frames with clear pitch (YIN confidence) count; under 40 % voiced, "say it again, a little louder";
  - **a high or low voice:** normalisation handles it;
  - **a word said too fast:** each syllable needs at least 80 ms of voice, else "a little slower".

#### 23.6.5 Learning together (what only they have)

- **"Say it for me":**
  - On any card, ask the partner to record it.
  - It appears on their screen as a small request; they record it, a native speaker for the other's language.
  - The recording becomes that card's audio, labelled with their name. **The partner's voice teaches the word.**
- **Corrections in chat:**
  - **Correcting:** a long press on the partner's message (in the language the partner is learning) offers **"Correct"**. The corrected version shows under the original with the changes marked (removed struck through; added underlined), plus an optional note.
  - **Turning it into cards:** the learner can turn the correction into cards ("Learn this").
  - Corrections are gentle by design: never shown to others, and they can be dismissed.
- **The daily word exchange:**
  - Each day, each sends **one word or phrase from their own language** that they used or love, with a recording and an optional photo. It lands in the other's deck.
  - The shared streak counts days both sent one (with one weekly freeze), shown as a little flame in both their colours.
- **The language-swap timer:** on a call, "Practice mode" alternates languages every 10 minutes (settable), with a gentle chime and a banner: "Now in 中文", "Now in English".
  - In the chat, words typed in the language of the moment get a small "✓ practice" mark.
- **Morning words:**
  - The partner's morning greeting in the learner's target language, shown at **the partner's** local morning: "It's 7:12 for Guest: say 早上好!".
  - A tap sends it, with a voice clip if the learner says it (graded).

#### 23.6.6 Progress

- **Per learner:**
  - a streak with a weekly freeze; minutes today against the goal; reviews; accuracy;
  - **words known** (cards with retrievability ≥ 0.9 now);
  - a calendar heatmap; and a weekly summary, in both languages, on Sundays.
- **Together:** a **"both hit our goal"** day count, and milestones (100 words each, a 30-day streak), with Play's confetti.
- **Gentle by default:** no leaderboards against others, no losing hearts; a missed day says "welcome back", not "you broke it".

#### 23.6.7 Problems and fixes

- **Speech-to-text "corrects" a learner's mistakes into right words** (it guesses well): for "Say it", the speech model gets the **target word** as context only for spotting a homophone, not to steer; and tones are graded separately (23.6.4).
- **Text-to-speech voices differ by device** (some phones have no Chinese voice):
  - the server makes **speech once per card** with a local voice model (Piper, a small open text-to-speech, models fetched once) and caches it;
  - the browser's own voice is the fallback;
  - a partner's recording beats both.
- **Splitting Chinese text into words is imperfect:** dictionary maximum matching plus a "doesn't look right" button on a card that removes it; the AI MAY propose a better split.
- **Harvested words can be unsuitable** (names, slang, typos): proper names and very rare tokens are dropped, and every harvested card is "new", seen once before it enters reviews, with "don't learn this" a tap away.
- **Time zones and "today":** each learner's day starts at 4 a.m. in their own zone; reminders follow their zone.
- **A poor connection:** prefetch and offline review (23.6.3).

### 23.7 Cross-cutting problems and fixes

| Problem | Fix |
|---|---|
| The guest is in mainland China (Google, Wikipedia, Mapillary blocked or slow) | Every outside call goes through the host's server, cached; the browser only talks to the host (23.3.4). |
| 200–400 ms more round trip for the guest | Server-side timers; answers judged by send time with clock-sync correction, capped credit (23.3.2); smoothed strokes (23.4.2); eased map following (23.5.2). |
| A dropped connection mid-game | Sequence-numbered state; a full view on reconnect; live clocks pause after 10 s offline (23.3.2, 23.4.4). |
| The time difference (about 12–13 h) | Turn-based games with chat notes (23.3.2); the Daily Question and Learn's days per person's zone; morning words at the partner's morning (23.6.5). |
| Disk use (maps) | The world to zoom 8 by default (about 1 GB); detail only around their places; sizes shown before downloading (23.5.1). |
| Content that's wrong or unkind (AI) | Strict generation and validation; ✨ marks; "not good" removes it forever; curated packs first (23.3.3). |
| Privacy (chats, photos and places used for games and lessons) | Opt-in per person; the local AI only; never leaves the host's server (23.3.3). |
| Disputed borders and names on the map | The basemap's boundaries are drawn faint, with no border labels; place names follow the viewer's language (23.5.1). |
| Copyright (game names, card art) | Generic names (Crazy Eights, not a brand); original art; word lists and dictionaries with open licences (NGSL, CC-CEDICT); attribution shown where required. |
| Phones: small screens, touch | Phone-first layouts; `touch-action: none` on drawing and maps; one-row toolbars (23.3.5). |

### 23.8 Data and interfaces (outline)

- **SQLite tables:**
  - `games(id, room, kind, state_json, seq, status, started_at, ended_at)`, `game_moves(game, seq, role, action_json, at)`, `results(room, kind, winner, scores_json, at)`;
  - `drawings(id, room, word_en, word_zh, by, strokes_blob, png, at, fav)`;
  - `questions_seen(room, qid, at)`, `daily_answers(room, day_host, day_guest, qid, role, text, at)`;
  - `places(id, room, kind, name_en, name_zh, lat, lon, date_from, date_to, notes, photos_json, by, at)`, `trips(id, room, name, from, to, json)`, `tours(id, room, by, json, at)`;
  - `learners(room, role, target, level, goal_min, pinyin, script, remind_at, tz)`, `cards(id, room, role, word, reading, meaning, source_json, audio, stability, difficulty, due, state, reps, lapses)`, `reviews(card, at, rating, elapsed, scheduled)`;
  - `corrections(id, room, msg_id, by, text, note, at)`, `exchanges(room, role, day, word, audio, photo, at)`.
- **Socket events:**
  - `play:start|act|undo|rematch|resign`, `play_state` (with `seq`);
  - `explore:camera|ping|follow`, `explore_camera`;
  - `place:add|edit|delete`, `trip:edit`, `tour:save|play`;
  - `learn:review`, `learn:say-for-me`, `learn_request`, `chat:correct`.
- **HTTP routes:**
  - `/api/map/tiles.pmtiles` (range; members only); `/api/map/search`; `/api/map/street?lat&lon`; `/api/map/street/img/:id`; `/api/map/guide?title&lang`; `/api/map/weather?lat&lon`;
  - `/api/learn/tts/:card`; `/api/learn/dict/:word`.
- **Settings (.env):** `MAPILLARY_TOKEN`, `MAP_MAX_ZOOM` (8), `PMTILES_DIR`, `CEDICT_URL`, `PIPER_VOICES`.

### 23.9 Build order

1. **P1, the foundations:** six modes in the pill (and More on phones); the game engine with sequence numbers, reconnects and server timers; the shelf and rivalry; Would You Rather (the simplest game, to prove the engine).
2. **P2:** Draw & Guess with the gallery and Draw together.
3. **P3:** How Well Do You Know Me; the Daily Question.
4. **P4:** board games (Gomoku, Connect Four, Reversi first; then Chinese chess and chess), live and turn-based.
5. **E1:** the map served by the host (PMTiles download in Status, labels per language), follow me, side by side, look here, the time and weather strip.
6. **E2:** our places, search, the GCJ-02 conversion, the timeline.
7. **E3:** street photos (Mapillary); place guides.
8. **E4:** trips and tours.
9. **E5:** Explore Duel.
10. **L1:** learner profiles; CC-CEDICT and the course lists; cards from their words; FSRS sessions with recognise and recall.
11. **L2:** listen and say-it (speech-to-text); text-to-speech (Piper); "say it for me".
12. **L3:** tone feedback.
13. **L4:** corrections in chat, the daily exchange, the swap timer, morning words; progress.
14. **P5:** card games (Go Fish from Learn decks, Memory with photos, Crazy Eights); Truth or Dare; Word Match.

### 23.11 The build plan (2026-10-28, D-197)

In order; each step a release (built, tested on a laptop and a phone, every suite run, packaged):

1. **Explore:**
   - **E1** (done, D-197): the map through the host's server; looking together; homes; time and weather.
   - **E2** (done, D-198): our places (pins with types, notes, photos, dates; search through the server; the GCJ-02/BD-09 conversion for links from Chinese map apps; the timeline and "Play our story").
   - **E3** (done, D-198): photos of a place (**Wikimedia Commons by coordinates, without a token**; Mapillary's street photos when the host adds a token) and place guides (Wikipedia, both languages; Wikivoyage MAY follow).
   - **E4** (done, D-199): trips (days, stops, a checklist, a countdown) and tours ("show me your city", with voice clips).
   - **E5** (done, D-200): Explore Duel (Wikimedia or Mapillary photos; health; a 15 s timer once one has guessed).
2. **Learn** (both beginners; pinyin and audio always on at first):
   - **L1** (done, D-201): learners; CC-CEDICT (fetched by the host's server) and a hand-written starter course each way; cards from their own words (chats, places, drawings; lyrics next); FSRS sessions.
   - **L2:** listening and speaking (speech-to-text); voices (Piper, fetched once); "say it for me".
   - **L3:** Mandarin tone feedback.
   - **L4:** corrections in chat; the daily word exchange; the language-swap timer; progress.
3. **More games, the host's choice** from 0.x "More games proposed". Hidden-information ones (Battleship, a "secret words" duet) fit the engine already.
4. **Throughout:** the full suite and screenshots each release; the phone's "More" sheet when a sixth mode (Learn) arrives.

### 23.10 Questions for the host

1. **Play:** which games first after Would You Rather (the order above, or another)? Should the spicy level of questions and dares be offered at all?
2. **Explore:**
   - Is about 1 GB of disk for the world map fine, with optional detail?
   - Can you create a free Mapillary token (mapillary.com/developer) for street photos?
3. **Learn:**
   - How much Chinese do you know now, and how much English does she?
   - Is it okay to fetch CC-CEDICT (about 10 MB) and a small Piper voice for each language (about 60 MB each)?
4. **Privacy:** may games and lessons use your chats, memories and places (each of you can turn this off)?
5. **Reminders:** what time should daily reminders come, for each of you?

**Answered (2026-10-28):**
1. **The map:** 1 GB and more is fine.
2. **Street photos:** a Mapillary token can be had, but Explore MUST work without one. Then a place's photos come from **Wikimedia Commons** (openly licensed, found by coordinates), and Explore Duel uses them too.
3. **Levels:** **both are complete beginners.** Learn starts from the first words, with pinyin and audio always on until a card is stable.
4. **Downloads** of anything needed are fine.
5. **Privacy:** games and lessons may use their chats.
6. **Reminders:** none; the app is up when they plan to use it. Learn's "morning words" stay in-app only.
7. **Every game MUST make sense on a phone and a laptop.**
