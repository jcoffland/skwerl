#!/bin/sh
# Test audio in every container the editor can page a long clip out of, made
# with ffmpeg so that ffprobe can be asked what the right answers are.
#
# Not checked in: they are a couple of megabytes and ffmpeg makes them in a
# second.  test/demux.js skips itself where they are missing.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/.media"

mkdir -p "$out"

sine() {
  ffmpeg -v error -f lavfi -i "sine=frequency=$2:duration=$3:sample_rate=48000" \
    -f lavfi -i "sine=frequency=$4:duration=$3:sample_rate=48000" \
    -filter_complex "[0][1]amerge=inputs=2" -c:a pcm_s16le "$1" -y
}

sine "$out/t.wav" 440 12 660

ffmpeg -v error -i "$out/t.wav" -c:a libmp3lame -b:a 128k "$out/t-cbr.mp3" -y
ffmpeg -v error -i "$out/t.wav" -c:a libmp3lame -q:a 4  "$out/t-vbr.mp3" -y
ffmpeg -v error -i "$out/t.wav" -ac 1 -c:a libmp3lame -b:a 96k \
  "$out/t-mono.mp3" -y
ffmpeg -v error -i "$out/t.wav" -c:a aac     -b:a 128k "$out/t.m4a"  -y
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k  "$out/t.webm" -y
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k  "$out/t.opus" -y

# Opus in an mp4, which is what the app's own recorder writes: the setup a
# decoder needs is stored differently there and has to be moved back across
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k -f mp4 "$out/t-opus.mp4" -y

# 24-bit and float wav, which are read without a decoder at all
ffmpeg -v error -i "$out/t.wav" -c:a pcm_s24le "$out/t24.wav" -y
ffmpeg -v error -i "$out/t.wav" -c:a pcm_f32le "$out/t32f.wav" -y

echo "made $(ls "$out" | wc -l) files in $out"
