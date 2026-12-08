> **This is the 2.0 README, kept for reference.** Its chapters on add-video.sh, GPU encoding and the network options are still accurate. For how Baby Streams works now, see the README in the project folder.

# Baby Streams

A small self-hosted app for watching one local video file together with
exactly one other person — synced play/pause/seek — over a normal HTTPS
website. Built so it works for a guest in mainland China on their phone
without a VPN: it's a plain website and video stream, not a proxy or
tunnel of any kind. Supports almost any source video format, and each
viewer's player adapts its own video quality to their own connection so
playback stays smooth instead of buffering.

```
You (host, browser)  ───┐
                         ├──►  https://yourhostname  ──►  Caddy (TLS) ──► Node app ──► video files
Them (guest, phone)  ───┘
```

---

## 1. What's in this project

```
watch-sync/
├── server.js              HTTP routes + wiring (Express, Socket.io)
├── lib/
│   ├── rooms.js              Rooms and the shared playback state (saved to data/)
│   ├── realtime.js           Socket events: join, sync, chat, reactions
│   └── library.js            Finds videos in ./videos (rescans by itself)
├── public/
│   ├── index.html            Start page: your library, create/share rooms
│   ├── player.html           The watch page
│   ├── css/                  Styles (no external fonts or CDNs)
│   └── js/                   sync-core.js (the sync math), player.js, home.js, i18n.js
├── scripts/
│   ├── add-video.js          Interactive video/series processing tool
│   └── lib/                  Its building blocks (ffprobe, encoding, job planning)
├── docs/                     SPEC.md (the plan) and PROGRESS.md (what's built)
├── tests/                    `npm test` — room logic, sync simulation, browser detection
├── videos/
│   ├── incoming/             Drop raw source files here (any format)
│   └── prepared/<name>/      Output: one .mp4 per variant + meta.json
├── data/                     rooms.json — rooms survive restarts
├── Dockerfile               Builds the Node app (includes ffmpeg)
├── docker-compose.yml        App + translate + your choice of front door:
│                              Caddy (+ optional DuckDNS), or Cloudflare Tunnel
├── Caddyfile                 Reverse proxy / TLS config (direct mode only)
├── setup.sh                  First-time interactive setup wizard
├── check-network.sh          Tells you if your ISP will allow port forwarding
├── add-video.sh               Add any video file, in any format
├── start.sh / stop.sh / destroy.sh   One-command launch & teardown
└── README.md
```

---

## 2. Before you start

You need:

1. **Docker + Docker Compose** installed on the machine that will host
   the video (Docker Desktop on Mac/Windows, or `docker` + the `compose`
   plugin on Linux).
2. **A way for your guest to reach this server** — three options,
   chosen during `./setup.sh`:
   - **Direct** (the default): Caddy gets a real TLS certificate via
     Let's Encrypt, and you forward ports **80** and **443** on your
     router to this machine (section 3). Works with your own domain,
     or a free DuckDNS address if you don't have one (section 4).
   - **Cloudflare Tunnel**: no port forwarding at all, works even
     behind CGNAT — but needs a real domain added to your (free)
     Cloudflare account; DuckDNS domains don't work for this (section 4b).
   - **Cloudflare Tunnel, no domain or account**: fully free and
     automatic, nothing to register or sign up for at all — but the
     public address is randomly assigned and changes every time the
     server restarts, with no way to make it stable (section 4c).
3. Your video file(s), in **any common format** — MP4, MKV, AVI, MOV,
   WEBM, whatever. `add-video.sh` (section 5) converts almost anything
   into something every phone and browser can play smoothly.
4. A bit of spare RAM for chat translation (section 7): the first
   `./start.sh` downloads the English↔Chinese language models (a few
   hundred MB, one time, cached after that), and keeping them loaded
   uses roughly 200-300MB of memory continuously. No setup needed
   beyond having that much free — it's a separate container, started
   automatically with everything else.

### Running this on Windows

Every script in this project (`add-video.sh`, `start.sh`, etc.) is a
bash script — run them in a WSL or Git Bash terminal, same as on
Mac/Linux, which is the setup the rest of this README assumes.

**One real exception: GPU encoding specifically needs an actual WSL2
session, not Git Bash.** Git Bash provides a bash prompt but is a
Windows-native environment (MSYS2), not WSL2 — it has no access to
the library bridge (`/usr/lib/wsl/lib`) GPU encoding depends on, since
that's a real part of a WSL2 Linux kernel specifically. Traced
directly to a real debugging session: the symptom is genuinely
confusing, since general GPU container access still succeeds (Docker
Desktop's own backend handles that independently of which shell
issued the command), so this gets all the way to a real encode
attempt before failing — indistinguishable, from the error message
alone, from an actually broken setup. `add-video.sh` detects this
specific case directly and says so, rather than leaving it to look
like a generic failure. Everything else in this project works fine
from either Git Bash or WSL2; only GPU encoding needs the real thing.
Getting a WSL2 shell: open `wsl` from a Windows terminal, then `cd` to
this folder via its `/mnt/c/...` path.

Running `./add-video.sh` with nothing after it — rather than exiting
with a usage message — asks for everything interactively instead: the
file or folder, an optional title, any additional files, one at a
time. A Windows-style path (`C:\Users\...`), whether typed at one of
those prompts or given directly as a command-line argument, is
translated to the `/mnt/c/Users/...` form WSL needs automatically (via
`wslpath`, only possible inside WSL itself — a Windows-style path
won't translate in Git Bash, which isn't WSL); surrounding quotes from
a pasted "Copy as path" are stripped either way.

---

## 3. Port forwarding on your router

This is the one step that depends on your specific router, but the
shape is the same everywhere:

1. **Find your router's admin address.** On most networks this is
   `192.168.1.1` or `192.168.0.1`. To check: on Mac/Linux run
   `ip route | grep default` (Linux) or `route -n get default`
   (macOS); on Windows run `ipconfig` and look at "Default Gateway".
2. **Log into the router's admin page** in a browser (the login is
   usually printed on a sticker on the router itself if you've never
   changed it).
