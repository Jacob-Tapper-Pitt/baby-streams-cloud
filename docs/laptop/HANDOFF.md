# Handoff — where things stand (spec v0.93, D-205)

Read this first in a new session, then `docs/PROGRESS.md` ("Next session — plan") and `docs/SPEC.md` §0 (the as-built record, newest first).

## The state

- **Done:** M1 (modes), M2 (the radio catalogue), M3 (YouTube), M4 (Music: queue, stage, visualizer, levelling, sleep timer, dedications, Radio from mixes, likes and "Ours", YouTube Music search, the host's own folder), M5 (Internet radio: Radio tab, the server's tuner, sync at now − 10 s, ICY titles), M6 part 1 (lyrics from LRCLIB and NetEase; the Lyrics stage).
- **Also done:** chat translation rebuilt (D-174), memory and CPU (D-178), translucent surfaces (D-180).
- **Tests at the last release:** unit 190/190, and about 25 browser suites passing (see the session log).

## Next, in order

**Part 23 is complete** (Play, Explore, Learn: D-193 to D-204), and every browser suite passed in a sweep (D-204). Next:
1. **Try it on the real devices** (the guest's Huawei phone over the tunnel): tones from a real voice; the language swap across a day; Explore's tiles from China; the voice (Piper's first download, about 130 MB).
2. **The host's pick of more games** (spec 0.x "More games proposed").
3. **Vector maps** (PMTiles and MapLibre) when they can be vendored (the viewer's interface would stay).

Running the browser suites: `tests/e2e/browser/run_all.py a b`, two or three at a time on a one-core machine (the heavy Karaoke ones alone when a batch runs out of time); sync with its delay (`run.sh sync_e2e.py 150 100`). Explore's and Learn's suites need `E2E_FAKE_YT=1`; Learn's voice `E2E_FAKE_WHISPER=1` too.

## Waiting on the host

- **Album art:** if Music's search still shows video thumbnails, the line "[youtube] album art from …: …" from Status → Recent problems.
- **Cinema's audio (D-188):** the film with Italian, English and Japanese: is English heard, and does switching work?
- **Real-device checks (after D-186):** radio on the phone (no more cut-outs or repeats?); the visualizer on the phone (it should now move with the music, from the server's envelope); Karaoke's music video on the laptop; and the earlier ones: radio in sync between the laptop and the phone; the visualizer on the Huawei after a tap; singing a take on each (does the delay need the fine-tune?), with and without headphones (speaker mode during a call); whether NetEase and Kugou answer from the US server (Status → Recent problems says "[lyrics] …" if not).
- **Screenshots** of anything that looks off on either device.

## Working in the sandbox

- **Timing checks need cores:** on a one-core sandbox under load, `features_e2e`'s muted-guest check (and at times `hold`, `sync`) misses by about half a second. The release before D-190 misses it identically there. Check `nproc` before reading those as regressions. (lessons)

- **Disk:** tests used to leave temporary folders behind and filled the disk (browser "Target crashed"). `npm test` (`scripts/run-tests.js`) and `tests/e2e/browser/run.sh` now use their own TMPDIR and remove it. If crashes come back, check `df -h /` first.
- **One command is limited to 300 s:** run at most about 4 browser suites per call with `tests/e2e/browser/runall.sh "ENV|suite.py|args" …`, or every suite, a slice at a time, with `tests/e2e/browser/run_all.py 0 5`, `5 10`, … (each suite's settings read from its header).
- **This Chromium can't decode AAC or H.264** (licensing): media suites use `E2E_HLS_STUB=1` (a stand-in player) and the `H264` init script; radio's sync math is unit-tested (`public/js/radio-sync.js`).
- **Booting the real `server.js`** without installing dependencies: `NODE_PATH=tests/fixtures/fakesio DATA_DIR=/tmp/boot/data YTDLP_NO_UPDATE=1 HOST_PASSWORD=testtest12 PORT=4199 node server.js`, then `curl localhost:4199/api/health`. The unit suite's boot test caught a start-up crash once (D-179): keep it.
- **Test-only hooks** (`navigator.webdriver`): `window.__bsSocket` (send events as a person) and `window.__bsDebug()` (the player's state).
- **Packaging:** copy to `/tmp/pkg/baby-streams`; remove `node_modules`, `data/*.db*`, `data/lyrics`, `videos/{smooth,youtube,music-cache}`; write `.release-files` (`find . -type f ! -path './data/*' ! -path './videos/*' ! -name .env | sort`, plus `./.release-files`); zip; then unzip it fresh and run `npm test`.
