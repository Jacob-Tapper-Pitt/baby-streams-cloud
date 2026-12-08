#!/bin/sh
# A stand-in Piper (D-202): reads the text, writes a short tone to --output_file.
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift 2;; *) shift;; esac; done
cat > /dev/null
exec ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=440:duration=0.6" "$out"