3. **Find the port forwarding section** — usually under "NAT",
   "Virtual Server", "Port Forwarding", or "Applications & Gaming",
   depending on the brand.
4. **Add two rules**, both pointing at this machine's **local** IP
   address (find it with `hostname -I` on Linux, `ipconfig getifaddr
   en0` on macOS, or `ipconfig` on Windows):
   - External port `80` → internal port `80`, this machine
   - External port `443` → internal port `443`, this machine
5. **Give this machine a fixed local IP.** Either set a static IP on
   the machine itself, or (better) add a DHCP reservation for it in
   the router so it always gets the same local IP — otherwise your
   port-forwarding rule can silently break after a router reboot.

### If port forwarding doesn't work (CGNAT)

Some ISPs — more common on mobile/some fiber plans — don't give you a
real public IP at all; you share one with other customers behind
"carrier-grade NAT" (CGNAT). If so, port forwarding cannot work no
matter how it's configured on your router.

Run `./check-network.sh` to check: it shows your local IP and your
public-facing IP side by side. Compare the public IP it prints against
what your router's status page says its own WAN/Internet IP is.
- **They match** → you have a real public IP; port forwarding will work.
- **They don't match** (or the router shows an address in
  `100.64.0.0–100.127.255.255`) → you're behind CGNAT. Port forwarding
  won't work; ask your ISP about a "public IP add-on", or use a small
  always-on relay such as a cheap VPS running a reverse tunnel
  (e.g. `ssh -R` or a tool like `rathole`/`frp`) to a server with a real
  IP — that's outside what this project sets up for you, but it's the
  standard workaround.

---

## 4. No domain? Use the free DuckDNS option

Let's Encrypt (which issues the free TLS certificate) needs a hostname
to validate, not a bare IP. If you don't already own a domain, the
easiest fix is a free dynamic-DNS hostname:

```bash
cd watch-sync
./setup.sh
```

