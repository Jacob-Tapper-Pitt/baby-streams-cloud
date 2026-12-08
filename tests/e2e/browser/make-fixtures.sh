#!/bin/bash
# Test videos for the browser harness: a 5-minute "movie" with two variants
# and a 3-episode series. VP9/Opus because Playwright's Chromium has no H.264.
set -e
V=/tmp/e2e/videos/prepared
mkdir -p "$V/test-movie"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=1280x720:rate=24:duration=300" -f lavfi -i "sine=frequency=330:duration=300" \
  -c:v libvpx-vp9 -b:v 400k -deadline realtime -cpu-used 8 -g 24 -c:a libopus -b:a 48k -movflags +faststart "$V/test-movie/off.mp4"
cp "$V/test-movie/off.mp4" "$V/test-movie/chinese-subtitles.mp4"
echo '{ "title": "Home Alone", "series": null, "variants": [ { "id": "off", "label": "Off", "offsetSeconds": 0 }, { "id": "chinese-subtitles", "label": "中文字幕", "offsetSeconds": 0 } ] }' > "$V/test-movie/meta.json"
for n in 1 2 3; do d="$V/show-ep0$n"; mkdir -p "$d"; ln -sf ../test-movie/off.mp4 "$d/off.mp4"
  printf '{ "title": "Episode %d", "series": "the-show", "seriesTitle": "The Show", "episodeNumber": %d, "variants": [ { "id": "off", "label": "Off", "offsetSeconds": 0 } ] }' $n $n > "$d/meta.json"; done
echo "fixtures ready in /tmp/e2e/videos"
# An HLS stream and a web page on the stand-in "external site" (/upstream/).
U=/tmp/e2e/videos/upstream
mkdir -p "$U"
( cd "$U" && ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc=duration=8:size=320x240:rate=10" -c:v libx264 -hls_time 2 -hls_playlist_type vod \
    -hls_segment_filename "seg_%03d.ts" index.m3u8 )
# ffmpeg leaves the master playlist empty for video-only input; write it.
printf '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240,CODECS="avc1.42c01e"\nindex.m3u8\n' > "$U/master.m3u8"
echo '<html><body>not a stream</body></html>' > "$U/page.html"