Choose option 2 when asked. It walks you through:
1. Signing up at [duckdns.org](https://www.duckdns.org) (free, ~1 minute, sign in with GitHub/Google/etc.)
2. Picking a subdomain — the wizard suggests making it non-obvious
   (e.g. `k3jd8f-watch` rather than `watch`), since Let's Encrypt
   certificates are publicly logged (Certificate Transparency), so the
   exact hostname becomes discoverable to anyone who searches those
   logs once issued. Not a real security hole here since the room link
   itself is the actual protection, but there's no reason to make the
   address guessable either.
3. Copying your DuckDNS token into the wizard.

The wizard writes everything to `.env` and `./start.sh` takes care of
the rest — it also starts a small container that quietly keeps your
DuckDNS hostname pointed at your current public IP, checking every few
minutes. This matters because most home internet connections have a
**dynamic IP that can change without warning**; without this, the site
would silently stop resolving whenever your ISP reassigns your address.

If you *do* already own a domain, choose option 1 in the wizard
instead and point its DNS A record at your public IP yourself.

### Can I just use my raw IP address instead of any hostname?

As of early 2026, Let's Encrypt actually does support certificates for
bare IP addresses — but they're capped at 6 days and must be reissued
automatically, and (more importantly for a home connection) they're
tied to one specific IP: the moment your ISP hands you a new one, the
certificate is for the wrong address and needs reconfiguring by hand.
DuckDNS avoids that entirely — the hostname stays valid no matter how
often your IP changes — so it's the better fit unless you have a
static IP from your ISP. If you do have a static IP and want to go
this route anyway, Caddy supports it with:

```
{
    servers {
        protocols h1 h2
    }
}

203.0.113.45 {
    tls {
        issuer acme {
            profile shortlived
        }
    }
    reverse_proxy app:3000
}
```
— replacing the `{$DOMAIN}` line in the provided `Caddyfile` with your
IP in this form. This isn't wired into `setup.sh` since it needs
manual re-editing whenever your IP changes, which defeats "easy" for
most home connections.

---

## 4b. No port forwarding at all: Cloudflare Tunnel

Both options above need ports 80 and 443 forwarded on your router.
Cloudflare Tunnel is a free alternative that needs none of that: a
small container here makes an *outbound-only* connection to
Cloudflare's network, and traffic reaches you through that connection
instead of through an inbound port. Nothing needs to be reachable from
the internet on your end at all — this also sidesteps CGNAT entirely,
since there's no inbound connection for CGNAT to interfere with.

**The real cost: you need an actual domain, not a DuckDNS one.**
Cloudflare Tunnel requires a domain whose DNS is managed by Cloudflare
itself, and DuckDNS domains can't be pointed at Cloudflare's
nameservers — that's a limitation of DuckDNS as a service, not
something this project can work around. A domain can be very cheap
(a few dollars a year for an uncommon TLD), but it isn't free the way
the DuckDNS path is.

```bash
cd watch-sync
./setup.sh
```

Choose option 3 when asked. It walks you through:
1. A free Cloudflare account, if you don't already have one.
2. Adding your domain to Cloudflare (changes your domain's
   nameservers at your registrar — can take anywhere from minutes to
   about a day to fully propagate).
3. Creating a tunnel in the Zero Trust dashboard (Networks > Tunnels),
   choosing **Docker** as the connector, and copying the token shown.
4. Adding a **Public Hostname** for the tunnel — a subdomain, your
   domain, type **HTTP**, and the URL set to exactly `app:3000` (the
   app container's name and port on the internal Docker network the
   tunnel container shares with it).
5. Pasting the hostname and token into the wizard.

Switching back to direct/DuckDNS later (or the other way around) just
means running `./setup.sh` again and choosing option 2 on the first
question — nothing needs to be torn down or reinstalled, and whichever
mode isn't active simply doesn't start (`./start.sh` reads `TUNNEL_MODE`
in `.env` to decide which one to bring up).

**Worth knowing before you commit to this path:** Cloudflare's own
network has a genuinely mixed relationship with China's firewall —
some Cloudflare-fronted sites are accessible from mainland China, and
some specific Cloudflare IP ranges are documented as blocked outright
despite being shared with many unrelated sites. If the issue you're
trying to solve is specifically about reachability from China, this
is worth trying (it's free, and removes port-forwarding complexity
either way), but it is not a guaranteed fix — see section 8 for more
on why.

---

## 4c. Cloudflare Tunnel with no domain or account at all

Don't want to register a domain or create a Cloudflare account just to
try this? There's a fully free, zero-signup version of the same
tunnel: Cloudflare assigns a **random** public address
(`https://some-random-words.trycloudflare.com`) the moment it starts,
with no domain, no account, and no token needed anywhere.

```bash
cd watch-sync
./setup.sh
```

Choose option 4. There's nothing else to configure — `./start.sh`
brings up a `cloudflared-quick` container that requests a random
address on its own, and the app automatically picks that address up
and uses it when building the guest link. You don't need to copy
anything from logs by hand.

**The real trade-off, and it's a hard limit, not just an inconvenience:**
that address is different every single time the server restarts, and
there is no way to make it stable. This isn't a missing feature —
Cloudflare's edge only holds a valid TLS certificate for the
`trycloudflare.com` suffix itself, so even pointing your own hostname
at a quick tunnel via DNS fails the HTTPS handshake outright. If you
want a link that stays the same across restarts, that's what section
4b (a real domain on Cloudflare) or section 4 (DuckDNS) are for — this
mode is specifically for "I don't care what the link looks like or
whether it changes, I just need this to actually work."

In practice this changes less about how you use the app than it might
sound: you already send a brand-new link every time you create a room
(fresh room ID and tokens each time) — this just means the domain
portion of that link is fresh too. If you create a room right after
starting and the guest link looks wrong (missing, or pointing at
`localhost`), Cloudflare likely hasn't finished assigning the address
yet — wait a few seconds and create a new room; no restart needed.

To see the assigned address yourself (not required — the app already
uses it correctly either way):

```bash
docker compose logs cloudflared-quick
```

Look for a line containing `https://....trycloudflare.com`.

---

## 5. Adding videos (any format, any audio/subtitle combination, series supported)

```bash
./add-video.sh ~/Movies/our-movie.mkv "Movie Night"
```

**Run `./add-video.sh --help` any time** for a full walkthrough with a
worked example for every scenario below — multiple audio tracks,
multiple subtitle options, two entirely separate files as variants,
whole series, series with per-episode variants, multiple unrelated
videos, and concurrency. What follows here covers the same ground in
prose; the `--help` output is the faster reference once you know
roughly what you're looking for.

This works with basically any source — MKV, AVI, MOV, WEBM, old phone
recordings, whatever — in any video or audio codec, because it uses
`ffmpeg` (bundled in the app's Docker image) to normalize it into
something every browser plays natively. After copying your file(s)
into place, it hands off to an **interactive editor** — add, edit, or
remove as many "variants" (a label plus an audio+subtitle combination)
as you want, with the full list always visible, before anything is
actually processed:

- **Which audio track to use, if the source has more than one** (e.g.
  a Japanese track and an English dub) — shown in one plain numbered
  list, with language and channel info so you can tell them apart.
  Just type the number.
- **Which subtitle, if any, to burn into each variant you define** —
  same idea, one numbered list covering every embedded subtitle track
  *and* any external subtitle file you handed it, together. Netflix-
  caption style, permanently part of the picture, not a togglable
  overlay (see "why burned-in, not a toggle" below).
- **Review before committing** — the current list of variants is
  always shown, and you can add another, edit one (change its label,
  audio, or subtitle — Enter keeps whatever it already was), or remove
  one, as many times as you want, before actually starting any
  processing. A typo or an out-of-range number just re-asks; nothing
  gets silently kept if it's wrong.
- **Each variant becomes a separate, complete video file** your viewer
  can pick between in the player — the same mechanism as switching
  quality used to be, not an instant toggle. "English" (English audio,
  no subtitles), "English subtitled" (English audio, Chinese subtitles
  burned in), "Chinese dub" (Chinese audio, no subtitles) are all valid
  variants of the exact same video.

### Why this re-encodes at all

The source file already plays fine on your own computer — so what is
there actually to "prepare"? Three concrete things, not busywork:

1. **Video codec compatibility.** Plenty of phones — especially
   older or budget Android devices, exactly the kind a guest might be
   using — can't decode HEVC at all in a browser, even though your
   own PC handles it without a second thought.
2. **Audio codec compatibility**, often the real blocker in practice.
   Movie rips frequently carry DTS or AC3 (Dolby Digital) audio, and
   no mainstream browser can decode either natively — not a device
   limitation, a browser one. If the source has this, re-encoding to
   AAC isn't polish; it's the difference between a guest hearing
   anything at all.
3. **Seekability** — `+faststart` moves metadata to the front of the
   file so playback (and seeking) can begin before the whole thing
   downloads.

If the source is already in a universally-compatible form, none of
this requires any real re-encoding — see below.

### Quality, same as before

- **Already H.264 video + AAC audio** (common for MP4 files you
  already have): repackaged, not re-encoded — seconds, not minutes,
  zero quality loss.
- **Otherwise** (HEVC, VP9, AV1, AC3, DTS, FLAC, Opus — HEVC
  especially is extremely common in ripped/downloaded movies):
  transcoded to H.264/AAC at your source's own native resolution (a 4K
  source stays 4K; never upscaled below 720p either — that bucket's
  bitrate cap is just used as a sensible ceiling for a genuinely
  lower-resolution source).
- "Fast start" MP4s (playback-critical metadata moved to the front of
  the file) so progressive playback over range requests starts
  quickly.

### Why burned-in, not a togglable overlay

Browsers' own subtitle-track rendering turned out to be unreliable on
several mobile browsers in practice — burning the text permanently
into the picture trades real cost (every subtitle option is a full
extra encode pass and a full extra copy of the video on disk) for
subtitles that are guaranteed to display correctly everywhere, with no
dependency on that rendering at all. Image-based subtitle formats
(PGS/VobSub, common on Blu-ray rips) can't be converted to text and
are skipped with a note when found as an embedded track — ask for an
external `.srt`/`.vtt`/`.ass`/`.ssa` file instead if you have one.

### Multiple variants sharing the same audio

Defining "English" (no subs) and "English subtitled" (same English
audio, Chinese subs burned in) doesn't encode that English audio
track twice — both share a single base encode of the audio+video, and
only the (much cheaper) subtitle-burning step actually differs between
them. Defining variants that use *different* audio tracks (English vs
a separate Chinese dub) does encode each of those once, since they're
genuinely different content.

### A completely separate file as one variant

If you have two genuinely separate releases of the same content —
say, an English Blu-ray rip and a totally different Chinese-dubbed
file, encoded independently rather than two tracks in the same
container — hand add-video.sh both files:

```bash
./add-video.sh english-movie.mkv chinese-movie.mp4 "Movie Night"
```

The Chinese file's own audio track just appears as another row in the
*same* numbered audio list as the English file's tracks — e.g.
`[0] english-movie.mkv: ENG...` and `[1] chinese-movie.mp4: ZHO...` —
pick whichever number it is, exactly like picking a track from the
main file. No separate syntax for "a track in this file" vs. "a whole
other file."

**Important if the two releases have different intro/outro length**
(e.g. one has 90 extra seconds of studio-logo intro the other cuts):
the first time you pick an option from that other file, you'll be
asked for a time offset in seconds — once per file, not once per
variant, so a second variant later reusing that same file is never
asked again. This is what keeps the two of you in sync even while
watching genuinely different files — it shifts that file's internal
clock so the same number corresponds to the same *story moment* in
both, not the same raw timestamp. It's a single constant shift, not
frame-accurate scene matching — good for "a different intro length,"
not for "a scene got reordered partway through." If you don't know the
exact number yet, entering `0` and adjusting it later (re-run
`./add-video.sh` on the same files) is completely fine — nothing else
depends on getting it exactly right up front.

### Adding a whole series at once

Point it at a folder instead of a single file, and every video file
inside becomes an episode — naturally sorted, so "Episode 10" sorts
after "Episode 9", not between "Episode 1" and "2":

```bash
./add-video.sh ~/Shows/MyShow-Season1/ "My Show"
```

You'll define the variant plan **once** (which audio/subtitle tracks
to use, by position), and it gets applied to every episode — this
assumes every episode file shares the same track layout, true for the
overwhelming majority of ripped seasons from one release group. In
the player, whoever's hosting gets an episode switcher; picking a
different one changes it for both of you and starts that episode from
the beginning. **Each viewer's own variant choice (by label, not by
file) carries over automatically** — if the guest had "Chinese dub"
selected, switching episodes keeps them on whichever variant is
labeled "Chinese dub" in the new episode, even though it's a different
underlying file. This is why consistent labeling across episodes
matters: label things the same way each time (or just let the
interactive prompts guide you — the plan you define applies to every
episode automatically, so this happens by default unless you
deliberately relabel partway through).

Already processed part of a series and want to add another language
later? Run `./add-video.sh` again on the same folder (or even one
episode at a time) with the same series name and episode numbers — it
adds the new variant alongside what's already there rather than
overwriting it. This also means you can process an entire series one
language-folder at a time if that's how your files are organized —
run it once per folder, giving each run the same series name and
matching episode numbers.

### Speeding this up — concurrency

A season with multiple audio/subtitle variants can mean many
encodes total (12 episodes × 2 variants = 24). You'll be asked how
many to run at once — higher finishes faster overall but loads the
machine harder while it's happening; the prompt shows your actual CPU
core count as a reference point. `1` if this needs to stay responsive
for other things meanwhile; the default of `2` is a reasonable middle
ground for most machines. Skip the prompt entirely with
`--concurrency N` (e.g. `./add-video.sh season1/ "Show" --concurrency 4`).

Separately, `--speed fast` or `--speed fastest` trade a little
compression efficiency for genuinely faster individual encodes
(roughly 1.5-2x and more respectively) — see `./add-video.sh --help`
for the actual tradeoff. The two stack: more things running at once,
each one also finishing faster.

### GPU-accelerated encoding (NVIDIA only) — tried automatically, never a hard requirement

`--speed` above is a modest, guaranteed-safe improvement. GPU
encoding is a much bigger one when it works — hardware video encoding
is often 3-10x faster than software — and is **tried automatically on
every run**, with no flag needed, falling back to software quietly at
whichever of the following checks doesn't pan out rather than failing
the run:

```bash
./add-video.sh movie.mkv "Movie Night"               # tries GPU automatically
./add-video.sh movie.mkv "Movie Night" --nogpu        # skip GPU entirely for this run
./add-video.sh movie.mkv "Movie Night" --gpu          # force it, skip the question below
```

**What "tried automatically" means, layer by layer:**
1. This script does a real (fast) container-start check for whether
   GPU device access can be granted at all. On a machine without an
   NVIDIA GPU configured for Docker, this fails quietly here — no
   message — and the rest of the run just uses software, since that's
   the ordinary, expected outcome for most setups.
2. If that passes, the interactive tool asks once, up front: "Use
   GPU-accelerated encoding (NVIDIA only)?", defaulting to yes. Say no
   any time you'd rather use software for one particular run even
   though GPU is available — `--gpu` skips straight past this question
   if you'd rather not be asked at all.
3. If you said yes (or used `--gpu`), a real test encode runs before
   touching your actual video. If that fails, you'll see a clear
   message and the whole run falls back to software — never
   half-GPU, half-software, and never a confusing failure partway
   through what might be a multi-hour batch.
4. A separate check then tests GPU-accelerated *decoding* too, not
   just encoding — these are independent hardware features. For a
   non-H.264 source (the common case for a ripped movie, usually
   HEVC) decoding on the CPU can easily be the larger half of total
   processing time, not a minor detail — the GPU sits comparatively
   idle waiting on a software decode that was never offloaded
   anywhere. If this check fails, encoding still happens on the GPU
   exactly as step 3 set up; this only affects whether decoding does too.

`--nogpu` skips all four checks entirely, useful when GPU access is
available but you specifically don't want it for a given run.

**What has to be true on your machine for layer 1 to ever succeed**
(on Windows, this specifically means Docker Desktop's WSL2 GPU
support): an NVIDIA GPU with its driver supporting GPU passthrough
into Docker containers at all. If GPU never seems to engage and you
want to know why, check this directly:
```bash
docker run --rm --gpus all nvidia/cuda:12.6.0-base-ubuntu24.04 nvidia-smi
```
If that prints your GPU's name and driver version, passthrough itself
is fine and the issue is elsewhere; if it errors, that's a Docker
Desktop/WSL2 configuration question specific to your machine, not
something any file in this project can fix directly. (ffmpeg itself
already has NVENC support built in regardless — see the Dockerfile's
own comments if curious how, since the image uses a prebuilt binary
from [BtbN's community builds](https://github.com/BtbN/FFmpeg-Builds)
rather than the distro-packaged ffmpeg, which excludes NVENC for
licensing reasons.)

One specific, real failure this project does account for on WSL2: the
check above succeeding (general CUDA compute reaches the container
fine) while encoding specifically still fails with `Cannot load
libnvidia-encode.so.1` — a known, documented gap where the
NVENC-specific library, which lives in WSL2's own library bridge at
`/usr/lib/wsl/lib` rather than a normal system path, doesn't reliably
get carried into the container the same way general CUDA access does.
Handled automatically, no setting to toggle: when running under WSL2
specifically (detected directly, not asked about), that exact library
path gets mounted into the container and pointed to via
`LD_LIBRARY_PATH` — `docker-compose.gpu.wsl2.yml` is only ever merged
in on that detection, never on native Linux, where the path wouldn't
exist to begin with.

One honest note on how this was built: the Dockerfile, the fallback
logic, and the encoding arguments were all written and reasoned
through carefully, and every piece of the fallback behavior — what
happens when a check fails at each of the three layers above — was
confirmed working against a real (GPU-less) test environment. GPU
encoding *succeeding* end-to-end has since been confirmed working on
real NVIDIA hardware too. What hasn't been directly observed is the
newest layer-2 interactive question specifically running against that
real hardware — the mechanics were tested thoroughly in isolation, but
if something about that specific prompt doesn't feel right the first
time you see it for real, that's the first thing to mention.

### Seeing how much work your plan adds up to, and cancelling it

While defining variants in the editor, a live count of real ffmpeg
jobs is shown as you go — two variants sharing the same audio track
only count as one encode between them, so this reflects what will
actually run, not just how many variants you've listed. For a series,
it also shows that count multiplied out across every episode.

Once you finish the editor and processing starts, a live progress bar
shows overall job count, elapsed time, a rough ETA, and which specific
job (with its own percent-through-that-job, parsed from ffmpeg's own
progress output) is currently running — plus a "+N more" note if more
than one is running at once (see concurrency, above).

Press `c` (or Ctrl+C) at any point while that's running to cancel.
This stops cleanly: any ffmpeg job genuinely in progress is actually
terminated, not left running in the background, and everything this
specific run produced — including anything that had already finished
successfully moments before you cancelled — is removed, so nothing
partial or inconsistent is ever left behind. Nothing from an earlier,
already-successful run (a variant you added last week, say) is ever
touched, even if this run was adding more variants alongside it.

Separately, whatever this script copied into `videos/incoming/` for a
given run is always deleted afterward — success, failure, or
cancellation, it makes no difference. That folder is purely a staging
area for getting files somewhere the container can see them, not a
permanent copy; keeping it around after a run would just be wasted
disk space, especially across many runs over time.

### If you just want to skip all of this

A compatible MP4 file with no subtitles can go straight into `videos/`
(not `videos/incoming/`) — it's served as-is, no processing step at
all, though also no variants, offsets, or series grouping.

---

## 6. Quick start, end to end

```bash
cd watch-sync
./setup.sh                                   # domain, free DuckDNS, or Cloudflare Tunnel — sections 4 and 4b
./add-video.sh ~/Movies/our-movie.mkv "Movie Night"   # any format — see section 5
./start.sh
```

Open `https://<your hostname>` yourself. Pick something from your
library, enter the host password you set during `./setup.sh`, and click
**Create room**. Copy the **guest link** (or use **Share** on a phone)
and send it to the other person, then click **Open as host**. They open
the link on their phone — no app, no VPN. They never need the host
password. Rooms you've created are listed under **Recent rooms**, so you
can reopen one or copy its link again later; inside a room, the
**Invite** button copies the guest link too.

**On the watch page**

- The player fills the window, with chat beside it on a laptop and
  below it on a phone. Turn a phone sideways and the video takes the
  whole screen; chat moves into a drawer (the speech-bubble button).
  Messages that arrive while chat is out of view float over the video.
- You control playback for both of you. Your guest's play button means
  **pause for me only** — you keep going, and when they press
  **Back in sync** they jump straight to where you are. If you want
  either of you to be able to play, pause and skip, turn on **Let guest
  control playback** under the video.
- The status chip in the control bar tells you how the other person is
  doing ("Guest in sync", "Guest buffering", "Guest needs to tap play"),
  and their position shows as a dot on the timeline if they fall behind.
- Phones often won't start video with sound until you tap. In that case
  playback starts muted and already in sync, with a **Tap for sound**
  button.
- Subtitles/dubs (if the video has them — see section 5) are a personal
  choice: the chips under the title or the **CC** button. Your choice
  never changes the other person's screen.
- For a series, the **Episodes** tab lists every episode; you can switch
  for both of you there, or with the next-episode button.
- Chat is translated automatically (English ↔ Chinese) and never stored;
  tap **Show original** to see what was actually typed. The heart button
  sends a reaction that floats up on both screens.
- Keyboard: `k`/space play/pause, `j`/`l` back/forward 10s, arrows ±5s,
  `f` full screen, `t` theater mode, `m` mute, `c` subtitles, `/` chat.
  On a touch screen, double-tap the left or right side to skip 10s.
- Lock-screen and headset controls work too, and the screen is kept on
  while you're watching.
- **Names:** tap the gear (top right) → *Your name*. Each of you can
  change your own name at any time; it's used in chat and notices.
- **Inviting someone on WeChat:** the **Invite** button (and *Copy for
  WeChat* on the start page) copies a message with the link plus Chinese
  instructions. WeChat often warns about or blocks unfamiliar links; the
  message tells your guest to long-press, copy, and open it in their
  phone's browser (for example the Xiaomi browser).
- **Inside WeChat** the page shows a Chinese banner explaining how to open
  it in the real browser (••• → 在浏览器中打开), where full screen works.
- **Add to home screen:** in the phone's browser, the first time the video
  has been paused for a while, your guest is shown how to add Baby
  Streams to their home screen. Opening it from that icon is faster and
  WeChat can't block it. It's also in the gear menu.
- **Device check:** gear → *Check this device* (检测这台设备) runs a
  one-minute test of the phone — connection, speed, playback, autoplay,
  full screen — and sends the results to the host's gear menu. Ask your
  guest to run it once from WeChat and once from the browser.
- **Subtitles:** the CC button opens *Subtitles*. Either of you can upload
  an SRT, VTT or ASS file (from a computer or phone) or paste a link to
  one. Chinese files in old encodings (GBK, Big5) are read correctly, and
  a file with Chinese and English lines is split into two tracks. Each
  person picks their own subtitles — and can show two at once. Under
  *Timing*, fix subtitles that are early or late with the slider, or tap
  the line you're hearing; doing that once near the start and once near
  the end fixes subtitles that drift. *Style* sets size, color and
  background. Subtitles still show when the phone plays the video in its
  own full-screen player.
- **Your Downloads folder as the library:** run `./enable-library.sh`
  once (it suggests your Windows Downloads folder), then `./start.sh`.
  This adds Jellyfin, a free media server, which converts videos on your
  GPU *while you watch* — no `add-video.sh` step and no waiting. It's set
  up automatically the first time (allow a few minutes), only this
  computer can reach it, and the folder is mounted read-only. Finished
  downloads appear on the start page with posters within about a minute
  (or press *Scan now*); files still downloading stay hidden. Subtitles
  inside the video files show up in the subtitle list. The library is
  only visible after you type your host password. To turn it off, remove
  `LIBRARY_DIR` from `.env`.
- **Pasted links:** on the start page, *Add a link* takes an HLS (.m3u8)
  stream or an MP4 address. It's checked first (what it is, how long,
  whether it's protected), then appears in your library like any video.
  Everything is passed through your server, so your guest can watch even
  when the original site is blocked in China. Some streams need the
  Referer of the site they're on (under *Advanced*). Copy-protected (DRM)
  streams can't be played. Only add streams you're allowed to watch.
- **When a link stops working** (stream addresses often expire): use the
  link icon next to it on the start page, or *Paste a new link* on the
  error screen. Title, subtitles and position are kept, and anyone
  watching picks up where they were.
- **Live streams** play together on the stream's own clock (exactly, when
  the stream includes timestamps), and show **LIVE** instead of a length.
  A stream's own subtitle tracks are added to the subtitle list
  automatically.
- **Playback stats:** gear → *Show playback stats* (or `i`) shows the
  engine, buffer, sync gap and connection — useful when something's off;
  *Copy* puts it on the clipboard to send.
- **Starting together:** when you press play after pausing, both videos
  start on the same frame a fraction of a second later, instead of the
  other phone starting late and catching up.

**If you use the quick tunnel** (no domain), its address changes when
the tunnel restarts — for example after your computer reboots. Your
guest's app will still open and say *无法连接到服务器 — the address may
have changed*; send them a fresh **Invite**. A free domain (see section
4b and `docs/SPEC.md` section 6) removes this step.

Each room has exactly one host seat and one guest seat. Opening the
same link somewhere else (another tab, another device) moves you there
and the old one says so — handy after a crash or a phone switch,
instead of being told the seat is taken. Brief network drops reconnect
by themselves.

### Watching from the same laptop that's running the server

*(Direct mode only — Cloudflare Tunnel doesn't have this limitation,
since there's no router NAT involved in reaching a Cloudflare-routed
hostname. The bypass below still works fine regardless of mode either
way.)*

Your own router likely can't "loop back" a request to your public
hostname from inside your own network (a very common router
limitation, not a bug in this app) — so visiting `https://<your
hostname>` from the same WiFi the server is on may show your router's
own login page instead of the site.

Skip that entirely: on the machine actually running the server, just
open **`http://localhost:3000`** directly — no HTTPS, no hostname, no
router involved. The guest link it generates will still correctly
point at your real public hostname (safe to copy and send as-is);
only your own local view bypasses Caddy this way. This only works on
the machine running Docker itself — a second device on the same WiFi
(say, your phone for a quick test) would still hit the router issue,
since `localhost` always means "this device," never another one.

### Stopping / tearing down

```bash
./stop.sh      # stop, keep the cached TLS cert for next time
./destroy.sh   # stop + wipe everything including the cert cache
```

Both are safe to run any time — your video files and source code are
never touched by either.

---

## 7. How the sync and access control work

- **Only you can create a room.** Creating one requires the
  `HOST_PASSWORD` from `.env` (set by `./setup.sh`). Without it anyone
  who found the site — including through public certificate logs, which
  list every HTTPS hostname — could make rooms. Guests never need it.
  Your browser remembers it after the first successful use.
- **Rooms** each have a random 6-character code and two separate
  secret tokens (one in the host link, one in the guest link), checked
  on every connection in constant time. Rooms are saved to
  `data/rooms.json`, so links keep working across restarts and
  rebuilds; a room nobody has been in for 48 hours is forgotten
  (`ROOM_IDLE_TTL_HOURS` in `.env` changes that).
- **The host is the single source of truth.** Your player is never
  moved by the sync system. Every play, pause and seek you make is sent
  immediately, and every couple of seconds your player also reports
  where it really is — so if *you* buffer, the shared timeline waits for
  you instead of running ahead.
- **Clocks are synchronized first.** Each device measures its offset
  from the server's clock with a few quick round trips (like NTP) and
  keeps re-measuring, so a phone or PC whose clock is wrong — or a
  server in WSL2, whose clock is known to drift — can't turn into a
  position error.
- **Every change is numbered.** A position report that was still in
  flight when you seeked can never overwrite the seek. (This ordering
  problem was the cause of the old "jumps back to where it was" bug.)
- **The guest follows smoothly.** Differences under a tenth of a second
  are left alone; small ones are closed by playing up to 10% faster or
  slower (pitch is preserved); only larger ones cause a seek. A seek
  aims slightly ahead by however long seeks have been taking on that
  connection, so it lands in sync rather than behind. In testing with
  150 ms ± 100 ms of artificial latency the two screens stayed within
  about 0.05 s during playback and settled within a few seconds after
  each seek.
- **Subtitles are per viewer.** Each subtitle option is a separate
  complete video file with the subtitle burned in (section 5); picking
  one swaps the file you're watching and never involves the other
  person.
- **Chat is translated automatically and never stored.** The host is
  assumed to write in English and the guest in Chinese; a message is
  only translated when the reader's interface language differs. The
  language button switches the whole interface.
- The guest seat isn't tied to an IP address — mobile carriers
  (including in mainland China) can change a phone's public IP
  mid-session. The secret token is the access control.

Run `npm test` (needs Node 18+) to run the room logic tests and a
simulation of host, server and guest with skewed clocks, jitter, slow
seeks and buffering.

---

## 8. Why this works from mainland China without a VPN

- Everything is served as a normal website over standard HTTPS on port
  443 — no proxy protocol, no VPN tunneling, no SOCKS. The server only
  ever serves static files, whitelisted video files, and a few JSON
  endpoints; it will not forward requests anywhere else, so it also
  can't be mistaken for (or misused as) an open proxy.
- There are **no third-party CDN or font dependencies** — the Socket.io
  client is served by the app itself, and the styling uses only system
  fonts. This avoids relying on hosts (like some font/script CDNs) that
  are sometimes unreachable from mainland China.
- **HTTP/3 (QUIC) is explicitly disabled** in the Caddy config. QUIC
  runs over UDP, and that specific protocol has historically faced more
  aggressive interference from censorship infrastructure than plain
  TCP+TLS does — it's harder to fingerprint/inspect, so it draws more
  scrutiny. This app only ever uses HTTP/1.1 and HTTP/2 over TCP, which
  is indistinguishable from any other ordinary HTTPS website.
- The WebSocket connection (used for play/pause/seek sync) automatically
  falls back to plain HTTP long-polling if a WebSocket upgrade is ever
  blocked or interfered with — this is Socket.io's default behavior,
  not something you need to configure. Either way it's ordinary HTTPS
  traffic to your hostname on port 443.
- The sync correction logic accounts for cross-border links being more
  prone to variable throughput than a same-country connection — see
  section 7 for how drift gets corrected without that itself becoming
  a source of stalls.
- **Chat translation (section 7) is a fully self-hosted translation
  engine running as its own Docker container** (LibreTranslate), never
  a public API. A translated message never leaves your own server —
  the guest's only network path for it is the exact same HTTPS
  connection already used for everything else, so there's no separate
  "translation service" traffic that could be singled out and blocked,
  because there isn't one.
- **On Cloudflare Tunnel (sections 4b and 4c) specifically — an honest
  note.** Everything below applies equally to the no-domain quick
  version in 4c — it's the exact same underlying Cloudflare network,
  just with a randomly-assigned address instead of one you chose.
  If your ISP's specific IP address ends up blocked, routing through
  Cloudflare instead can help, since the guest then connects to a
  Cloudflare IP rather than yours directly. But it is genuinely not a
  guaranteed fix: China's firewall inspects the domain name in the TLS
  handshake itself (SNI), in plain text, even over HTTPS — so if
  what's actually targeted is the domain rather than the IP, moving
  to different infrastructure behind the same domain name changes
  nothing. There's also documented research of specific Cloudflare IP
  ranges being blocked outright despite being shared with many
  unrelated sites, so being behind a big, widely-used CDN is not the
  automatic pass it's sometimes assumed to be. Worth trying since it's
  free either way, and it removes port-forwarding complexity
  regardless of whether it resolves a China-specific access issue —
  just worth knowing going in that it's a reasonable attempt, not a
  certainty.

---

## 9. Running without Docker (optional)

If you'd rather run Node directly and already have Caddy or Nginx set
up yourself, and ffmpeg installed locally for `scripts/add-video.js`:

```bash
npm install
PORT=3000 HOST=127.0.0.1 npm start
```

Set `HOST=127.0.0.1` here specifically because you're running Node
directly on your machine's own network stack (not inside Docker) — this
keeps it reachable only from your own machine, with your reverse proxy
connecting to it over loopback. (Inside the Docker Compose setup, the
app deliberately binds `0.0.0.0` instead, because it needs to be
reachable from the separate Caddy *container* — see `server.js` for
why that's still safe.)

Then point your reverse proxy at `http://127.0.0.1:3000`. A minimal
Caddy config (outside Docker) would be:

```
watch.yourdomain.com {
    reverse_proxy 127.0.0.1:3000
}
```

Or for Nginx, something like:

```nginx
server {
    listen 443 ssl;
    server_name watch.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/watch.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/watch.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;   # needed for the WebSocket
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The `X-Forwarded-For` line matters here: the app trusts exactly one
proxy hop (`app.set('trust proxy', 1)` in `server.js`) to read the real
client IP for rate-limiting and logging. Caddy sets this header
automatically; if you use Nginx instead, you need the line above or
every request will appear to come from Nginx's own address.

Without Docker, add videos by running the tool directly instead of
`add-video.sh` — it's still the same interactive prompts (section 5),
just without the file-copying step `add-video.sh` normally handles
for you, so copy the file(s) into `videos/incoming/` yourself first:

```bash
cp ~/Movies/our-movie.mkv videos/incoming/
node scripts/add-video.js our-movie.mkv "Movie Night"
```

---

## 10. Security notes

- TLS is handled entirely by Caddy, which also auto-renews the
  certificate — nothing to maintain by hand.
- The Node app itself never binds to a public interface; in the Docker
  setup it's only reachable from whichever front-door container is
  actually running (`caddy` in direct mode, `cloudflared` in
  Cloudflare mode) over Docker's internal network, and in the manual
  setup it only binds `127.0.0.1`.
- Room-create/join and video-serving endpoints are rate-limited per IP
  to discourage brute-forcing tokens or spamming requests.
- All room/role/token/video-ID/quality inputs are validated and checked
  against fixed formats or whitelists — there's no path-traversal
  surface for video requests, and no way to address a file that isn't
  one of the known prepared renditions.
- This is a small prototype meant for sharing with one trusted person,
  not a public multi-tenant service — there's no user accounts, no
  persistence, and the only "auth" is the possession of a link. Don't
  post a guest link somewhere public.

---

## 11. Troubleshooting

- **The router's own login page shows up instead of the site**
  (direct mode) — this is NAT loopback, not a bug: your router often
  can't route your public hostname back to a device on the same
  network. See "Watching from the same laptop that's running the
  server" above — use `http://localhost:3000` on that machine
  instead. A guest on a different network (like yours in China) never
  hits this, and Cloudflare Tunnel mode doesn't have this limitation
  at all.
- **Certificate won't issue / Caddy keeps restarting** (direct mode
  only — this doesn't apply to Cloudflare Tunnel, which has no
  certificate of its own to issue) — check that your hostname (domain
  or DuckDNS) actually resolves to your current public IP
  (`./check-network.sh` helps here), and that ports 80 and 443 are
  both forwarded and not already used by something else
  (`docker compose logs caddy`).
- **Guest can connect but video won't play** — mobile Safari/Chrome
  block autoplay without a direct tap; just tapping the native play
  button once satisfies that requirement.
- **Fullscreen still shows the browser's address bar / tabs** — iOS
  Safari only fully supports hiding its own chrome for fullscreen
  requests on non-video elements starting iOS 16.4 (March 2023); on
  anything older it falls back to an approximation that can't hide
  browser chrome, since that's a genuine platform limitation, not
  something any website's code can control. The reliable fix on any
  iOS version: open the link in Safari once, tap the Share button,
  **Add to Home Screen**, then launch it from that icon instead of a
  browser tab — standalone-launched web apps on iOS have never shown
  any browser chrome at all, regardless of iOS version.
- **Opened via a link inside WeChat (or QQ)** — those apps open links
  in their own restricted built-in browser, not Safari or Chrome, and
  that in-app chrome isn't part of the webpage — no website can hide
  it. It can also be less reliable for the Fullscreen API, WebSockets,
  and subtitles than the real browser. A banner on the player page
  detects this automatically and suggests the fix: tap *•••* in the
  top right and choose **Open in Browser** (or **Open in Safari**).
- **"Opened somewhere else"** — the same link was opened in another tab
  or on another device, which takes over the seat. Tap **Use it here**
  to move back. Only one copy of each link can be watching at a time.
- **The guest says the video is stuck at the start** — their browser is
  waiting for a tap before it will play. The status chip on your side
  says "Guest needs to tap play"; tell them to tap the big button, and
  they'll land exactly where you are.
- **A room link stopped working** — rooms nobody has been in for 48
  hours are forgotten (change with `ROOM_IDLE_TTL_HOURS`). Create a new
  one; with a quick tunnel (section 4c) the address also changes every
  time the tunnel restarts, so always use a freshly created link.
- **A new video doesn't show up** — the server checks for new videos
  every ~15 seconds and whenever the start page loads; if it still
  isn't listed, `add-video.sh` probably didn't finish (no `meta.json`
  in its folder under `videos/prepared/`).
- **`add-video.sh` fails with an ffmpeg/encoder error** — this usually
  means the source file is corrupted or an unusual codec your ffmpeg
  build doesn't support. Try `docker compose run --rm app ffmpeg -i
  videos/incoming/<file>` to see what ffmpeg detects about the file.
- **No subtitle options show up** — this video simply has none that
  could be extracted. Check the `add-video.sh` output for lines like
  "Skipping N image-based subtitle track(s)" (PGS/VobSub subtitles
  can't be converted to text) or "Could not extract subtitle track"
  (an unusual/corrupt subtitle stream). Neither affects the video
  itself — only that subtitle option is skipped.
- **Chat messages aren't being translated** — most likely the
  translate container is still downloading its language models (a
  few hundred MB, one-time, only on a freshly-started setup) — check
  `docker compose logs translate`. Until that finishes, chat falls
  back to showing the original, untranslated text rather than
  erroring, so this is easy to miss as "nothing's happening" rather
  than "still loading." If logs show it repeatedly restarting, this
  is very likely the RAM shortfall mentioned in section 2 — LibreTranslate
  needs ~200-300MB free specifically for this.
- **Cloudflare Tunnel (named, section 4b) shows "down" or guests can't
  connect** — check `docker compose logs cloudflared`; "Connection
  registered" means it's actually working regardless of what the
  Cloudflare dashboard shows at that exact moment (its status
  indicator can lag a bit). If it's not showing that, double check the
  Public Hostname in the Cloudflare dashboard points at exactly
  `app:3000` (not an IP address or a different port — `app` is the
  container's name on the internal Docker network cloudflared shares
  with it, not a hostname your router or DNS needs to know about) and
  that `CLOUDFLARE_TUNNEL_TOKEN` in `.env` matches the tunnel you
  actually created. If you switched modes with `./setup.sh` recently,
  confirm `TUNNEL_MODE=cloudflare` in `.env` actually saved, and that
  you ran `./stop.sh && ./start.sh` afterward — changes to `.env`
  don't take effect on already-running containers.
- **Cloudflare Tunnel, no domain (section 4c) — guest link is empty or
  points at `localhost`** — check `docker compose logs
  cloudflared-quick` for a `https://....trycloudflare.com` line; if
  it's not there yet, Cloudflare hasn't finished assigning an address
  (usually a few seconds after starting) — wait and create a new room,
  no restart needed. If it's been more than a minute with nothing,
  confirm `TUNNEL_MODE=cloudflare-quick` actually saved in `.env` and
  that you restarted (`./stop.sh && ./start.sh`) after setting it.
- **Want to switch between any of direct / DuckDNS / Cloudflare
  Tunnel / Cloudflare quick** — run `./setup.sh` again and choose
  option 2 on the first question (or option 3 if you also want to
  change the host password at the same time); see sections 4, 4b, and
  4c. Nothing needs to be torn down first.
